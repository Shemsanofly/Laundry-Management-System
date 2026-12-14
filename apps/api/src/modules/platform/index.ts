import type { PlatformRouter } from '../../lib/platform-router.js';
import { platformAuthRouter } from './auth/platform-auth.routes.js';

/** Routers of the platform API, mounted under /api/platform/v1 (see app.ts). */
export const platformModules: PlatformRouter[] = [platformAuthRouter];
