import type { Song } from '@/api/subsonic';

/** The tree is an access grant, not the identity of the Android document. */
export function localDocumentKey(id: string): string {
  const parts = /^local:content:\/\/([^/]+)\/tree\/[^/]+\/document\/([^/?#]+)$/.exec(id);
  if (!parts) return id;
  try { return JSON.stringify([parts[1], decodeURIComponent(parts[2])]); }
  catch { return id; }
}

/** Keep the old public song ID while that grant remains available. A separate
 * index lets older playlists resolve an alternative ID through a live grant. */
export function distinctLocalFiles<T extends { id: string }>(items: readonly T[], prior?: ReadonlyMap<string, unknown>): T[] {
  const unique = new Map<string, T>();
  for (const item of items) {
    const key = localDocumentKey(item.id);
    const kept = unique.get(key);
    if (!kept || (prior?.has(item.id) && !prior.has(kept.id))) unique.set(key, item);
  }
  return [...unique.values()];
}

/** A stable sparse rank lets a first-page insertion keep the rows behind it
 * untouched. Keep the longest increasing subsequence, interpolate the rest.
 * If repeated inserts exhaust floating point gaps, compact in one transaction. */
export function scanRanks(items: readonly { id: string }[], before: ReadonlyMap<string, number>): number[] {
  const ranks = new Array<number>(items.length);
  const tails: number[] = [];
  const prev = new Int32Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const value = before.get(items[i].id);
    if (value === undefined) continue;
    ranks[i] = value;
    let low = 0, high = tails.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (ranks[tails[mid]] < value) low = mid + 1;
      else high = mid;
    }
    prev[i] = low ? tails[low - 1] : -1;
    tails[low] = i;
  }
  let right = items.length, left = tails[tails.length - 1] ?? -1;
  for (;;) {
    const end = right === items.length ? (left < 0 ? 0 : ranks[left]) + 1024 * (right - left) : ranks[right];
    const start = left === -1 ? end - 1024 * (right - left) : ranks[left];
    const step = (end - start) / (right - left);
    for (let i = left + 1; i < right; i++) {
      ranks[i] = start + step * (i - left);
      if (ranks[i] >= end || (i > 0 && ranks[i - 1] >= ranks[i])) return items.map((_, n) => 1024 * (n + 1));
    }
    if (left === -1) return ranks;
    right = left;
    left = prev[left];
  }
}

/** Never put image bytes in the resumable tag journal. A resumed album can
 * pick up its picture in the normal one-cover-per-album pass. */
export function checkpointSong(song: Song): Song {
  if (!song.coverBase64) return song;
  const copy = { ...song, hasCover: true };
  delete copy.coverBase64;
  delete copy.coverMime;
  return copy;
}

export type ScanSong = Song & { localFileBytes?: number };
export type FileStamp = Pick<ScanSong, 'addedAt' | 'localFileBytes' | 'localUri'>;

/** These are hints about an existing file, not an acoustic fingerprint.
 * Require both file properties and exact recording tags. Reject copies on
 * either side, replaced IDs, and incomplete metadata, even if names match. */
export function localRecordingStamp(s: ScanSong): string | undefined {
  if (!s.title?.trim() || !s.artist?.trim() || !s.album?.trim() || !(s.track && s.track > 0)
    || !(s.addedAt && s.addedAt > 0) || !(s.localFileBytes && s.localFileBytes > 0) || !s.localUri) return;
  return JSON.stringify([s.localUri.split('/').slice(0, 3).join('/'), s.title, s.artist, s.album, s.albumId,
    s.discNumber, s.track, s.duration, s.musicBrainzId, s.isrc, s.addedAt, s.localFileBytes]);
}

export function planLocalRenames(previous: ReadonlyMap<string, Song>, songs: readonly Song[]) {
  const ids = new Set(songs.map(s => s.id));
  const removed = new Map<string, string | null>();
  for (const [id, song] of previous) {
    if (ids.has(id)) continue;
    const key = localRecordingStamp(song);
    if (key) removed.set(key, removed.has(key) ? null : id);
  }
  if (!removed.size) return [];
  const added = new Map<string, string | null>();
  for (const song of songs) {
    const key = localRecordingStamp(song);
    if (key && removed.has(key)) added.set(key, previous.has(song.id) || added.has(key) ? null : song.id);
  }
  for (const [id, song] of previous) {
    if (!ids.has(id)) continue;
    const key = localRecordingStamp(song);
    if (key) added.delete(key);
  }
  return [...added].flatMap(([stamp, target]) => {
    const from = removed.get(stamp);
    return from && target ? [{ from, target, stamp }] : [];
  });
}
