/** Playback-only adaptation of PrimuseKit's WordLyricsDiscoveryPolicy (MIT).
 * No query persistence, lyric selection, indexing, or server writes. */
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import type { Song, SongLyrics } from '@/api/subsonic';
import { isOfflineMode } from '@/api/netGate';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { isSpokenContent } from '@/lib/currentContentKind';
import { hashKey } from '@/lib/localLibrary';
import { customizationScope, readLocalCustomization } from '@/lib/localCustomizations';
import { lyricRecordingKey, validLyricDocument } from '@/lib/lyricDocuments';
import { chosenLyricSource } from '@/lib/lyricLibraryDb';
import { DEFAULT_METADATA_SETTINGS, metadataCheck, validMetadataSettings, type MetadataSettings, type ScrapeOperation } from '@/lib/metadata/models';
import { detailMetadata, searchMetadata } from '@/lib/metadata/providers';
import { metadataOperation, metadataRecordsRevision, readMetadataRecord, subscribeMetadataRecords } from '@/lib/metadata/repository';
import { useAuthStore } from '@/store/auth';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';

const cooldown = 6 * 60 * 60 * 1000;
const completed = new Map<string, number>();
const documents = new Map<string, SongLyrics>();
const disabled = () => () => {};
const permitted = (s: ReturnType<typeof useSettings.getState>) =>
  s.hydrated && s.exploreWordLyrics === true && (s.lyricsSource === 'local' || s.lyricsSource === 'online');
const online = (s: ReturnType<typeof useAuthStore.getState>) => !s.hydrating && !s.offline && !s.autoOffline && s.auth;
const protectedSources = new Set(['edited', 'selected', 'podcast']);
const unknown = /^(?:unknown(?: artist| title)?|untitled|未知(?:艺术家|歌手|歌曲)?|无标题)$/i;
function eligible(song: Song, lyrics: SongLyrics | null | undefined, origin?: string) {
  const title = song.title?.trim(), artist = song.artist?.trim();
  return !!(song.id && title && artist && !unknown.test(title) && !unknown.test(artist)
    && !song.url && !song.vod && !song.podcastChannelId && !song.id.startsWith('podcast:') && !isSpokenContent(song)
    && lyrics !== undefined && !protectedSources.has(origin ?? '') && !protectedSources.has(lyrics?.origin ?? '')
    && !lyrics?.lines.some(line => (line.words?.length ?? 0) > 1));
}

async function unpinned(song: Song, op: ScrapeOperation) {
  const [selection, edit] = await Promise.all([
    chosenLyricSource(hashKey(op.scope.profile), song, op.current),
    readLocalCustomization(op.scope, 'lyric-edit', song.id, op.current),
  ]);
  metadataCheck(op);
  return selection === null && edit === undefined;
}

function usable(doc: SongLyrics | undefined, duration: number | undefined): doc is SongLyrics {
  if (!validLyricDocument(doc) || !doc.synced) return false;
  const limit = duration && duration > 0 ? (duration + 5) * 1000 : Infinity;
  let timed = false;
  for (const line of doc.lines) {
    if ((line.start ?? 0) > limit) return false;
    if (!line.words?.length) continue;
    if (line.words.some(word => (word.end ?? word.start) > limit)) return false;
    if (line.start !== undefined && line.words.length > 1 && line.words.some(word => word.start > line.words![0].start)
      && line.words.map(word => word.value).join('').trim() === line.value.trim()) timed = true;
  }
  return timed;
}

async function discover(key: string, song: Song, op: ScrapeOperation) {
  const settings = await readMetadataRecord<MetadataSettings>('settings', 'main', op) ?? DEFAULT_METADATA_SETTINGS;
  metadataCheck(op);
  const rule = settings.rules?.lyrics;
  if (!validMetadataSettings(settings) || !settings.enabled.includes('amll') || !settings.order.includes('amll')
    || rule?.mode === 'skip' || (rule?.preferredSource && rule.preferredSource !== 'amll') || !await unpinned(song, op)) return;
  if (Date.now() < (completed.get(key) ?? 0)) return documents.get(key);
  const { title, artist, album, duration } = song;
  const result = await searchMetadata({ title, artist, album, duration },
    { ...settings, order: ['amll'], enabled: ['amll'] }, [], op, 'lyrics');
  metadataCheck(op);
  if (result.issues.length) return;
  const [best, next] = result.candidates.filter(c => c.provider === 'amll' && c.confident && c.fields.artist && c.fields.title);
  let value: SongLyrics | undefined;
  if (best && (!next || (best.score ?? 0) > (next.score ?? 0))) {
    const detail = await detailMetadata(best, [], op, ['lyrics']);
    metadataCheck(op);
    if (usable(detail.lyrics, duration)) value = detail.lyrics;
  }
  if (!await unpinned(song, op)) return;
  metadataCheck(op);
  // Only successful, completed lookups consume the retry window. Bound large TTML documents separately.
  completed.delete(key);
  completed.set(key, Date.now() + cooldown);
  if (completed.size > 2048) completed.delete(completed.keys().next().value!);
  documents.delete(key);
  if (value) documents.set(key, value);
  if (documents.size > 8) documents.delete(documents.keys().next().value!);
  return value;
}

