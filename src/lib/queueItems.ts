import type { Song } from '@/api/subsonic';

export type QueueItem =
  | { key: string; absIndex: number; title: string; gap: boolean }
  | { key: string; absIndex: number; song: Song };

/** Headings are separate cells, so picking up a song leaves its heading visible. */
export function queueItems(
  queue: readonly Song[], start: number, keys: readonly string[], titleFor: (index: number) => string | null,
): QueueItem[] {
  const items: QueueItem[] = [];
  for (let absIndex = start; absIndex < queue.length; absIndex++) {
    const key = keys[absIndex] ?? `${queue[absIndex].id}-${absIndex}`;
    const title = titleFor(absIndex);
    if (title) items.push({ key: `heading:${key}`, absIndex, title, gap: items.length > 0 });
    items.push({ key: `song:${key}`, absIndex, song: queue[absIndex] });
  }
  return items;
}

export function queueDrop(
  items: readonly QueueItem[], from: number, to: number, current: number, showPrevious: boolean,
): { from: number; to: number } | undefined {
  const dragged = items[from];
  if (!dragged || !('song' in dragged) || !items[to] || (!showPrevious && dragged.absIndex <= current)) return;
  // A cell's queue index counts the songs before it, including any headings
  // immediately above it. For a forward move, the dragged cell is removed first.
  const after = items[to + (to > from ? 1 : 0)]?.absIndex ?? items[items.length - 1].absIndex + 1;
  const dest = after - (to > from ? 1 : 0);
  return { from: dragged.absIndex, to: showPrevious ? dest : Math.max(current + 1, dest) };
}
