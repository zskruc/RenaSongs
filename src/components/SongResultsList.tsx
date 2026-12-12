import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useCallback, useMemo, useRef, type ComponentProps } from 'react';
import { ScrollView } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import type { Song } from '@/api/subsonic';

type SongRow = { song: Song; index: number; key: string };

// FlashList can seek to an unmeasured row, and the gesture-handler scroll host
// lets horizontal row swipes coexist with the vertical list.
export const AnimatedSongResultsList = Animated.createAnimatedComponent(FlashList<SongRow>);
export const renderSongResultsScroll = (props: ComponentProps<typeof ScrollView>) => <ScrollView {...props} />;
export const NO_SONG_LIST_ANCHOR = { disabled: true };

export function useSongResultsList(songs: Song[]) {
  const list = useRef<FlashListRef<SongRow>>(null);
  const bindList = useCallback((instance: FlashListRef<SongRow> | null) => { list.current = instance; }, []);
  // Distinguish occurrences even when the same object appears twice. The
  // recycler memoizes cell contents by item and can otherwise reuse the index.
  const rows = useMemo(() => songs.map((song, index) => ({ song, index, key: `${song.id}-${index}` })), [songs]);
  return { list, bindList, rows };
}
