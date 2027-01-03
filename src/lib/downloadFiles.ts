/** Purely local placement, validation and reconciliation for server downloads.
 * Every path is relative to the owning catalog. A catalog is never authority
 * to delete an arbitrary URI or a file in another profile. */
import type * as FS from 'expo-file-system/legacy';
import type { Song } from '@/api/subsonic';

type Storage = Pick<typeof FS, 'getInfoAsync' | 'readAsStringAsync' | 'readDirectoryAsync' | 'deleteAsync' | 'moveAsync'>;
const TEMP = /^[a-z0-9]{1,16}\.queue-\d{1,32}\.[a-z0-9]{1,10}(?:\.resume)?$/i;
const FINAL = /^[a-z0-9]{1,16}(?:-\d{1,32})?\.[a-z0-9]{1,10}$/i;
const AGE = 72 * 60 * 60;

export function audioExtension(value: string) {
  return /^[a-z0-9]{1,10}$/i.test(value) && !/^(?:lrc|resume|ttml)$/i.test(value) ? value : 'audio';
}
export function audioPart(dir: string, key: string, suffix: string, ext: string) {
  const name = key + '.queue-' + suffix + '.' + audioExtension(ext);
  if (!TEMP.test(name)) throw new Error('Invalid download path');
  return dir + 'files/' + name;
}
export function finalAudioPath(part: string) {
  return part.replace(/\.queue-(\d+)\.([a-z0-9]+)$/i, '-$1.$2');
}
export function musicFileOwned(dir: string, uri: string) {
  return uri.startsWith(dir + 'files/') && FINAL.test(uri.slice(dir.length + 6));
}
export function coverFileOwned(dir: string, uri: string) {
  return uri.startsWith(dir + 'covers/') && /^[a-z0-9_-]+\.(?:jpg|jpeg|webp|png)$/i.test(uri.slice(dir.length + 7));
}
export function lyricsOf(file: string) {
  return file.replace(/\.[a-z0-9]+$/i, '.lrc');
}

export interface Checkpoint { part: string; tag: string; total: number; offset: number }

/** Android writes the sidecar only for a successful, uncompressed response
 * with a strong ETag. Transfer signatures, credentials and URLs never persist. */
export async function inspectCheckpoint(fs: Storage, dir: string, key: string, ext: string, name: string): Promise<Checkpoint | undefined> {
  if (!TEMP.test(name) || !name.startsWith(key + '.queue-') || !name.endsWith('.' + audioExtension(ext))) return;
  const part = dir + 'files/' + name;
  try {
    const [info, marker] = await Promise.all([fs.getInfoAsync(part), fs.getInfoAsync(part + '.resume')]);
    if (!info.exists || info.isDirectory || !marker.exists || marker.isDirectory || marker.size > 512) return;
    const match = /^(\d{1,16})\n("[!#-~]{1,256}")$/.exec(await fs.readAsStringAsync(part + '.resume'));
    if (!match) return;
    const total = Number(match[1]), offset = info.size;
    if (Number.isSafeInteger(total) && Number.isSafeInteger(offset) && offset > 0 && offset < total)
      return { part, offset, total, tag: match[2] };
  } catch { /* Missing, malformed or unreadable checkpoints always restart. */ }
}

export function acceptsRange(offset: number, range: string, tag: string, checkpoint?: Checkpoint): number {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(range);
  if (!match || Number(match[1]) !== offset || offset < 1) return 0;
  const total = Number(match[3]);
  if (!Number.isSafeInteger(total) || total <= offset || Number(match[2]) !== total - 1) return 0;
  if (checkpoint && (checkpoint.total !== total || checkpoint.tag !== tag)) return 0;
  return total;
}

export interface PublishIntent { id: string; name: string; data: string }

/** Only a verified move with a durable intent is recoverable. A matching
 * filename without the intent does not establish ownership. */
export async function recoverAudio(fs: Storage, dir: string, intent: PublishIntent): Promise<Song | undefined> {
  if (!TEMP.test(intent.name) || intent.name.endsWith('.resume')) return;
  const part = dir + 'files/' + intent.name, final = finalAudioPath(part);
  let song: Song;
  try { song = JSON.parse(intent.data); } catch { return; }
  if (!song || song.id !== intent.id || song.localUri !== final || !musicFileOwned(dir, final)
    || !Number.isSafeInteger(song.dlBytes) || !(song.dlBytes! > 0)) return;
  const audio = await fs.getInfoAsync(final);
  if (audio.exists) {
    if (audio.isDirectory || audio.size !== song.dlBytes) return;
  } else {
    const partial = await fs.getInfoAsync(part);
    if (!partial.exists || partial.isDirectory || partial.size !== song.dlBytes) return;
    await fs.moveAsync({ from: part, to: final });
  }
  const lyric = await fs.getInfoAsync(lyricsOf(part));
  if (lyric.exists && !lyric.isDirectory && !(await fs.getInfoAsync(lyricsOf(final))).exists)
    await fs.moveAsync({ from: lyricsOf(part), to: lyricsOf(final) });
  await fs.deleteAsync(part + '.resume', { idempotent: true }).catch(() => {});
  return song;
}

export interface DownloadFileReport {
  checked: number; missing: number; unindexed: number;
  temporary: number; temporaryBytes: number; pendingDeletes: number;
}
export async function reconcileMusicFiles(
  fs: Storage, dir: string, files: Record<string, string>,
  state: { protectedNames: Set<string>; pendingDeletes: number }, current: () => boolean, clean: boolean,
) {
  const directory = dir + 'files/';
  const check = () => { if (!current()) throw new Error('Download inspection interrupted'); };
  const tracked = new Set(Object.values(files));
  const report: DownloadFileReport = { checked: tracked.size, missing: 0, unindexed: 0,
    temporary: 0, temporaryBytes: 0, pendingDeletes: state.pendingDeletes };
  const cutoff = Date.now() / 1000 - AGE;
  const protectedNames = new Set<string>();
  for (const part of state.protectedNames) {
    protectedNames.add(part); protectedNames.add(part + '.resume'); protectedNames.add(lyricsOf(part));
    protectedNames.add(finalAudioPath(part));
  }
  check();
  const exists = (await fs.getInfoAsync(directory)).exists;
  const entries = exists ? await fs.readDirectoryAsync(directory) : [];
  check();
  const names = new Set(entries);
  for (const uri of tracked) {
    if (!musicFileOwned(dir, uri) || !names.has(uri.slice(directory.length))) report.missing++;
  }
  for (const name of entries) {
    const uri = directory + name;
    if (tracked.has(uri) || protectedNames.has(name)) continue;
    if (!TEMP.test(name)) {
      if (FINAL.test(name) && !/\.(?:lrc|ttml)$/i.test(name)) report.unindexed++;
      continue;
    }
    check();
    const info = await fs.getInfoAsync(uri);
    if (!info.exists || info.isDirectory || !info.modificationTime || info.modificationTime >= cutoff) continue;
    check();
    if (clean) await fs.deleteAsync(uri, { idempotent: true });
    report.temporary++;
    report.temporaryBytes += info.size;
  }
  check();
  return report;
}
