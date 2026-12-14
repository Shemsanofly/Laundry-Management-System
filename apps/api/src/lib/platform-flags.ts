import { PLATFORM_FLAGS, PLATFORM_FLAG_KEYS, type PlatformFlag } from '@linenflow/shared';
import { prisma } from './prisma.js';

/**
 * Platform-wide switches set by operators (PlatformFeatureFlag rows; a missing row means the
 * default in PLATFORM_FLAGS). Read through a short cache: with several API instances a change
 * reaches the others within CACHE_MS.
 */
const CACHE_MS = 10_000;
let cache: { at: number; flags: Record<PlatformFlag, boolean> } | null = null;

export async function platformFlags(): Promise<Record<PlatformFlag, boolean>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.flags;
  const rows = await prisma.platformFeatureFlag.findMany();
  const flags = Object.fromEntries(
    PLATFORM_FLAG_KEYS.map((key) => [
      key,
      rows.find((r) => r.key === key)?.enabled ?? PLATFORM_FLAGS[key].default,
    ]),
  ) as Record<PlatformFlag, boolean>;
  cache = { at: Date.now(), flags };
  return flags;
}

export async function isPlatformFlagOn(key: PlatformFlag): Promise<boolean> {
  return (await platformFlags())[key];
}

/** Call after changing a flag so this instance applies it at once. */
export function invalidatePlatformFlags() {
  cache = null;
}
