import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import type { Song } from '@/api/subsonic';
import { currentTrackIndex } from '@/lib/currentTrackLocation';
import { usePlayerStore } from '@/store/player';

export function useCurrentTrackIndex(songs: readonly Song[], sourceHref: string | undefined, enabled = true): number {
  const [current, sourceQueue, queueIndex] = usePlayerStore(useShallow((state) => {
    if (!enabled) return [undefined, undefined, -1] as const;
    const ownSource = !!sourceHref && state.sourceHref === sourceHref && !state.queueDealt;
    return [state.queue[state.index], ownSource ? state.queue : undefined, ownSource ? state.index : -1] as const;
  }));
  return useMemo(() => currentTrackIndex(songs, current, sourceQueue, queueIndex),
    [songs, current, sourceQueue, queueIndex]);
}
