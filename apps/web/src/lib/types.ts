/** Response DTOs of the LinenFlow API (mirrors the OpenAPI document). */
import type { DateFormat, Paginated } from '@linenflow/shared';

export type { Paginated };

export interface UserDto {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  jobTitle: string | null;
  status: 'ACTIVE' | 'INVITED' | 'DISABLED';
  locale: string;
  role: { id: string; key: string | null; name: string; isProtected: boolean };
  branches: { id: string; code: string; name: string }[];
  twoFactorEnabled: boolean;
  isLocked: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface RoleDto {
  id: string;
  key: string | null;
  name: string;
  description: string | null;
  audience: 'STAFF' | 'CUSTOMER';
  isSystem: boolean;
  isProtected: boolean;
  permissions: string[];
  userCount: number;
  updatedAt: string;
}

export interface BranchDto {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  dailyTargetKg: string | null;
  userCount: number;
  createdAt: string;
}

export interface AuditLogDto {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  actorType: string;
  actor: { id: string; name: string; email: string } | null;
  changes: unknown;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  type: string;
  severity: 'info' | 'success' | 'warning' | 'critical' | string;
  title: string;
  body: string | null;
  link: string | null;
  /** Values for the localized text (`notificationTypes.<type>.title|body`). */
  params?: Record<string, string | number>;
  readAt: string | null;
  createdAt: string;
}

export interface TenantDto {
  profile: {
    id: string;
    slug: string;
    name: string;
    legalName: string | null;
    tin: string | null;
    vrn: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    country: string;
    website: string | null;
    brandColor: string | null;
    logoUrl: string | null;
    status: string;
    createdAt: string;
  };
  settings: {
    defaultCurrency: 'TZS' | 'USD';
    timezone: string;
    locale: 'en' | 'sw';
    dateFormat: DateFormat;
    vatEnabled: boolean;
    vatRatePercent: string;
    invoicePrefix: string;
    orderPrefix: string;
    sessionTimeoutMinutes: number;
    electricityTariffPerKwh: string | null;
    waterTariffPerM3: string | null;
  };
}

export interface SubscriptionInfo {
  plan: {
    code: string;
    name: string;
    monthlyPrice: string;
    currency: string;
    maxUsers: number;
    maxBranches: number;
    features: Record<string, boolean>;
  } | null;
  status: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  usage: { users: number; branches: number };
  channels: { name: string; enabled: boolean; disabledReason?: string }[];
}

export interface OverviewDto {
  counts: {
    activeUsers: number;
    disabledUsers: number;
    lockedUsers: number;
    twoFactorUsers: number;
    branches: number;
    roles: number;
  };
  setup: {
    profileComplete: boolean;
    logoUploaded: boolean;
    hasTeam: boolean;
    twoFactorAdoptionPercent: number;
  };
  recentActivity: {
    id: string;
    action: string;
    entityType: string | null;
    entityId: string | null;
    actor: { id: string; name: string } | null;
    actorType: string;
    createdAt: string;
  }[];
}

export interface SessionDto {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export interface SearchHit {
  id: string;
  title: string;
  subtitle: string | null;
  type: 'user' | 'branch' | 'role' | string;
  url: string;
}
