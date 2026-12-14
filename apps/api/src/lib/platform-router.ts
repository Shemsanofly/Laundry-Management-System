import type { PlatformPermission } from '@linenflow/shared';
import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { platformRegistry } from '../openapi/platform-registry.js';
import {
  authenticatePlatform,
  type PlatformAuthContext,
} from '../modules/platform/platform-principal.js';
import { RouterBase, type AnyObject, type BaseDef, type Ctx } from './api-router.js';
import { forbidden } from './errors.js';

export interface PlatformCtx<P, Q, B> extends Ctx<P, Q, B> {
  operator: PlatformAuthContext;
}

interface PlatformDef<P, Q, B, R> extends BaseDef<P, Q, B, R> {
  /** All listed operator permissions are required. Omit only for the operator's own account. */
  permission?: PlatformPermission | PlatformPermission[];
  handler: (ctx: PlatformCtx<P, Q, B>) => Promise<unknown>;
}

/**
 * Router of the platform API (/api/platform/v1), used by LinenFlow's own operators. Separate from
 * the workspace API: other tokens, other cookies, its own OpenAPI document and an optional IP
 * allow list (see app.ts).
 */
export class PlatformRouter extends RouterBase {
  constructor(basePath: string, tag: string) {
    super(basePath, tag, platformRegistry);
  }

  route<
    P extends AnyObject | undefined = undefined,
    Q extends AnyObject | undefined = undefined,
    B extends ZodType | undefined = undefined,
    R extends ZodType | undefined = undefined,
  >(def: PlatformDef<P, Q, B, R>): this {
    const required = def.permission ? ([] as PlatformPermission[]).concat(def.permission) : [];
    this.document(def as BaseDef<AnyObject, AnyObject, ZodType, ZodType>, true, required);
    const authorize: RequestHandler = (req, _res, next) => {
      const operator = req.platform!;
      if (!required.every((p) => operator.permissions.has(p))) throw forbidden();
      next();
    };
    this.register(def, [authenticatePlatform, authorize], async (req, _res, ctx) =>
      def.handler({ ...ctx, operator: req.platform! }),
    );
    return this;
  }
}
