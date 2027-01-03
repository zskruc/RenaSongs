import type { Song } from '@/api/subsonic';

export interface SonicMatch { song: Song; similarity?: number }

/** Navidrome returns sonicMatch (singular). The order carries meaning on a path.
 * Never take a device path, radio URL or playability override from this endpoint. */
export function sonicMatches(data: unknown, limit: number): SonicMatch[] {
  const found: SonicMatch[] = [];
  if (!Array.isArray(data)) return found;
  const seen = new Set<string>();
  for (const match of data) {
    if (found.length >= limit) break;
    const value = match?.entry;
    if (typeof value?.id !== 'string' || !value.id.trim() || seen.has(value.id) ||
        typeof value.title !== 'string' || !value.title.trim() || value.isDir || value.isVideo ||
        value.url != null || value.localUri != null || value.unavailable) continue;
    seen.add(value.id);
    const score = match.similarity;
    found.push({ song: value, similarity: Number.isFinite(score) && score >= 0 && score <= 1 ? score : undefined });
  }
  return found;
}

/** Endpoints may be included in the matches. Add each exactly once, but only
 * after the server actually returned a path in the user's enabled libraries. */
export function sonicSequence(matches: SonicMatch[], startId: string, from?: Song, to?: Song): SonicMatch[] {
  const middle = matches.filter(m => m.song.id !== startId && m.song.id !== to?.id);
  if (!to) return middle;
  if (!from || from.id !== startId || to.id === startId || !middle.length) return [];
  return [{ song: from }, ...middle, { song: to }];
}
