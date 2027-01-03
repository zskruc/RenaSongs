/**
 * What the server says is playing (`getNowPlaying`), asked again while the
 * screen is in front. One query for everything on Home that shows it, so the
 * card and the row of other users don't each ask on their own.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useForegroundEffect } from './useForegroundEffect';
import { useLibraries, enabledFolderIds } from '@/store/libraries';
import { filterSuggestedSongs } from '@/api/data';

import { getNowPlaying } from '@/api/backend';
import { CLIENT_NAME } from '@/api/subsonic';
import { ownReports } from '@/lib/ownReports';
import { profileScopeId, useAuthStore } from '@/store/auth';

/** How often Home asks while it is on screen. */
const POLL_MS = 20_000;

export function useNowPlaying(poll = true) {
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const [focused, setFocused] = useState(false);
  useForegroundEffect(useCallback(() => {
    setFocused(true);
    return () => setFocused(false);
  }, []));
  const profile = useAuthStore(profileScopeId);
  const folders = useLibraries(() => enabledFolderIds(auth)?.join(','));
  const query = useQuery({
    queryKey: ['nowPlaying', profile, folders],
    queryFn: async () => {
      const [entries, own] = await Promise.all([getNowPlaying(auth!), ownReports()]);
      // This phone's entry about a song it is no longer on (see `ownReports`).
      // Only under this user's name: somebody else's Resonus can be on it too.
      const eligible = folders ? new Set((await filterSuggestedSongs(auth!, entries.map(e => e.song))).map(s => s.id)) : null;
      if (useAuthStore.getState().auth !== auth || profileScopeId() !== profile) return [];
      return entries.filter(e => !eligible || eligible.has(e.song.id)).filter(
        (e) => e.username.toLowerCase() !== auth!.username.toLowerCase() || e.playerName !== CLIENT_NAME || !own.has(e.song.id),
      );
    },
    enabled: focused && !!auth && !offline && auth.serverType !== 'jellyfin',
    staleTime: POLL_MS,
    // What shows this can do without it, so none of the retries a list gets.
    retry: false,
    refetchInterval: focused && poll ? POLL_MS : false,
  });
  return { data: query.isError ? undefined : query.data, dataUpdatedAt: query.dataUpdatedAt, isError: query.isError, focused };
}
