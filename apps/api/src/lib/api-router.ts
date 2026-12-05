import type { PermissionKey } from '@linenflow/shared';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { z, ZodObject, ZodType } from 'zod';
import { authenticate, type AuthContext } from '../middleware/authenticate.js';
import { forbidden, validationError, type ErrorDetail } from './errors.js';
import { errorResponseSchema, registry } from '../openapi/registry.js';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type AnyObject = ZodObject;

type Out<T> = T extends ZodType ? z.output<T> : undefined;

interface BaseDef<P, Q, B, R> {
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

interface Ctx<P, Q, B> {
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
  handler: (ctx: AuthedCtx<P, Q, B>) => Promise<unknown>;
}

interface PublicDef<P, Q, B, R> extends BaseDef<P, Q, B, R> {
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
 * A thin wrapper around Express Router that:
 *  - validates params, query and body with Zod (422 on failure);
 *  - authenticates and checks permissions declaratively;
 *  - registers every route in the OpenAPI document, so docs cannot drift from the code.
 */
export class ApiRouter {
  readonly router = Router();

  constructor(
    /** Mount path below /api/v1, e.g. `/users`. */
    readonly basePath: string,
    readonly tag: string,
  ) {}

  private document(
    def: BaseDef<AnyObject, AnyObject, ZodType, ZodType>,
    secured: boolean,
    permissions: string[],
  ) {
    const status = def.status ?? (def.response ? 200 : 204);
    const permissionNote = permissions.length
      ? `\n\n**Requires:** \`${permissions.join('`, `')}\``
      : '';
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

    registry.registerPath({
      method: def.method,
      path: toOpenApiPath(`${this.basePath}${def.path === '/' ? '' : def.path}`),
      tags: def.tags ?? [this.tag],
      summary: def.summary,
      description: `${def.description ?? ''}${permissionNote}`.trim() || undefined,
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

  private register<P, Q, B>(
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
      next();
    };
    this.register(def, [authenticate, authorize], async (req, _res, ctx) =>
      def.handler({ ...ctx, auth: req.auth!, db: req.auth!.db }),
    );
    return this;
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
