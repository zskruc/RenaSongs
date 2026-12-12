import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import { useLyrics } from '@/hooks/useLyrics';
import { tg } from '@/i18n';
import { captureCustomizationOwner } from '@/lib/localCustomizations';
import { fetchMetadataArtwork } from '@/lib/metadata/artwork';
import { isMetadataSongMissing } from '@/lib/metadata/catalog';
import { searchMetadataReleases } from '@/lib/metadata/providers';
import { metadataOperation } from '@/lib/metadata/repository';
import { exactPlaybackRelease, lyricsOverrunRecording } from '@/lib/playbackMetadataPolicy';
import { useAuthStore } from '@/store/auth';
import { useLyricToolTarget } from '@/store/lyricToolTarget';
import { canDislikeSong, usePlaybackAdaptations } from '@/store/playbackAdaptations';
import { currentSong, usePlayerStore } from '@/store/player';
import { useToast } from '@/store/toast';

const triedArtwork = new Map<string, number>();
const promptedLyrics = new Set<string>();

export function PlaybackMetadataAssists() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => listener.remove();
  }, []);
  const song = usePlayerStore(currentSong), playing = usePlayerStore((state) => state.isPlaying);
  const duration = usePlayerStore((state) => state.durationSec);
  const { key, autoCover, lyricTimingPrompt } = usePlaybackAdaptations();
  const offline = useAuthStore((state) => state.offline && !state.autoOffline);
  const music = active && playing && song && canDislikeSong(song) ? song : undefined;
  const lyrics = useLyrics(lyricTimingPrompt ? music : undefined);

  useEffect(() => {
    if (!music || !key || !lyricTimingPrompt || !lyrics.sourceLyrics || lyrics.localEdit || !lyricsOverrunRecording(lyrics.data, duration)) return;
    const id = JSON.stringify([key, music.id]);
    if (promptedLyrics.has(id)) return;
    const owns = captureCustomizationOwner();
    const timer = setTimeout(() => {
      if (!owns() || currentSong(usePlayerStore.getState()) !== music || AppState.currentState !== 'active') return;
      if (useToast.getState().message) return;
      promptedLyrics.add(id);
      if (promptedLyrics.size > 500) promptedLyrics.delete(promptedLyrics.values().next().value!);
      useToast.getState().show(tg('These lyrics may be for a longer version'), {
        label: tg('Check timing'), run: () => {
          if (!owns() || currentSong(usePlayerStore.getState()) !== music) return;
          useLyricToolTarget.getState().open(music);
          router.push('/settings/lyrics-tools');
        },
      });
    }, 2000);
    return () => clearTimeout(timer);
  }, [duration, key, lyricTimingPrompt, lyrics.data, lyrics.localEdit, lyrics.sourceLyrics, music]);

  useEffect(() => {
    if (!autoCover || !key || !music?.albumId || !music.album || !(music.albumArtist || music.artist) || offline) return;
    const id = JSON.stringify([key, music.albumId]);
    if ((triedArtwork.get(id) ?? 0) > Date.now()) return;
    const controller = new AbortController();
    const operation = metadataOperation(undefined, controller.signal,
      () => AppState.currentState === 'active' && currentSong(usePlayerStore.getState()) === music);
    const remember = (durationMs: number) => {
      if (!operation.current() || controller.signal.aborted) return;
      triedArtwork.set(id, Date.now() + durationMs);
      if (triedArtwork.size > 512) triedArtwork.delete(triedArtwork.keys().next().value!);
    };
    const timer = setTimeout(() => void (async () => {
      if (!operation.current() || !await isMetadataSongMissing(music, ['cover'], operation)) {
        remember(24 * 60 * 60 * 1000);
        return;
      }
      const releases = await searchMetadataReleases(music.album!, music.albumArtist || music.artist, 'itunes', operation);
      const release = exactPlaybackRelease(music, releases);
      if (release?.coverUrl) await fetchMetadataArtwork(release.coverUrl, 'album', music.albumId!, operation, async () => {
        if (!await isMetadataSongMissing(music, ['cover'], operation)) throw new Error('Artwork already exists');
      });
      remember(24 * 60 * 60 * 1000);
    })().catch(() => remember(30 * 60 * 1000)), 2500);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [autoCover, key, music, offline]);
  return null;
}
