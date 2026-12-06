import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import sw from './locales/sw.json';
import { installZodMessages } from './zod-errors';

export const LANGUAGE_KEY = 'lf.locale';
export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'sw', label: 'Kiswahili' },
] as const;

function initialLanguage(): 'en' | 'sw' {
  const saved = localStorage.getItem(LANGUAGE_KEY);
  if (saved === 'en' || saved === 'sw') return saved;
  return navigator.language?.toLowerCase().startsWith('sw') ? 'sw' : 'en';
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, sw: { translation: sw } },
  lng: initialLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React already escapes
  returnNull: false,
});

document.documentElement.lang = i18n.language;
// Generic validation messages follow the UI language (the error map reads it at validation time).
installZodMessages(i18n);

export async function setLanguage(code: 'en' | 'sw') {
  localStorage.setItem(LANGUAGE_KEY, code);
  document.documentElement.lang = code;
  await i18n.changeLanguage(code);
}

export default i18n;
