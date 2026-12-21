import { requireOptionalNativeModule } from 'expo-modules-core';

import { LANGUAGES, type Language } from './languages';

export const appLocale = requireOptionalNativeModule<{
  get: () => string | null;
  set: (tag: string) => boolean;
  getSystemLocales?: () => string[];
}>('AppLocale');

/** Map a BCP 47 tag to a language the app actually supports. */
export function matchLanguage(tag?: string | null): Language | null {
  if (!tag) return null;
  const normalized = tag.replace(/_/g, '-').toLowerCase();
  const exact = LANGUAGES.find((entry) => entry.code.toLowerCase() === normalized);
  if (exact) return exact.code;
  const [base, ...parts] = normalized.split('-');
  if (base === 'zh' && parts.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part))) return null;
  return LANGUAGES.find((entry) => entry.code.toLowerCase().split('-')[0] === base)?.code ?? null;
}

export function preferredSystemLanguage(): Language {
  try {
    const locales = appLocale?.getSystemLocales?.();
    if (locales?.length) {
      for (const tag of locales) {
        const language = matchLanguage(tag);
        if (language) return language;
      }
      return 'en';
    }
  } catch { /* Older runtimes can still supply their locale through Intl. */ }
  try {
    return matchLanguage(Intl.DateTimeFormat().resolvedOptions().locale) ?? 'en';
  } catch {
    return 'en';
  }
}
