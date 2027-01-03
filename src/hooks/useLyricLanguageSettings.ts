import { useCallback, useEffect, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { useLyricDisplayMode } from './useLyricDisplay';
import { useLyricDisplay } from '@/store/lyricDisplay';
import { useAuthStore, profileScopeId } from '@/store/auth';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { captureCustomizationOwner, customizationScope } from '@/lib/localCustomizations';
import { countTranslations, pruneListeningCache } from '@/lib/listeningExtras';
import { TRANSLATION_LANGUAGES } from '@/lib/lyricTranslation';
import { useT } from '@/i18n';
import { useToast } from '@/store/toast';
import { useSettings } from '@/store/settings';
import { offlineTranslation } from '../../modules/offline-translation';
import { companionMode } from '@/lib/lyricAppearance';

export function useLyricLanguageSettings() {
  const t = useT(), focused = useIsFocused();
  const mode = useLyricDisplayMode();
  useAuthStore(s => s.offlineSource);
  const profile = profileScopeId();
  const scope = customizationScope();
  const ready = useLyricDisplay(s => s.profile === profile && s.ready);
  const translation = mode === 'both' || mode === 'translation';
  const reading = mode === 'both' || mode === 'romanization';
  const [busy, setBusy] = useState(false);
  const [cache, setCache] = useState<{profile:string; source:string; count:number}>();
  const [confirmKey, setConfirmKey] = useState('');
  const key = JSON.stringify([profile, scope.source]);
  const confirm = confirmKey === key;
  const setConfirm = (visible: boolean) => setConfirmKey(visible ? key : '');
  const [models, setModels] = useState<string[]>([]);
  const from = useSettings(s => s.lyricTranslationFrom), to = useSettings(s => s.lyricTranslationTo);
  const auto = useSettings(s => s.autoLyricTranslation);
  const enabled = auto && translation;
  const source = scope.source;
  useEffect(() => {
    if (!focused) return;
    let live = true;
    const target = customizationScope();
    const current = captureCustomizationOwner(target, () => live);
    if (translation) void countTranslations(target, current).then(n => { if (current()) setCache({profile, source, count:n}); }).catch(() => {});
    if (enabled) void offlineTranslation?.models().then(list => { if (current()) setModels(list); }).catch(() => {});
    return () => { live = false; };
  }, [profile, source, focused, translation, enabled]);
  const showError = useCallback(() => useToast.getState().show(t("Couldn't complete the action")), [t]);
  async function save(showTranslation: boolean, showReading: boolean) {
    if (busy || !ready || profile !== profileScopeId()) return;
    const owns = captureLyricOwner(profile);
    setBusy(true);
    try {
      const ok = await useLyricDisplay.getState().save(profile, companionMode(showTranslation, showReading), owns);
      if (!ok && owns()) showError();
    } finally { setBusy(false); }
  }
  async function clear() {
    setConfirm(false);
    if (!confirm || busy || profileScopeId() !== profile || source !== customizationScope().source) return;
    const current = captureCustomizationOwner(scope);
    setBusy(true);
    try {
      await pruneListeningCache('translation:', 0, scope, current);
      const count = await countTranslations(scope, current);
      if (current()) setCache({profile, source, count});
    } catch { if (current()) showError(); }
    finally { setBusy(false); }
  }
  return {
    ready: ready && !busy, count: cache?.profile === profile && cache.source === source ? cache.count : undefined,
    confirm, setConfirm, clear, translation, reading, save,
    from, to, auto, supported: !!offlineTranslation,
    available: from !== to && [from, to].every(code => code === 'en' || models.includes(code)),
    languages: TRANSLATION_LANGUAGES.map(([value, label]) => ({value, label: t(label)})),
  };
}