// A card and its full-screen view can be mounted together. Share work until the last viewer leaves.
type Lookup = { listeners: Set<(doc: SongLyrics) => void>; stop: () => void };
const running = new Map<string, Lookup>();
export function useWordLyricDiscovery(song: Song | null | undefined, lyrics: SongLyrics | null | undefined,
  origin: string | undefined, active: boolean): SongLyrics | undefined {
  const source = useSettings(s => permitted(s) ? s.lyricsSource : undefined);
  const auth = useAuthStore(online);
  const playing = usePlayerStore(s => source ? currentSong(s) : null);
  const canStart = usePlayerStore(s => !!source && active && s.isPlaying);
  const revision = useSyncExternalStore(source ? subscribeMetadataRecords : disabled, metadataRecordsRevision);
  const request = useMemo(() => {
    if (!source || !song || !auth || !playing || isOfflineMode() || !eligible(song, lyrics, origin)
      || playing.id !== song.id || lyricRecordingKey(playing) !== lyricRecordingKey(song)) return;
    const scope = customizationScope();
    if (scope.profile === 'default') return;
    const key = JSON.stringify([scope.profile, scope.source, lyricRecordingKey(song), song.title, song.artist, song.album]);
    return { scope, key, song, playing, auth, source, revision };
  }, [song, lyrics, origin, playing, auth, source, revision]);
  const [found, setFound] = useState<{ request: NonNullable<typeof request>; doc: SongLyrics }>();

  useForegroundEffect(useCallback(() => {
    // Pausing or losing focus cancels *work*, never a document already on screen.
    if (!request || !canStart || found?.request === request) return;
    const { key, song, playing, auth, revision, scope, source } = request;
    const listener = (doc: SongLyrics) => setFound({ request, doc });
    let lookup = running.get(key);
    if (!lookup) {
      const controller = new AbortController();
      const listeners = new Set<typeof listener>();
      const op = metadataOperation(scope, controller.signal, () => {
        const player = usePlayerStore.getState();
        return !controller.signal.aborted && permitted(useSettings.getState()) && useSettings.getState().lyricsSource === source && !isOfflineMode()
          && online(useAuthStore.getState()) === auth && player.isPlaying && currentSong(player) === playing
          && metadataRecordsRevision() === revision && !isSpokenContent(song);
      });
      if (!op.current()) return;
      const invalidate = () => { if (!op.current()) stop(); };
      const unsub = [usePlayerStore.subscribe((s, prev) => {
        if (s.isPlaying !== prev.isPlaying || currentSong(s) !== currentSong(prev)) invalidate();
      }), useAuthStore.subscribe(invalidate), useSettings.subscribe(invalidate), subscribeMetadataRecords(invalidate)];
      const timer = setTimeout(() => {
        void discover(key, song, op).then(doc => {
          if (doc && op.current()) listeners.forEach(notify => notify(doc));
        }).catch(() => { /* Keep the original on failure or cancellation. */ }).finally(stop);
      }, documents.has(key) ? 0 : 750);
      function stop() {
        if (controller.signal.aborted) return;
        controller.abort();
        clearTimeout(timer);
        unsub.forEach(fn => fn());
        running.delete(key);
      }
      lookup = { listeners, stop };
      running.set(key, lookup);
    }
    const shared = lookup;
    shared.listeners.add(listener);
    return () => {
      shared.listeners.delete(listener);
      if (!shared.listeners.size) shared.stop();
    };
  }, [request, canStart, found]));
  return request && found?.request === request ? found.doc : undefined;
}
