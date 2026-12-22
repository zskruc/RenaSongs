import { useNavigation } from 'expo-router';
import { useEffect, type RefObject } from 'react';

import { onTabReselect, type TabSegment } from '@/lib/tabOrigin';

interface Scrollable {
  scrollTo?: (options: { y: number; animated: boolean }) => void;
  scrollToOffset?: (options: { offset: number; animated: boolean }) => void;
}

/** Reselecting the visible tab resets its own list without moving other tabs. */
export function useScrollTopOnReselect(
  segment: TabSegment | undefined,
  ref: RefObject<Scrollable | null>,
): void {
  const navigation = useNavigation();
  useEffect(() => {
    if (!segment) return;
    return onTabReselect(segment, () => {
      const list = ref.current;
      if (!list || !navigation.isFocused()) return;
      if (list.scrollToOffset) list.scrollToOffset({ offset: 0, animated: true });
      else list.scrollTo?.({ y: 0, animated: true });
    });
  }, [navigation, segment, ref]);
}
