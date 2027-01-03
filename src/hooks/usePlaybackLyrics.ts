import { useMemo } from 'react';
import type { Song } from '@/api/subsonic';
import { lyricOverrunsTrack } from '@/lib/lyricAppearance';
import { isSpokenContent } from '@/lib/currentContentKind';
import { normalizeLyricOffset, shiftSongLyrics } from '@/lib/lyricTiming';
import { useLyricOffsets } from '@/store/lyricOffsets';
import { useSettings } from '@/store/settings';
import { profileScopeId } from '@/store/auth';
import { useLyrics } from './useLyrics';
import { useWordLyricDiscovery } from './useWordLyricDiscovery';

/** Discovery and playback warnings are presentation-only. Editors, exports,
 * and offline downloads continue to see the selected original document. */
export function usePlaybackLyrics(song: Song | undefined, active: boolean) {
  const lyrics = useLyrics(song);
  const checked = useSettings(s => s.checkLyricTiming);
  const found = useWordLyricDiscovery(song, lyrics.unshiftedLyrics, lyrics.origin,
    active && !lyrics.isPending && !lyrics.isError && !lyrics.localEditPending && !lyrics.localEditError);
  const offset = useLyricOffsets(s => s.profile === profileScopeId() ? normalizeLyricOffset(s.offsets[song?.id ?? '']) : 0);
  const discovered = useMemo(() => found && shiftSongLyrics(found, offset), [found, offset]);
  const raw = found ?? lyrics.unshiftedLyrics;
  const mismatch = useMemo(() => !!(checked && song && raw?.synced && !isSpokenContent(song)
    && lyricOverrunsTrack(raw.lines, song.duration ?? 0)), [checked, song, raw]);
  return { ...lyrics, data: discovered ?? lyrics.data, origin: discovered ? 'amll' : lyrics.origin, mismatch };
}
