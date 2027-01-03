import { useInfiniteQuery } from '@tanstack/react-query';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { homeArtistRankPage } from '@/lib/listeningDb';
import { profileScopeId, useAuthStore } from '@/store/auth';

const PAGE_SIZE = 50;

export function useHomeArtistRanks(enabled = true) {
  useAuthStore((state) => state.auth);
  useAuthStore((state) => state.offlineSource);
  const profile = profileScopeId();
  return useInfiniteQuery({
    queryKey: ['home-artist-ranks', profile],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const owns = captureLyricOwner(profile);
      return homeArtistRankPage(profile, pageParam, PAGE_SIZE, () => !signal.aborted && owns());
    },
    getNextPageParam: (last, _all, offset) => last.length === PAGE_SIZE ? offset + PAGE_SIZE : undefined,
    enabled,
    staleTime: 60_000,
  });
}
