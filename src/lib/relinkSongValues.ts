/** Re-key a bounded per-recording preference only for a proven one-to-one
 * move. Do not retain duplicate counts or evict an unrelated entry at the cap.
 * A pre-existing destination (including a smaller count) is authoritative. */
export function relinkSongValues(values: Readonly<Record<string, number>>, moves: ReadonlyMap<string, string>) {
  const destinations = new Set<string>();
  for (const to of moves.values()) {
    if (destinations.has(to) || moves.has(to)) throw new Error('Ambiguous personal song move');
    destinations.add(to);
  }
  let result: Record<string, number> | undefined;
  for (const [from, to] of moves) {
    if (!to || to.length > 1024 || ['__proto__', 'prototype', 'constructor'].includes(to)
      || !Object.hasOwn(values, from) || Object.hasOwn(values, to)) continue;
    result ??= { ...values };
    result[to] = values[from];
    delete result[from];
  }
  return result;
}
