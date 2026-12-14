/** Response shapes shared by the API and the web client. Dates are ISO-8601 strings on the wire. */
import type { PermissionKey } from './permissions.js';
import type { Currency, DateFormat, Locale } from './validation.js';
import type { FeatureSet, SubscriptionAccess } from './platform.js';

export type UserStatus = 'ACTIVE' | 'INVITED' | 'DISABLED';
export type TenantStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  locale: Locale;
  avatarUrl: string | null;
  twoFactorEnabled: boolean;
  role: { id: string; key: string | null; name: string; audience: 'STAFF' | 'CUSTOMER' };
  permissions: PermissionKey[];
  branchIds: string[];
  allBranches: boolean;
}

export interface SessionTenant {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  logoUrl: string | null;
  brandColor: string | null;
  settings: {
    defaultCurrency: Currency;
    timezone: string;
    locale: Locale;
    dateFormat: DateFormat;
  };
  subscription: {
    planCode: string;
    planName: string;
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    /** `inactive` means the workspace is read-only until the subscription is renewed. */
    access: SubscriptionAccess;
  } | null;
  /** Plan features after per-workspace overrides. The API enforces them; the UI only hides. */
  features: FeatureSet;
}

export interface MeResponse {
  user: SessionUser;
  tenant: SessionTenant;
}

export interface AuthTokenResponse extends MeResponse {
  accessToken: string;
  accessTokenExpiresAt: string;
}

export interface TwoFactorChallengeResponse {
  twoFactorRequired: true;
  challengeToken: string;
}

export type LoginResponse = AuthTokenResponse | TwoFactorChallengeResponse;

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: { path: string; message: string }[];
  };
}
