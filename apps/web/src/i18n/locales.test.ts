import { PLATFORM_PERMISSIONS, isPermissionKey } from '@linenflow/shared';
import en from './locales/en.json';
import sw from './locales/sw.json';

type Tree = { [k: string]: string | Tree };

function flatten(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : flatten(v, `${prefix}${k}.`),
  );
}

const enKeys = new Set(flatten(en));
const swKeys = new Set(flatten(sw));

/** Static `t('a.b.c')` keys used in source files. */
function usedKeys(): string[] {
  const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  const keys = new Set<string>();
  for (const src of Object.values(files)) {
    for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) keys.add(m[1]!);
    // Any other quoted 'namespace.key' literal (e.g. keys chosen at runtime), except permission keys.
    for (const m of src.matchAll(/'([a-z][a-zA-Z]*(?:\.[a-zA-Z0-9_]+)+)'/g)) {
      const k = m[1]!;
      if (namespaces.has(k.split('.')[0]!) && !isPermissionKey(k) && !isPlatformPermission(k))
        keys.add(k);
    }
  }
  return [...keys];
}

const namespaces = new Set(Object.keys(en));
/** Operator permissions of the platform console (e.g. 'support.view'), not translation keys. */
const isPlatformPermission = (k: string) => (PLATFORM_PERMISSIONS as readonly string[]).includes(k);

const has = (set: Set<string>, key: string) => set.has(key) || set.has(`${key}_one`);

describe('translations', () => {
  it('English and Kiswahili define exactly the same keys', () => {
    expect([...enKeys].filter((k) => !swKeys.has(k))).toEqual([]);
    expect([...swKeys].filter((k) => !enKeys.has(k))).toEqual([]);
  });

  it('every key used in the code exists in English', () => {
    expect(usedKeys().filter((k) => !has(enKeys, k))).toEqual([]);
  });

  it('keeps interpolation variables identical across languages', () => {
    const vars = (s: string) =>
      [...s.matchAll(/\{\{(\w+)\}\}/g)]
        .map((m) => m[1])
        .sort()
        .join(',');
    const lookup = (tree: Tree, key: string) =>
      key.split('.').reduce<Tree | string>((n, p) => (n as Tree)[p]!, tree) as string;
    const mismatched = [...enKeys].filter((k) => vars(lookup(en, k)) !== vars(lookup(sw, k)));
    expect(mismatched).toEqual([]);
  });
});
