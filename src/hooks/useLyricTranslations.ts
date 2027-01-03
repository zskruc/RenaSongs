import { useCallback, useMemo, useState } from 'react';
import type { LyricLine } from '@/api/subsonic';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { captureCustomizationOwner, customizationScope } from '@/lib/localCustomizations';
import { translateLyricDocument } from '@/lib/lyricTranslation';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useLyricDisplay } from '@/store/lyricDisplay';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { offlineTranslation } from '../../modules/offline-translation';

let sequence = 0;
const scripts: Record<string, RegExp> = {
  ko: /\p{Script=Hangul}/u,
  ru: /\p{Script=Cyrillic}/u,
  uk: /\p{Script=Cyrillic}/u,
  ar: /\p{Script=Arabic}/u,
  hi: /\p{Script=Devanagari}/u,
  th: /\p{Script=Thai}/u,
};

// Guard against translating, for example, a Chinese song with an English
// model. Ignore punctuation, short guest lines and Roman-script credits.
function matchesSource(lines: LyricLine[], from: string) {
  const script = scripts[from] ?? /\p{Script=Latin}/u;
  let letters = 0, matching = 0, kana = 0, han = 0;
  sample: for (const { value } of lines) {
    for (const char of value) {
      if (!/\p{L}/u.test(char)) continue;
      if (from === 'ja' || from === 'zh') {
        if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(char)) kana++;
        else if (/\p{Script=Han}/u.test(char)) han++;
      } else if (script.test(char)) matching++;
      if (++letters === 4096) break sample;
    }
  }
  if (!letters) return false;
  if (from === 'ja') return kana > 0 && (kana + han) >= letters * 0.3;
  if (from === 'zh') return han >= letters * 0.3 && kana < han * 0.1;
  return matching >= letters * (from === 'ko' ? 0.3 : 0.5);
}

/** Use the manual translator's profile-scoped cache. Never download a model,
 * save an edit or replace a companion supplied by the lyric source. */
export function useLyricTranslations(lines: LyricLine[], active: boolean): LyricLine[] {
  const enabled = useSettings(s => s.autoLyricTranslation);
  const from = useSettings(s => s.lyricTranslationFrom);
  const to = useSettings(s => s.lyricTranslationTo);
  const profile = useAuthStore(profileScopeId);
  const source = useAuthStore(() => customizationScope().source);
  const visible = useLyricDisplay(s => s.profile === profile && s.ready
    && (s.mode === 'both' || s.mode === 'translation'));
  const songId = usePlayerStore(s => currentSong(s)?.id);
  // A closing view still paints its last frame. Stop native work immediately
  // but keep the settled text and row heights for this exact document.
  const request = useMemo(() => visible && enabled && offlineTranslation && songId && from !== to
    ? { profile, source, from, to, songId, lines } : null,
  [visible, enabled, from, to, profile, source, songId, lines]);
  const [result, setResult] = useState<{ request: NonNullable<typeof request>; lines: LyricLine[] }>();

  useForegroundEffect(useCallback(() => {
    const native = offlineTranslation;
    if (!active || !request || !native) return;
    const { lines, songId, from, to } = request;
    if (!lines.length || lines.length > 1000 || lines.some(line => line.translation?.trim())
      || !matchesSource(lines, from)) return;

    const id = 'lyric-auto-' + ++sequence;
    let live = true, translating = false;
    const current = captureCustomizationOwner(request, () => live && currentSong(usePlayerStore.getState())?.id === songId);
    const stop = () => {
      live = false;
      if (translating) native.cancel(id);
      translating = false;
    };
    // Cancel in the store notification too. A screen may freeze or switch
    // A → B → A before React gets to the effect cleanup.
    const unsubscribeAuth = useAuthStore.subscribe(() => { if (!current()) stop(); });
    const unsubscribeSong = usePlayerStore.subscribe(s => { if (currentSong(s)?.id !== songId) stop(); });
    const detach = () => { unsubscribeAuth(); unsubscribeSong(); };
    void (async () => {
      if (!current()) return;
      const models = await native.models();
      // English is the built-in pivot model.
      if (!current()) return;
      if (![from, to].every(code => code === 'en' || models.includes(code))) {
        // The model may have been deleted while this screen was frozen.
        setResult(undefined);
        return;
      }
      translating = true;
      const document = { lines, synced: lines.some(line => line.start !== undefined) };
      const translated = await translateLyricDocument(id, document, from, to, current);
      if (current() && translated.lines.length === lines.length && translated.lines.some(line => line.translation?.trim())) {
        setResult({ request, lines: translated.lines });
      }
    })().catch(() => { /* Keep the original while models are unavailable or work is cancelled. */ })
      .finally(() => { translating = false; detach(); });
    return () => { stop(); detach(); };
  }, [active, request]));

  // Never expose a previous track's translation, even for one render.
  return result?.request === request ? result.lines : lines;
}
