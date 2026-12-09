import { useEffect, useMemo, useState } from 'react';
import { markUnplayableOffline } from '@/api/data';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { recentHomeSongs } from '@/lib/recentHomeSongs';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useDownloads } from '@/store/downloads';
import { playHistoryMatchesProfile, usePlayHistory } from '@/store/playHistory';
import { useSongCache } from '@/store/songCache';

/** Synchronous local rows: recording another play never creates an uncached
 * query or hides the shelf while that query starts. Profile changes are fenced
 * before React's hydration effect, including an A → B → A round trip. */
export function useRecentHomeSongs(limit?: number) {
  const auth = useAuthStore((state) => state.auth), source = useAuthStore((state) => state.offlineSource);
  const offline = useAuthStore((state) => state.offline), automatic = useAuthStore((state) => state.autoOffline);
  const entries = usePlayHistory((state) => state.entries), hydrated = usePlayHistory((state) => state.hydrated);
  const files = useDownloads((state) => state.files), cached = useSongCache((state) => state.entries);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => useAuthStore.subscribe((next, before) => {
    if (next.auth !== before.auth || next.offlineSource !== before.offlineSource
      || next.offline !== before.offline || next.autoOffline !== before.autoOffline) setEpoch((value) => value + 1);
  }), []);
  const profile = profileScopeId();
  const owns = useMemo(() => captureLyricOwner(profile),
    // The owner includes batched account/network transitions as well as the final values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profile, auth, source, offline, automatic, epoch]);
  useEffect(() => {
    if (!playHistoryMatchesProfile() || !hydrated) void usePlayHistory.getState().hydrate().catch(() => {});
  }, [profile, auth, source, hydrated, epoch]);
  const matching = playHistoryMatchesProfile();
  const songs = useMemo(() => matching ? markUnplayableOffline(recentHomeSongs(entries, limit)) : [],
    // Availability changes are local too; no server/library query is needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [matching, entries, limit, offline, files, cached]);
  return { songs, owns };
}
