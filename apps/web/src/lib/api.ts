import type { ApiErrorBody, AuthTokenResponse, MeResponse } from '@linenflow/shared';
import { localizeApiError, localizeMessage } from './messages';

/**
 * API client.
 *  - The access token lives only in memory (never localStorage) to limit XSS impact.
 *  - The refresh token is an HttpOnly cookie; refresh is single-flight per tab and serialised
 *    across tabs with the Web Locks API so rotation never races.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: { path: string; message: string }[] = [],
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type SessionListener = (session: MeResponse | null) => void;
type ApiErrorListener = (error: ApiError) => void;

let accessToken: string | null = null;
let accessExpiresAt = 0;
let refreshing: Promise<AuthTokenResponse | null> | null = null;
const listeners = new Set<SessionListener>();
const errorListeners = new Set<ApiErrorListener>();
let currentSession: MeResponse | null = null;

/** The signed-in session outside React (e.g. to decide what an error toast may link to). */
export function getSessionSnapshot(): MeResponse | null {
  return currentSession;
}

/**
 * Called with every error response of an authenticated request (and of a failed refresh), e.g. so
 * that the session is reloaded when the API reports a plan or subscription change.
 */
export function onApiError(listener: ApiErrorListener): () => void {
  errorListeners.add(listener);
  return () => errorListeners.delete(listener);
}

function emitApiError(error: ApiError) {
  errorListeners.forEach((l) => l(error));
}

export function onSessionChange(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Stores a fresh token response (login/refresh) and notifies subscribers. */
export function setSession(res: AuthTokenResponse | null) {
  accessToken = res?.accessToken ?? null;
  accessExpiresAt = res ? new Date(res.accessTokenExpiresAt).getTime() : 0;
  const me = res ? { user: res.user, tenant: res.tenant } : null;
  currentSession = me;
  listeners.forEach((l) => l(me));
}

/** Updates the profile part of the session without touching tokens (e.g. after /auth/me). */
export function updateSessionProfile(me: MeResponse) {
  currentSession = me;
  listeners.forEach((l) => l(me));
}

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

async function doRefresh(): Promise<AuthTokenResponse | null> {
  // The CSRF cookie is issued together with the refresh cookie; without it there is no session
  // to resume, so skip a request that could only fail.
  if (!readCookie('lf_csrf')) {
    if (accessToken) setSession(null);
    return null;
  }
  try {
    const res = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': readCookie('lf_csrf') ?? '' },
    });
    if (!res.ok) {
      if (res.status === 403) emitApiError(await toApiError(res.clone()));
      if (res.status !== 0 && res.status < 500) setSession(null);
      return null;
    }
    const body = (await res.json()) as AuthTokenResponse;
    setSession(body);
    return body;
  } catch {
    // Network failure: keep the current state; the next request will retry.
    return null;
  }
}

export function refreshSession(): Promise<AuthTokenResponse | null> {
  if (!refreshing) {
    const run: Promise<AuthTokenResponse | null> =
      typeof navigator !== 'undefined' && 'locks' in navigator
        ? // The DOM typings don't unwrap the callback's promise; at runtime it is flattened.
          (navigator.locks.request(
            'linenflow-refresh',
            doRefresh,
          ) as unknown as Promise<AuthTokenResponse | null>)
        : doRefresh();
    refreshing = run.finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Return the raw Response (for downloads). */
  raw?: boolean;
  /** Extra request headers (e.g. `Idempotency-Key` for replayable writes). */
  headers?: Record<string, string>;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `/api/v1${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> = {};
  try {
    body = (await res.json()) as ApiErrorBody;
  } catch {
    /* non-JSON error */
  }
  const e = body.error;
  const code = e?.code ?? 'HTTP_ERROR';
  // Shown to people as is (toasts, form fields, error states): in their language.
  return new ApiError(
    res.status,
    code,
    localizeApiError(code, e?.message ?? `Request failed (${res.status})`),
    (e?.details ?? []).map((d) => ({ ...d, message: localizeMessage(d.message) })),
    e?.requestId,
  );
}

export async function api<T>(
  path: string,
  options: RequestOptions = {},
  retried = false,
): Promise<T> {
  if (accessToken && accessExpiresAt - Date.now() < 20_000) await refreshSession();

  const headers: Record<string, string> = { ...options.headers };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) body = options.body;
  else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, options.query), {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
      credentials: 'same-origin',
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      localizeApiError(
        'NETWORK_ERROR',
        'Cannot reach the server. Check your connection and try again.',
      ),
    );
  }

  if (res.status === 401 && !retried) {
    const error = await toApiError(res.clone());
    if (error.code === 'TOKEN_INVALID' && (await refreshSession()))
      return api<T>(path, options, true);
    if (['SESSION_INVALID', 'ACCOUNT_DISABLED', 'TOKEN_INVALID'].includes(error.code))
      setSession(null);
    throw error;
  }
  if (!res.ok) {
    const error = await toApiError(res);
    emitApiError(error);
    throw error;
  }
  if (options.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Downloads a file from an authenticated endpoint. */
export async function download(path: string, query: RequestOptions['query'], fallbackName: string) {
  const res = await api<Response>(path, { query, raw: true });
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Unauthenticated calls that manage the session cookies. */
export async function authPost<T>(path: string, body?: unknown, withCsrf = false): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (withCsrf) headers['X-CSRF-Token'] = readCookie('lf_csrf') ?? '';
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      localizeApiError(
        'NETWORK_ERROR',
        'Cannot reach the server. Check your connection and try again.',
      ),
    );
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
