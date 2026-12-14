import type { AuthContext } from '../middleware/authenticate.js';
import type { PlatformAuthContext } from '../modules/platform/platform-principal.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
      /** Signed-in platform operator (only on /api/platform/v1 routes). */
      platform?: PlatformAuthContext;
    }
  }
}

export {};
