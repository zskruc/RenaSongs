import { useLayoutEffect, useRef, useState } from 'react';
import type { FlatList } from 'react-native';

const MEASURE_DELAY_MS = 32;
const OPENING_DEADLINE_MS = 260;

type Opening = {
  generation: number;
  target: number;
  retry: ReturnType<typeof setTimeout> | undefined;
};

/** Start the queue at Now playing without making the Previous rows fixed-height. */
export function useQueueOpeningPosition<T>(focused: boolean, target: number, rowCount: number) {
  const hasRows = rowCount > 0;
  const [open, setOpen] = useState(() => ({ focused, hasRows, generation: 0, index: target }));
  if (focused !== open.focused || hasRows !== open.hasRows) {
    const newList = focused && hasRows && (!open.focused || !open.hasRows);
    setOpen(newList
      ? { focused, hasRows, generation: open.generation + 1, index: target }
      : { ...open, focused, hasRows });
  }

  const { generation, index } = open;
  const list = useRef<FlatList<T>>(null);
  const pending = useRef<Opening | null>(null);
  const [placedGeneration, setPlacedGeneration] = useState(-1);
  const positioning = hasRows && index > 0 && generation !== placedGeneration;

  useLayoutEffect(() => {
    if (!focused || !positioning) return;
    const opening: Opening = { generation, target: index, retry: undefined };
    pending.current = opening;
    // Even if the native list never lays out (for example, while a window is
    // in the background), its rows must not be left permanently invisible.
    const deadline = setTimeout(() => {
      if (pending.current === opening) setPlacedGeneration(generation);
    }, OPENING_DEADLINE_MS);
    return () => {
      pending.current = null;
      clearTimeout(deadline);
      clearTimeout(opening.retry);
    };
  }, [focused, generation, index, positioning]);

  // A track can finish before the first layout. Retarget only the unfinished
  // opening; once the list is on screen, leave the user's scroll position alone.
  useLayoutEffect(() => {
    const opening = pending.current;
    if (opening) opening.target = target;
  }, [generation, positioning, target]);

  function schedulePlacement(opening: Opening) {
    if (opening.retry !== undefined) return;
    opening.retry = setTimeout(() => {
      if (pending.current !== opening) return;
      opening.retry = undefined;
      const flatList = list.current;
      if (!flatList) return;
      flatList.scrollToIndex({ index: opening.target, animated: false });
      // Keep the initial offset at zero. Native can now clamp the imperative
      // scroll for a short queue, with the ordinary virtualized window intact.
      opening.retry = setTimeout(() => {
        if (pending.current === opening) setPlacedGeneration(generation);
      }, MEASURE_DELAY_MS);
    }, MEASURE_DELAY_MS);
  }

  return {
    listKey: generation,
    ref: list,
    positioning,
    onContentSizeChange: (width: number, height: number) => {
      const opening = pending.current;
      if (opening?.generation === generation && width > 0 && height > 0) schedulePlacement(opening);
    },
  };
}
