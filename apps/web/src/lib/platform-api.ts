import type { PlatformSessionResponse } from '@linenflow/shared';
import { ApiError, type RequestOptions } from './api';
import { localizeApiError, localizeMessage } from './messages';

/**
 * API client of the platform console (/api/platform/v1). Completely separate from the workspace
 * client in api.ts: its own in-memory access token, its own refresh cookie (`lf_prt`, HttpOnly)
 * and CSRF cookie (`lf_pcsrf`), its own single-flight refresh. A workspace session and an
 * operator session never share a token.
 */

const BASE = '/api/platform/v1';

/** Why the console signed the operator out, shown on the sign-in page. */
export type PlatformSignOutReason = 'SESSION_IDLE_TIMEOUT' | 'SESSION_INVALID' | 'ACCOUNT_DISABLED';

type Listener = (session: PlatformSessionResponse | null, reason?: PlatformSignOutReason) => void;

let accessToken: string | null = null;
let accessExpiresAt = 0;
let refreshing: Promise<PlatformSessionResponse | null> | null = null;
const listeners = new Set<Listener>();

export function onPlatformSessionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setPlatformSession(
  res: PlatformSessionResponse | null,
  reason?: PlatformSignOutReason,
) {
  accessToken = res?.accessToken ?? null;
  accessExpiresAt = res ? new Date(res.accessTokenExpiresAt).getTime() : 0;
  listeners.forEach((l) => l(res, reason));
}

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

async function toApiError(res: Response): Promise<ApiError> {
  let body: {
    error?: {
      code?: string;
      message?: string;
      details?: { path: string; message: string }[];
      requestId?: string;
    };
  } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* non-JSON error */
  }
  const e = body.error;
  const code = e?.code ?? 'HTTP_ERROR';
  return new ApiError(
    res.status,
    code,
    localizeApiError(code, e?.message ?? `Request failed (${res.status})`),
    (e?.details ?? []).map((d) => ({ ...d, message: localizeMessage(d.message) })),
    e?.requestId,
  );
}

const networkError = () =>
  new ApiError(
    0,
    'NETWORK_ERROR',
    localizeApiError(
      'NETWORK_ERROR',
      'Cannot reach the server. Check your connection and try again.',
    ),
  );

async function doRefresh(): Promise<PlatformSessionResponse | null> {
  if (!readCookie('lf_pcsrf')) {
    if (accessToken) setPlatformSession(null, 'SESSION_INVALID');
    return null;
  }
  try {
    const res = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': readCookie('lf_pcsrf') ?? '' },
    });
    if (!res.ok) {
      if (res.status < 500) {
        const err = await toApiError(res);
        setPlatformSession(
          null,
          err.code === 'SESSION_IDLE_TIMEOUT' || err.code === 'ACCOUNT_DISABLED'
            ? err.code
            : accessToken
              ? 'SESSION_INVALID'
              : undefined,
        );
      }
      return null;
    }
    const body = (await res.json()) as PlatformSessionResponse;
    setPlatformSession(body);
    return body;
  } catch {
    return null;
  }
}

/** Single-flight refresh, serialised across tabs so rotation never races. */
export function refreshPlatformSession(): Promise<PlatformSessionResponse | null> {
  if (!refreshing) {
    const run: Promise<PlatformSessionResponse | null> =
      typeof navigator !== 'undefined' && 'locks' in navigator
        ? (navigator.locks.request(
            'linenflow-platform-refresh',
            doRefresh,
          ) as unknown as Promise<PlatformSessionResponse | null>)
        : doRefresh();
    refreshing = run.finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = `${BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

const SIGN_OUT_CODES = new Set(['SESSION_IDLE_TIMEOUT', 'SESSION_INVALID', 'ACCOUNT_DISABLED']);

export async function platformApi<T>(
  path: string,
  options: RequestOptions = {},
  retried = false,
): Promise<T> {
  if (accessToken && accessExpiresAt - Date.now() < 20_000) await refreshPlatformSession();
  const headers: Record<string, string> = { ...options.headers };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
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
    throw networkError();
  }
  if (res.status === 401 && !retried) {
    const error = await toApiError(res.clone());
    if (
      (error.code === 'TOKEN_INVALID' || error.code === 'UNAUTHENTICATED') &&
      (await refreshPlatformSession())
    )
      return platformApi<T>(path, options, true);
    if (SIGN_OUT_CODES.has(error.code))
      setPlatformSession(null, error.code as PlatformSignOutReason);
    else if (error.code === 'TOKEN_INVALID' || error.code === 'UNAUTHENTICATED')
      setPlatformSession(null, 'SESSION_INVALID');
    throw error;
  }
  if (!res.ok) throw await toApiError(res);
  if (options.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Sign-in steps and sign-out (cookie-managing calls). */
export async function platformAuthPost<T>(
  path: string,
  body?: unknown,
  withCsrf = false,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (withCsrf) headers['X-CSRF-Token'] = readCookie('lf_pcsrf') ?? '';
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw networkError();
  }
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Downloads a file from an authenticated platform endpoint. */
export async function platformDownload(
  path: string,
  query: RequestOptions['query'],
  fallbackName: string,
) {
  const res = await platformApi<Response>(path, { query, raw: true });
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
