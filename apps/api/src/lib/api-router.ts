import type { PermissionKey, TenantFeature } from '@linenflow/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { z, ZodObject, ZodType } from 'zod';
import { authenticate, type AuthContext } from '../middleware/authenticate.js';
import { featureNotInPlan, subscriptionInactive } from './entitlements.js';
import { forbidden, validationError, type ErrorDetail } from './errors.js';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponseSchema, registry } from '../openapi/registry.js';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
export type AnyObject = ZodObject;

type Out<T> = T extends ZodType ? z.output<T> : undefined;

export interface BaseDef<P, Q, B, R> {
  method: Method;
  /** Express-style path relative to the router's base, e.g. `/:id`. */
  path: string;
  summary: string;
  description?: string;
  params?: P;
  query?: Q;
  body?: B;
  /** Response schema used for documentation. */
  response?: R;
  /** Success status code (defaults: 200 with body, 204 without). */
  status?: number;
  /** Extra middleware run before validation (rate limiters, CSRF checks, uploads …). */
  middleware?: RequestHandler[];
  /** Mark multipart/form-data endpoints in docs. */
  multipart?: { field: string; description: string };
  tags?: string[];
}

export interface Ctx<P, Q, B> {
  req: Request;
  res: Response;
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
}

export interface AuthedCtx<P, Q, B> extends Ctx<P, Q, B> {
  auth: AuthContext;
  db: AuthContext['db'];
}

interface AuthedDef<P, Q, B, R> extends BaseDef<P, Q, B, R> {
  /** All listed permissions are required. */
  permission?: PermissionKey | PermissionKey[];
  /** At least one listed permission is required. */
  anyPermission?: PermissionKey[];
  /**
   * Which kind of account may call the route. Defaults to STAFF so that customer-portal accounts
   * can never reach back-office endpoints, even ones without a specific permission.
   */
  audience?: 'STAFF' | 'CUSTOMER' | 'ANY';
  /** Plan feature the route belongs to; without it the route answers 402 FEATURE_NOT_IN_PLAN. */
  feature?: TenantFeature;
  /**
   * A workspace whose subscription is inactive is read-only: GET routes work, every other route
   * answers 402 SUBSCRIPTION_INACTIVE unless it sets this (sign-in, profile, billing, support …).
   */
  allowWhenInactive?: boolean;
  handler: (ctx: AuthedCtx<P, Q, B>) => Promise<unknown>;
}

export interface PublicDef<P, Q, B, R> extends BaseDef<P, Q, B, R> {
  handler: (ctx: Ctx<P, Q, B>) => Promise<unknown>;
}

function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function issues(error: z.ZodError, prefix: string): ErrorDetail[] {
  return error.issues.map((i) => ({
    path: [prefix, ...i.path.map(String)].filter(Boolean).join('.'),
    message: i.message,
  }));
}

function parsePart(schema: ZodType | undefined, value: unknown, prefix: string): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(value ?? {});
  if (!result.success) throw validationError(issues(result.error, prefix));
  return result.data;
}

/**
 * Shared machinery of the workspace and platform routers: Zod validation of params, query and body
 * (422 on failure), declarative pre-handlers, and registration of every route in an OpenAPI
 * registry so docs cannot drift from the code.
 */
export abstract class RouterBase {
  readonly router = Router();

  constructor(
    /** Mount path below the API prefix, e.g. `/users`. */
    readonly basePath: string,
    readonly tag: string,
    private readonly openApi: OpenAPIRegistry,
  ) {}

