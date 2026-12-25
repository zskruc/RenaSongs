/** A reorder is a permutation of occurrences, never an add/remove operation. */
export function samePlaylistSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
export function isPlaylistPermutation(original: readonly string[], next: readonly string[]): boolean {
  if (original.length !== next.length) return false;
  const counts = new Map<string, number>();
  for (const id of original) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const id of next) {
    const remaining = counts.get(id) ?? 0;
    if (remaining === 0) return false;
    counts.set(id, remaining - 1);
  }
  return true;
}

/** A deletion preserves the relative order and multiplicity of what remains. */
export function isPlaylistRemoval(original: readonly string[], next: readonly string[]): boolean {
  let cursor = 0;
  for (const id of original) if (cursor < next.length && next[cursor] === id) cursor++;
  return cursor === next.length;
}

type PlaylistTracklistAttempt = { desired: readonly string[]; result: readonly string[] };

/** Merges an offline edit into an authoritative server list. If its known
 * occurrences changed order or disappeared independently, keep the edit
 * pending and let the user review it against the latest server version. */
export function reconcileOfflinePlaylist(
  remote: readonly string[], desired: readonly string[], base?: readonly string[], attempt?: PlaylistTracklistAttempt,
): string[] | undefined {
  if (samePlaylistSequence(remote, desired)) return [...remote];
  if (attempt && samePlaylistSequence(remote, attempt.result)) base = attempt.desired;
  if (!base) return undefined;
  if (samePlaylistSequence(base, desired)) return [...remote];
  if (samePlaylistSequence(remote, base)) return [...desired];
  // Clearing is sent as individual removals on Subsonic. An interrupted
  // clear may safely continue when only known original entries remain.
  if (!desired.length && attempt?.result.length === 0 && isPlaylistRemoval(base, remote)) return [];
  const expected = new Map<string, number>();
  for (const id of base) expected.set(id, (expected.get(id) ?? 0) + 1);
  const slots = new Set<number>();
  let known = 0;
  for (let index = 0; index < remote.length; index++) {
    const id = remote[index], remaining = expected.get(id) ?? 0;
    if (!remaining) continue;
    if (id !== base[known++]) return undefined;
    expected.set(id, remaining - 1);
    slots.add(index);
  }
  if (known !== base.length) return undefined;
  const result: string[] = [];
  let next = 0;
  for (let index = 0; index < remote.length; index++) {
    if (!slots.has(index)) result.push(remote[index]);
    else if (next < desired.length) result.push(desired[next++]);
  }
  return [...result, ...desired.slice(next)];
}
