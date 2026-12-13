import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { cachedPlaylistTracklists, warmPlaylistTracklists, type Playlist, type Song } from '@/api/data';
import { matchPlaylistSearch } from '@/lib/playlistOrganization';

const EMPTY_PLAYLISTS: Playlist[] = [];
const EMPTY_SONGS: Song[] = [];

export function usePlaylistSongSearch({ playlists = EMPTY_PLAYLISTS, songs = EMPTY_SONGS, query, enabled,
  profile, offline, listVersion, hidden }: {
  playlists?: Playlist[];
  songs?: Song[];
  query: string;
  enabled: boolean;
  profile: string;
  offline: boolean;
  listVersion: number;
  hidden: ReadonlySet<string>;
}) {
  const client = useQueryClient();
  const visible = useMemo(() => playlists.filter((item) => !hidden.has(item.id)), [hidden, playlists]);
  const cached = useQuery({
    queryKey: ['playlistSongSearch', profile, offline, listVersion],
    queryFn: () => cachedPlaylistTracklists(playlists),
    enabled: enabled && visible.length > 0,
    gcTime: 60_000,
    staleTime: 8_000,
  });
  const remaining = useMemo(() => visible.filter((item) => !cached.data?.has(item.id)), [visible, cached.data]);
  const networkKey = ['playlistSongSearchOnline', profile, offline, listVersion];
  const checked = useQuery({
    queryKey: networkKey,
    queryFn: async ({ signal }) => {
      const tracks = new Map(client.getQueryData<ReadonlyMap<string, string[]>>(networkKey));
      await warmPlaylistTracklists(remaining.filter((item) => !tracks.has(item.id)), profile, signal, (batch) => {
        for (const [id, ids] of batch) tracks.set(id, ids);
        client.setQueryData(networkKey, new Map(tracks));
      });
      return tracks;
    },
    enabled: !offline && enabled && songs.length > 0 && remaining.length > 0 && !cached.isPending,
    retry: false,
    staleTime: Infinity,
    gcTime: 60_000,
  });
  const matches = useMemo(() => enabled ? matchPlaylistSearch(visible, query, songs, cached.data, checked.data) : [],
    [enabled, cached.data, checked.data, query, songs, visible]);
  return {
    matches,
    checking: enabled && songs.length > 0 && (cached.isFetching || checked.isFetching),
    checkRemaining: !offline && enabled && songs.length > 0 && !!checked.data
      && remaining.some((item) => !checked.data?.has(item.id))
      ? checked.refetch : undefined,
  };
}
