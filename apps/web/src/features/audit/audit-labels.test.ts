import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '@linenflow/shared';
import en from '@/i18n/locales/en.json';
import sw from '@/i18n/locales/sw.json';
import { AUDIT_ACTION_FILTERS } from './audit-labels';

const key = (action: string) => action.replace(/\./g, '_');

describe('audit action labels', () => {
  it('has an English and a Kiswahili label for every action the API records', () => {
    const missing = (actions: Record<string, string>) =>
      AUDIT_ACTIONS.filter((a) => !actions[key(a)]);
    expect(missing(en.audit.actions)).toEqual([]);
    expect(missing(sw.audit.actions)).toEqual([]);
  });

  it('has no label for an action the API no longer records', () => {
    const known = new Set<string>(AUDIT_ACTIONS.map(key));
    expect(Object.keys(en.audit.actions).filter((k) => !known.has(k))).toEqual([]);
    expect(Object.keys(sw.audit.actions).filter((k) => !known.has(k))).toEqual([]);
  });

  it('puts every action in a labelled filter group', () => {
    expect(AUDIT_ACTIONS.filter((a) => !AUDIT_ACTION_FILTERS.some((g) => a.startsWith(g)))).toEqual(
      [],
    );
    for (const g of AUDIT_ACTION_FILTERS) {
      const group = g.replace('.', '') as keyof typeof en.audit.groups;
      expect(en.audit.groups[group], g).toBeTruthy();
      expect(sw.audit.groups[group], g).toBeTruthy();
    }
  });

  it('labels every kind of record an entry can point at, and no other', () => {
    for (const locale of [en, sw]) {
      const entities: Record<string, string> = locale.audit.entities;
      expect(AUDIT_ENTITY_TYPES.filter((e) => !entities[e])).toEqual([]);
      expect(
        Object.keys(entities).filter((k) => !(AUDIT_ENTITY_TYPES as readonly string[]).includes(k)),
      ).toEqual([]);
    }
  });

  it('labels every actor type', () => {
    for (const actor of ['USER', 'PLATFORM_USER', 'SYSTEM'] as const) {
      expect(en.audit.actor[actor]).toBeTruthy();
      expect(sw.audit.actor[actor]).toBeTruthy();
    }
  });
});
