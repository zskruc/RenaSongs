import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { FlatList, LayoutChangeEvent, View } from 'react-native';

const MEASURE_DELAY_MS = 32;
const OPENING_DEADLINE_MS = 260;
const TAIL_MEASURE_RADIUS = 5;

type Cell = { offset: number; length?: number };
type Measurements = { generation: number; viewport: number; content: number; rows: Map<number, View> };
type Opening = {
  generation: number;
  target: number;
  cells?: readonly Cell[];
  issued: boolean;
  retry?: ReturnType<typeof setTimeout>;
};

/** The nearest whole row at or before the native maximum scroll offset. */
export function wholeQueueRow(cells: readonly Cell[], target: number, viewport: number, content: number): number {
  let low = 0, high = Math.max(0, Math.min(target, cells.length - 1));
  const maxOffset = Math.max(0, content - viewport);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (cells[mid].offset <= maxOffset) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Position the virtualized queue once per opening, then leave scroll to the user. */
export function useQueueOpeningPosition<T>(focused: boolean, target: number, rowCount: number,
  cells: readonly Cell[] | undefined, centerCurrent = false) {
  const hasRows = rowCount > 0;
  const [open, setOpen] = useState(() => ({ focused, hasRows, centerCurrent, generation: 0, index: target }));
  if (focused !== open.focused || hasRows !== open.hasRows || centerCurrent !== open.centerCurrent) {
    const newList = focused && hasRows && (!open.focused || !open.hasRows || centerCurrent !== open.centerCurrent);
    setOpen(newList
      ? { focused, hasRows, centerCurrent, generation: open.generation + 1, index: target }
      : { ...open, focused, hasRows, centerCurrent });
  }

  const { generation, index } = open;
  const list = useRef<FlatList<T>>(null);
  const innerViewRef = useRef<View>(null!);
  const pending = useRef<Opening | null>(null);
  const native = useRef<Measurements>({ generation, viewport: 0, content: 0, rows: new Map() });
  const [placedGeneration, setPlacedGeneration] = useState(-1);
  const positioning = hasRows && index > 0 && generation !== placedGeneration;

  const measurements = useCallback(() => {
    if (native.current.generation < generation) native.current = { generation, viewport: 0, content: 0, rows: new Map() };
    return native.current.generation === generation ? native.current : null;
  }, [generation]);

  const finish = useCallback((opening: Opening) => {
    if (pending.current !== opening) return;
    pending.current = null;
    clearTimeout(opening.retry);
    setPlacedGeneration(opening.generation);
  }, []);

  const confirmTail = useCallback((opening: Opening, measured: Measurements, offset: number) => {
    const flatList = list.current, offsets = opening.cells;
    if (pending.current !== opening || !flatList || !offsets?.length) return;
    const row = wholeQueueRow(offsets, opening.target, measured.viewport, measured.content);
    // Nominal offsets can miss wrapped headings. Measure just the mounted
    // neighbours of the end anchor against the scroll content itself.
    const content = innerViewRef.current;
    const neighbours = [...measured.rows].filter(([i]) => i <= opening.target && Math.abs(row - i) <= TAIL_MEASURE_RADIUS);
    const settle = (next: number) => {
      if (pending.current !== opening) return;
      if (Math.abs(next - offset) < 0.25) finish(opening);
      else {
        flatList.scrollToOffset({ offset: next, animated: false });
        opening.retry = setTimeout(() => finish(opening), MEASURE_DELAY_MS);
      }
    };
    if (!content || !neighbours.length) { settle(offsets[row].offset); return; }

    const reported: number[] = [];
    let remaining = neighbours.length;
    const report = (index: number, view: View, y?: number) => {
      if (pending.current !== opening) return;
      if (y !== undefined && Number.isFinite(y) && measured.rows.get(index) === view) reported.push(y);
      if (--remaining > 0) return;
      const limit = Math.max(0, measured.content - measured.viewport);
      const best = reported.reduce((top, y) => y <= limit ? Math.max(top, y) : top, -1);
      settle(best >= 0 ? best : offsets[wholeQueueRow(offsets, opening.target, measured.viewport, measured.content)].offset);
    };
    for (const [i, view] of neighbours) view.measureLayout(content, (_x, y) => report(i, view, y), () => report(i, view));
  }, [finish]);

  const schedulePlacement = useCallback((opening: Opening, measured: Measurements) => {
    if (opening.retry !== undefined || opening.issued || measured.viewport <= 0 || measured.content <= 0) return;
    opening.retry = setTimeout(() => {
      if (pending.current !== opening) return;
      opening.retry = undefined;
      const flatList = list.current, offsets = opening.cells;
      if (!flatList || !offsets?.length) return;
      opening.issued = true;
      // The uninterrupted queue has no wrapping headings. Position directly
      // from its prefix offsets and never move again when the cursor advances.
      const current = offsets[opening.target];
      if (centerCurrent && current) {
        const length = current.length ?? (offsets[opening.target + 1]?.offset ?? measured.content) - current.offset;
        const desired = current.offset - Math.max(0, measured.viewport - length) / 2;
        const offset = Math.max(0, Math.min(desired, measured.content - measured.viewport));
        flatList.scrollToOffset({ offset, animated: false });
        opening.retry = setTimeout(() => finish(opening), MEASURE_DELAY_MS);
        return;
      }
      const row = wholeQueueRow(offsets, opening.target, measured.viewport, measured.content);
      const offset = offsets[row].offset;
      flatList.scrollToOffset({ offset, animated: false });
      opening.retry = setTimeout(() => {
        const next = offsets[row + 1];
        if (opening.cells === offsets && row === opening.target && next && next.offset + measured.viewport < measured.content) {
          finish(opening);
        } else confirmTail(opening, measured, offset);
      }, MEASURE_DELAY_MS);
    }, MEASURE_DELAY_MS);
  }, [centerCurrent, confirmTail, finish]);

  useLayoutEffect(() => {
    if (!focused || !positioning) return;
    const opening: Opening = { generation, target: index, issued: false };
    pending.current = opening;
    // A covered window may never report its native layout.
    const deadline = setTimeout(() => finish(opening), OPENING_DEADLINE_MS);
    return () => {
      pending.current = null;
      clearTimeout(deadline);
      clearTimeout(opening.retry);
    };
  }, [finish, focused, generation, index, positioning]);

  // A track can finish before the first layout. Capture the live row geometry
  // until the opener acts. Reports after reveal never reposition the list.
  useLayoutEffect(() => {
    const opening = pending.current, measured = measurements();
    if (opening && measured) {
      opening.target = Math.max(0, Math.min(target, rowCount - 1));
      opening.cells = cells;
      schedulePlacement(opening, measured);
    }
  }, [cells, focused, measurements, positioning, rowCount, schedulePlacement, target]);

  return {
    listKey: generation,
    ref: list,
    innerViewRef,
    positioning,
    registerRow: (index: number, view: View | null) => {
      const measured = measurements();
      if (!measured || !positioning) return;
      if (view) measured.rows.set(index, view);
      else measured.rows.delete(index);
    },
    onLayout: (event: LayoutChangeEvent) => {
      const measured = measurements(), opening = pending.current;
      if (measured) {
        measured.viewport = event.nativeEvent.layout.height;
        if (opening?.generation === generation) schedulePlacement(opening, measured);
      }
    },
    onContentSizeChange: (width: number, height: number) => {
      const measured = measurements(), opening = pending.current;
      if (measured && width > 0) {
        measured.content = height;
        if (opening?.generation === generation) schedulePlacement(opening, measured);
      }
    },
  };
}
