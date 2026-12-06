/**
 * Server and schema messages are shown in the reader's language (lib/messages.ts). This test runs
 * the same extraction as `node scripts/extract-messages.mjs` and fails when an API error or a
 * shared-schema message has no translation, so a new message is translated in the same change.
 */
import { messageKey } from '@linenflow/shared';
import { z } from 'zod';
import {
  extractMessages,
  messageKey as scriptMessageKey,
  missingTranslations,
} from '../../scripts/extract-messages.mjs';
import { localizeApiError, localizeMessage } from '@/lib/messages';
import i18n, { setLanguage } from './index';

describe('server messages', () => {
  afterEach(async () => {
    await setLanguage('en');
  });

  it('finds the API and schema messages', () => {
    const all = extractMessages();
    expect(all.length).toBeGreaterThan(300);
    expect(all).toContain('Order not found');
    expect(all).toContain('{{orderNumber}} is already invoiced');
  });

  it('has an English and a Kiswahili text for every message', () => {
    expect(missingTranslations('en')).toEqual([]);
    expect(missingTranslations('sw')).toEqual([]);
  });

  it('keys messages the same way as the shared package', () => {
    for (const m of extractMessages()) expect(scriptMessageKey(m)).toBe(messageKey(m));
  });

  it('translates fixed messages, runtime messages and error codes', async () => {
    await setLanguage('sw');
    expect(localizeMessage('Order not found')).toBe('Oda haikupatikana');
    expect(localizeMessage('ORD-00012 is already invoiced')).toBe(
      'ORD-00012 tayari imetolewa ankara',
    );
    expect(localizeApiError('NETWORK_ERROR', 'Cannot reach the server.')).toMatch(/seva/);
    // Text the catalogue does not know is shown as sent.
    expect(localizeMessage('Something new from the server')).toBe('Something new from the server');
    await setLanguage('en');
    expect(localizeMessage('ORD-00012 is already invoiced')).toBe('ORD-00012 is already invoiced');
  });

  it('gives generic validation messages in the UI language', async () => {
    const schema = z.object({ name: z.string().min(3), qty: z.number().max(5) });
    await setLanguage('sw');
    const sw = schema.safeParse({ name: 'ab', qty: 9 });
    expect(sw.error?.issues.map((i) => i.message)).toEqual([
      i18n.t('validation.zod.minLength', { count: 3 }),
      i18n.t('validation.zod.max', { max: 5 }),
    ]);
    expect(sw.error?.issues[0]?.message).toMatch(/herufi 3/);
    await setLanguage('en');
    expect(schema.safeParse({ name: 'ab', qty: 1 }).error?.issues[0]?.message).toBe(
      'Must be at least 3 characters',
    );
  });
});
