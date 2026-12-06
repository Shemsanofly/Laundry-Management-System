/** Types for extract-messages.mjs (used by src/i18n/messages.test.ts). */
export const REPO_ROOT: string;
export function messageKey(message: string): string;
export function extractMessages(root?: string): string[];
export function missingTranslations(lang: 'en' | 'sw', root?: string): string[];
