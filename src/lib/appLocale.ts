/**
 * The app's language kept in step with Android's per-app language setting
 * (Android 13+, native module `AppLocale`; the list of languages the system
 * offers comes from `plugins/withAppLocales.js`).
 *
 * Fresh installs follow the phone's language. An explicit choice in Android
 * or the app takes precedence and is kept in sync on foreground entry.
 */
import { AppState } from 'react-native';

import type { Language } from '@/i18n/languages';
import { appLocale, matchLanguage, preferredSystemLanguage } from '@/i18n/systemLanguage';
import { useSettings } from '@/store/settings';

function androidAppLanguage(): Language | null {
  try {
    return matchLanguage(appLocale?.get());
  } catch {
    return null;
  }
}

function writeSystem(language: Language) {
  try {
    appLocale?.set(language);
  } catch {
    // The system keeps what it had; the app still speaks the right language.
  }
}

function reconcile() {
  const { language, languageSelected, setLanguage } = useSettings.getState();
  const chosen = androidAppLanguage();
  if (chosen) {
    if (!languageSelected || chosen !== language) setLanguage(chosen);
  } else if (languageSelected) {
    writeSystem(language);
  } else {
    const inherited = preferredSystemLanguage();
    if (inherited !== language) useSettings.setState({ language: inherited });
  }
}

let started = false;

/** Once, at startup. Waits for the saved language before comparing. */
export function initAppLocale() {
  if (started) return;
  started = true;
  const begin = () => {
    reconcile();
    useSettings.subscribe((state, previous) => {
      if (state.languageSelected && (!previous.languageSelected || state.language !== previous.language)
        && androidAppLanguage() !== state.language) writeSystem(state.language);
    });
    AppState.addEventListener('change', (state) => {
      if (state === 'active') reconcile();
    });
  };
  if (useSettings.getState().hydrated) begin();
  else {
    const stop = useSettings.subscribe((s) => {
      if (!s.hydrated) return;
      stop();
      begin();
    });
  }
}
