/**
 * Metadata matches for review, never audio fingerprints. Independent Android
 * implementation. Behaviour reference: Welape's Primuse, DuplicateDetector
 * and DuplicateSongsView, https://github.com/chenqi92/primuse/tree/74ad58d9
 */
import type { Song } from '@/api/subsonic';
import { isLossless } from './audioQuality';
import { songContentKind } from './contentKind';
import { songAddedAt } from './smartRules';

export type DuplicateStrategy = 'quality' | 'bitrate' | 'size' | 'newest';
export interface DuplicateSongGroup { id: string; title: string; artist: string; songs: Song[] }

const missing = /^(?:<unknown>|unknown(?: artist| title| song)?|artista desconocido|未知(?:艺术家|歌手|艺人|歌曲)?|无标题)$/i;
function label(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return missing.test(text) ? '' : text;
}
function artistFor(song: Song): string {
  return label(song.artist) || song.artists?.map(a => label(a.name)).filter(Boolean).join(' / ')
    || label(song.albumArtist) || song.albumArtists?.map(a => label(a.name)).filter(Boolean).join(' / ') || '';
}
function fold(value: string): string {
  // Preserve punctuation, version suffixes and internal spaces. Removing all
  // Unicode marks would also conflate distinct kana, e.g. が and か.
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC').replace(/ß/g, 'ss').replace(/ς/g, 'σ');
}

function positive(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** The device scanner may only have an encoded Storage Access Framework URI. */
export function duplicateSongSuffix(song: Song): string | undefined {
  const original = song.suffix?.trim().toLowerCase() || undefined;
  let file = song.localUri?.split(/[?#]/, 1)[0];
  if (!file) return original;
  try { file = decodeURIComponent(file); } catch { /* A literal '%' can occur in a path. */ }
  const suffix = /\.([a-z0-9]{2,5})$/i.exec(file)?.[1].toLowerCase();
  return (positive(song.dlBitRate) || positive(song.dlBytes)) && suffix ? suffix : original || suffix;
}

/** A downloaded copy may differ from the original Subsonic file. */
export function duplicateSongBytes(song: Song): number {
  return positive(song.dlBytes) || (positive(song.dlBitRate) ? 0 : positive((song as Song & { size?: number }).size));
}

function quality(song: Song) {
  const downloadedRate = positive(song.dlBitRate);
  const suffix = duplicateSongSuffix(song);
  const converted = downloadedRate > 0 || !!(song.suffix && suffix && song.suffix.toLowerCase() !== suffix);
  const depth = converted ? 0 : positive(song.bitDepth);
  const rate = converted ? 0 : positive(song.samplingRate);
  const bitrate = converted ? downloadedRate : positive(song.bitRate);
  const bytes = duplicateSongBytes(song);
  const lossless = !downloadedRate && isLossless({ suffix, bitDepth: depth, bitRate: bitrate });
  const score = (lossless ? 10000 : 0) + depth * 500 + Math.floor(rate / 1000) + bitrate + Math.floor(bytes / 1048576);
  return { song, score, bitrate, rate, depth, bytes };
}

export function duplicateQualityScore(song: Song): number { return quality(song).score; }

type Candidate = ReturnType<typeof quality>;
function byQuality(a: Candidate, b: Candidate): number {
  return b.score - a.score || (a.song.id < b.song.id ? -1 : a.song.id > b.song.id ? 1 : 0);
}

/** Stable ties across rescans regardless of the server's page order. */
export function rankDuplicateSongs(songs: readonly Song[], strategy: DuplicateStrategy): Song[] {
  const rows = songs.map(quality);
  rows.sort((a, b) => {
    if (strategy === 'bitrate') {
      return b.bitrate - a.bitrate || b.rate - a.rate || b.depth - a.depth || b.bytes - a.bytes || byQuality(a, b);
    }
    if (strategy === 'size') return b.bytes - a.bytes || byQuality(a, b);
    if (strategy === 'newest') return songAddedAt(b.song) - songAddedAt(a.song) || byQuality(a, b);
    return byQuality(a, b);
  });
  return rows.map(row => row.song);
}

const batch = 384;
function check(current: () => boolean) {
  if (!current()) throw new Error('Analysis cancelled');
}
async function pause(current: () => boolean) {
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  check(current);
}

/** Keep sorting interruptible even for a single huge group or tens of
 * thousands of matches. No timer per group in the normal two-copy case. */
async function sorted<T>(items: T[], compare: (a: T, b: T) => number, current: () => boolean): Promise<T[]> {
  if (items.length <= batch) return items.sort(compare);
  const left = await sorted(items.slice(0, items.length >>> 1), compare, current);
  await pause(current);
  const right = await sorted(items.slice(items.length >>> 1), compare, current);
  let i = 0, j = 0;
  for (let k = 0; k < items.length; k++) {
    if (k && k % 4096 === 0) await pause(current);
    items[k] = i < left.length && (j >= right.length || compare(left[i], right[j]) <= 0) ? left[i++] : right[j++];
  }
  return items;
}

export async function findDuplicateSongs(
  songs: readonly Song[], current: () => boolean = () => true,
): Promise<DuplicateSongGroup[]> {
  check(current);
  const seen = new Set<string>();
  const buckets = new Map<string, Song | Song[]>();
  for (let i = 0; i < songs.length; i++) {
    if (i && i % batch === 0) await pause(current);
    const song = songs[i];
    if (!song.id?.trim() || seen.has(song.id) || song.url || song.vod || song.podcastChannelId
      || song.id.startsWith('podcast:') || songContentKind(song) !== 'music') continue;
    const duration = song.duration;
    if (!duration || !Number.isFinite(duration) || duration <= 0) continue;
    const title = fold(label(song.title)), artist = fold(artistFor(song));
    if (!title || !artist) continue;
    seen.add(song.id);
    // Two-second buckets, not a sliding tolerance. A boundary never links
    // 60, 61 and 62 seconds transitively. JSON also escapes delimiters.
    const id = JSON.stringify([title, artist, Math.floor(duration / 2)]);
    const bucket = buckets.get(id);
    if (!bucket) buckets.set(id, song);
    else if (Array.isArray(bucket)) bucket.push(song);
    else buckets.set(id, [bucket, song]);
  }

  const result: DuplicateSongGroup[] = [];
  let work = 0;
  for (const [id, members] of buckets) {
    if (++work % batch === 0) await pause(current);
    if (!Array.isArray(members)) continue;
    const rows: Candidate[] = [];
    for (const song of members) {
      if (++work % batch === 0) await pause(current);
      rows.push(quality(song));
    }
    if (rows.length <= batch) rows.sort(byQuality);
    else await sorted(rows, byQuality, current);
    const best = rows[0].song;
    result.push({ id, title: best.title.trim(), artist: artistFor(best), songs: rows.map(row => row.song) });
  }
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  await sorted(result, (a, b) => collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist)
    || a.songs[0].duration! - b.songs[0].duration! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0), current);
  check(current);
  return result;
}