  protected document(
    def: BaseDef<AnyObject, AnyObject, ZodType, ZodType>,
    secured: boolean,
    notes: string[],
  ) {
    const status = def.status ?? (def.response ? 200 : 204);
    const permissionNote = notes.length ? `\n\n**Requires:** \`${notes.join('`, `')}\`` : '';
    const featureNote =
      'feature' in def && def.feature ? `\n\n**Plan feature:** \`${String(def.feature)}\`` : '';
    const body = def.multipart
      ? {
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object' as const,
                properties: {
                  [def.multipart.field]: {
                    type: 'string' as const,
                    format: 'binary',
                    description: def.multipart.description,
                  },
                },
                required: [def.multipart.field],
              },
            },
          },
        }
      : def.body
        ? { content: { 'application/json': { schema: def.body } } }
        : undefined;

    this.openApi.registerPath({
      method: def.method,
      path: toOpenApiPath(`${this.basePath}${def.path === '/' ? '' : def.path}`),
      tags: def.tags ?? [this.tag],
      summary: def.summary,
      description: `${def.description ?? ''}${permissionNote}${featureNote}`.trim() || undefined,
      security: secured ? [{ bearerAuth: [] }] : [],
      request: {
        ...(def.params ? { params: def.params } : {}),
        ...(def.query ? { query: def.query } : {}),
        ...(body ? { body } : {}),
      },
      responses: {
        [status]: def.response
          ? { description: 'Success', content: { 'application/json': { schema: def.response } } }
          : { description: 'Success' },
        ...(def.body || def.query || def.params
          ? {
              422: {
                description: 'Validation error',
                content: { 'application/json': { schema: errorResponseSchema } },
              },
            }
          : {}),
        ...(secured
          ? {
              401: {
                description: 'Not authenticated',
                content: { 'application/json': { schema: errorResponseSchema } },
              },
              403: {
                description: 'Forbidden',
                content: { 'application/json': { schema: errorResponseSchema } },
              },
            }
          : {}),
      },
    });
  }

  protected register<P, Q, B>(
    def: BaseDef<P, Q, B, unknown>,
    pre: RequestHandler[],
    run: (req: Request, res: Response, parsed: Ctx<P, Q, B>) => Promise<unknown>,
  ) {
    const status = def.status;
    this.router[def.method](
      def.path,
      ...pre,
      ...(def.middleware ?? []),
      async (req: Request, res: Response) => {
        const ctx = {
          req,
          res,
          params: parsePart(def.params as ZodType | undefined, req.params, 'params'),
          query: parsePart(def.query as ZodType | undefined, req.query, 'query'),
          body: parsePart(def.body as ZodType | undefined, req.body, ''),
        } as Ctx<P, Q, B>;
        const result = await run(req, res, ctx);
        if (res.headersSent) return;
        if (result === undefined) res.status(status ?? 204).end();
        else res.status(status ?? 200).json(result);
      },
    );
  }

  /** Unauthenticated route (login, password reset, health …). */
  publicRoute<
    P extends AnyObject | undefined = undefined,
    Q extends AnyObject | undefined = undefined,
    B extends ZodType | undefined = undefined,
    R extends ZodType | undefined = undefined,
  >(def: PublicDef<P, Q, B, R>): this {
    this.document(def as BaseDef<AnyObject, AnyObject, ZodType, ZodType>, false, []);
    this.register(def, [], async (_req, _res, ctx) => def.handler(ctx));
    return this;
  }
}

/** Router of the workspace API (/api/v1): staff and customer-portal accounts of one tenant. */
export class ApiRouter extends RouterBase {
  constructor(basePath: string, tag: string) {
    super(basePath, tag, registry);
  }

  /** Authenticated route. */
  route<
    P extends AnyObject | undefined = undefined,
    Q extends AnyObject | undefined = undefined,
    B extends ZodType | undefined = undefined,
    R extends ZodType | undefined = undefined,
  >(def: AuthedDef<P, Q, B, R>): this {
    const all = def.permission ? ([] as PermissionKey[]).concat(def.permission) : [];
    const any = def.anyPermission ?? [];
    this.document(def as BaseDef<AnyObject, AnyObject, ZodType, ZodType>, true, [
      ...all,
      ...(any.length ? [`one of: ${any.join(' | ')}`] : []),
    ]);
    // Authorization runs before validation and uploads so that unauthorised callers learn nothing
    // about the expected input and cannot make the server buffer files.
    const authorize: RequestHandler = (req, _res, next) => {
      const auth = req.auth!;
      const audience = def.audience ?? 'STAFF';
      if (audience !== 'ANY' && auth.audience !== audience) throw forbidden();
      if (!all.every((p) => auth.permissions.has(p))) throw forbidden();
      if (any.length && !any.some((p) => auth.permissions.has(p))) throw forbidden();
      if (def.feature && !auth.features[def.feature]) throw featureNotInPlan(def.feature);
      if (
        auth.subscriptionAccess === 'inactive' &&
        def.method !== 'get' &&
        !def.allowWhenInactive
      ) {
        throw subscriptionInactive();
      }
      next();
    };
    this.register(def, [authenticate, authorize], async (req, _res, ctx) =>
      def.handler({ ...ctx, auth: req.auth!, db: req.auth!.db }),
    );
    return this;
  }
}
