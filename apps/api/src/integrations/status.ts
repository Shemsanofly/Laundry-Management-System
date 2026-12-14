/**
 * The platform's external integrations as one workspace sees them (GET /tenant/integrations):
 * whether the server is configured for each, whether the workspace switched it on, whether its plan
 * includes it and whether the platform operators left it on.
 *
 * To add an integration, append one entry to INTEGRATIONS. Nothing else needs to change: the
 * endpoint and the Settings → Integrations tab render the list generically.
 */
import type {
  FeatureSet,
  IntegrationStatusDto,
  PlatformFlag,
  TenantFeature,
} from '@linenflow/shared';
import type { TenantSettings } from '@prisma/client';
import { loadEntitlements } from '../lib/entitlements.js';
import { platformFlags } from '../lib/platform-flags.js';
import { prisma } from '../lib/prisma.js';
import { emailSender } from './email/email.js';
import { channelAdapter } from './messaging/registry.js';
import { configuredPaymentProviders } from './payments/provider.js';

export interface IntegrationContext {
  tenantId: string;
  features: FeatureSet;
  flags: Record<PlatformFlag, boolean>;
  /** The workspace's settings row (null for a workspace that has none yet). */
  settings: TenantSettings | null;
}

export interface IntegrationDefinition {
  key: string;
  category: string;
  /** Plan feature that includes it; null = part of every plan. */
  feature: TenantFeature | null;
  /** Platform flag that can switch it off for everyone; null = none. */
  platformFlag: PlatformFlag | null;
  /** Provider name and whether the server has its credentials and configuration. */
  provider: () => { name: string | null; configured: boolean };
  /** Whether the workspace switched it on (true for integrations without a workspace switch). */
  enabledForWorkspace: (ctx: IntegrationContext) => boolean;
}

export const INTEGRATIONS: IntegrationDefinition[] = [
  {
    key: 'email',
    category: 'messaging',
    feature: null,
    platformFlag: null,
    provider: () => ({ name: 'smtp', configured: emailSender().enabled }),
    enabledForWorkspace: () => true,
  },
  {
    key: 'sms',
    category: 'messaging',
    feature: 'smsMessages',
    platformFlag: 'outboundSms',
    provider: () => {
      const a = channelAdapter('SMS');
      return { name: a.provider, configured: a.configured };
    },
    enabledForWorkspace: (ctx) => ctx.settings?.smsEnabled ?? false,
  },
  {
    key: 'whatsapp',
    category: 'messaging',
    feature: 'whatsappMessages',
    platformFlag: 'outboundWhatsapp',
    provider: () => {
      const a = channelAdapter('WHATSAPP');
      return { name: a.provider, configured: a.configured };
    },
    enabledForWorkspace: (ctx) => ctx.settings?.whatsappEnabled ?? false,
  },
  {
    // Mobile-money payment requests (docs/PAYMENTS.md). No provider adapter ships with LinenFlow,
    // so this stays unconfigured until a verified adapter is registered and configured.
    key: 'mobileMoney',
    category: 'payments',
    feature: 'mobileMoneyPayments',
    platformFlag: 'paymentCollection',
    provider: () => {
      const providers = configuredPaymentProviders();
      return {
        name: providers.length ? providers.map((p) => p.displayName).join(', ') : null,
        configured: providers.length > 0,
      };
    },
    enabledForWorkspace: () => true,
  },
];

export async function integrationContext(tenantId: string): Promise<IntegrationContext> {
  const [ent, flags, settings] = await Promise.all([
    loadEntitlements(tenantId),
    platformFlags(),
    prisma.tenantSettings.findUnique({ where: { tenantId } }),
  ]);
  return { tenantId, features: ent.features, flags, settings };
}

export function integrationStatus(
  def: IntegrationDefinition,
  ctx: IntegrationContext,
): IntegrationStatusDto {
  const provider = def.provider();
  const includedInPlan = def.feature ? ctx.features[def.feature] : true;
  const platformFlagOn = def.platformFlag ? ctx.flags[def.platformFlag] : true;
  const enabledForWorkspace = def.enabledForWorkspace(ctx);
  return {
    key: def.key,
    category: def.category,
    provider: provider.name,
    configured: provider.configured,
    enabledForWorkspace,
    includedInPlan,
    platformFlagOn,
    feature: def.feature,
    platformFlag: def.platformFlag,
    active: provider.configured && enabledForWorkspace && includedInPlan && platformFlagOn,
  };
}

export async function integrationStatuses(tenantId: string): Promise<IntegrationStatusDto[]> {
  const ctx = await integrationContext(tenantId);
  return INTEGRATIONS.map((def) => integrationStatus(def, ctx));
}
