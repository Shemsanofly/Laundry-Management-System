import type { i18n as I18n } from 'i18next';
import { z } from 'zod';
import type { $ZodRawIssue } from 'zod/v4/core';

type Issue = $ZodRawIssue;

/**
 * Plain-language messages for Zod's generic checks (a required field left empty, a number too
 * small…), in the UI language. Messages written into the schemas themselves take precedence;
 * those are translated where they are shown (see lib/messages.ts).
 */
export function zodLocaleError(i18n: I18n) {
  const t = (key: string, params?: Record<string, unknown>) => i18n.t(key, params);
  return (issue: Issue): string => {
    switch (issue.code) {
      case 'invalid_type':
        return issue.input === undefined || issue.input === null || issue.input === ''
          ? t('validation.zod.required')
          : t('validation.zod.invalidType');
      case 'too_small': {
        const min = Number(issue.minimum);
        if (issue.origin === 'string')
          return min <= 1
            ? t('validation.zod.required')
            : t('validation.zod.minLength', { count: min });
        if (issue.origin === 'array' || issue.origin === 'set')
          return t('validation.zod.minItems', { count: min });
        if (issue.origin === 'date') return t('validation.zod.tooEarly');
        return issue.inclusive ? t('validation.zod.min', { min }) : t('validation.zod.gt', { min });
      }
      case 'too_big': {
        const max = Number(issue.maximum);
        if (issue.origin === 'string') return t('validation.zod.maxLength', { count: max });
        if (issue.origin === 'array' || issue.origin === 'set')
          return t('validation.zod.maxItems', { count: max });
        if (issue.origin === 'date') return t('validation.zod.tooLate');
        return issue.inclusive ? t('validation.zod.max', { max }) : t('validation.zod.lt', { max });
      }
      case 'invalid_format': {
        const format = (issue as { format?: string }).format;
        if (format === 'email') return t('validation.zod.email');
        if (format === 'url') return t('validation.zod.url');
        if (format === 'date' || format === 'datetime' || format === 'time')
          return t('validation.zod.date');
        return t('validation.zod.format');
      }
      case 'invalid_value':
        return t('validation.zod.option');
      case 'not_multiple_of':
        return t('validation.zod.multipleOf', { divisor: String(issue.divisor) });
      default:
        return t('validation.zod.invalid');
    }
  };
}

/** Installs the messages; call once after i18n is initialised (they follow language changes). */
export function installZodMessages(i18n: I18n) {
  z.config({ localeError: zodLocaleError(i18n) });
}
