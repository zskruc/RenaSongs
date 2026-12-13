import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hashKey } from '@/lib/localLibrary';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { PlaylistEditQueue } from '@/lib/playlistMembership';
import {
  changePlaylistOrganization,
  EMPTY_PLAYLIST_ORGANIZATION,
  hiddenPlaylistIds,
  parsePlaylistOrganization,
  type PlaylistOrganizationChange,
} from '@/lib/playlistOrganization';
import { queryClient } from '@/lib/query';
import { deleteItem, getItem, setItemStrict } from '@/lib/storage';
import { profileScopeId, useAuthStore } from '@/store/auth';

const changes = new PlaylistEditQueue();
const storageKey = (profile: string) => `resonus.playlistOrganization.v1.${hashKey(profile)}`;
function options(profile: string) {
  return {
    queryKey: ['playlistOrganization', profile],
    queryFn: async () => parsePlaylistOrganization(await getItem(storageKey(profile))),
    staleTime: Infinity,
  };
}

export async function organizePlaylist(profile: string, change: PlaylistOrganizationChange): Promise<void> {
  const current = captureLyricOwner(profile);
  if (profile === 'default' || !current()) return;
  await changes.run(profile, async () => {
    const data = await queryClient.fetchQuery(options(profile));
    if (!current()) return;
    const updated = changePlaylistOrganization(data, change);
    if (updated === data) return;
    await setItemStrict(storageKey(profile), JSON.stringify({ version: 1, ...updated }));
    if (current()) queryClient.setQueryData(options(profile).queryKey, updated);
  });
}

export function clearPlaylistOrganizationProfile(profile: string) {
  return changes.run(profile, async () => {
    await deleteItem(storageKey(profile));
    queryClient.removeQueries({ queryKey: options(profile).queryKey });
  });
}

export function usePlaylistOrganization() {
  useAuthStore((state) => state.auth);
  useAuthStore((state) => state.offline);
  const profile = profileScopeId();
  const query = useQuery({ ...options(profile), enabled: profile !== 'default' });
  const data = query.data ?? EMPTY_PLAYLIST_ORGANIZATION;
  const hidden = useMemo(() => hiddenPlaylistIds(data), [data]);
  return { profile, data, hidden, loading: query.isLoading, error: query.isError, refetch: query.refetch };
}
