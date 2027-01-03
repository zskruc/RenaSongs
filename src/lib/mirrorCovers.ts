/**
 * Covers for what the library mirror keeps.
 *
 * The mirror is what makes the Library readable without a connection: what you
 * favourited, your playlists, the albums you opened. Their covers, though, were
 * only ever a URL to the server, so offline they either came out of the image
 * loader's cache or not at all. That cache is not ours: it has a size and it
 * evicts, so on a large library most of it was gone and the shelves came out as
 * grey squares.
 *
 * So the covers are saved on purpose, next to the mirror and by the same rule:
 * while online, whatever is written to the mirror gets its cover fetched once,
 * small, and from then on it is a file on disk like a download's. Nothing is
 * crawled ahead of time; this only follows what you were already looking at.
 *
 * Albums, playlists and artists, which is what the shelves are made of, plus
 * the album behind each song a playlist or the favourites keep. Never a song's
 * own cover id: on a server that gives every track one, that would be a file
 * per track, and offline the rows ask for their album's picture instead (see
 * `songCoverUrl`). That last part used to be assumed rather than done, which
 * is why a playlist offline was a column of grey squares.
 */
import * as FileSystem from 'expo-file-system/legacy';

import { COVER, coverArtUrl, type SubsonicAuth } from '@/api/backend';
import { isOfflineMode } from '@/api/netGate';
import { whenIdle } from '@/lib/idle';
import { withSpeculativeSlot } from '@/lib/netBudget';
import { playbackLoadGate } from '@/lib/playbackLoadGate';
import { bump, netTally } from '@/lib/perfLog';
import { forgetCover, hashKey, localCoverUrl, registerCover, replaceCover } from '@/lib/localLibrary';
import * as Db from './mirrorDb';

/** The mirror's own folder, which is where its database is opened. */
const BASE = FileSystem.documentDirectory + 'library-mirror/';
const DIR = BASE + 'covers/';

/**
 * One size for everything, and it has to be the largest anything asks for
 * rather than the smallest: the same file is the 56 px thumbnail in a list and
 * the cover across the top of the album, and a picture saved for the list
 * looks soft where it matters most. The image loader scales down for free;
 * upwards it cannot. Around 50 KB each in practice.
 */
const SIZE = COVER.card;

/**
 * Ceiling on how many are kept. A library browsed end to end, and nobody
 * browses ten thousand albums in a sitting: what this really bounds is the
 * runaway case, which is the only reason to have a number at all.
 * There is a ceiling at all because this grows on its own, and something that
 * grows on its own should have an end somebody chose rather than one they
 * discover. What it takes is counted and shown in Settings › Downloads next to
 * the rest of the offline copy, and it goes when that goes.
 */
const MAX = 10000;

/**
 * What a cover is wanted for: the id to ask the server with, and the ids the
 * screens will look it up by.
 *
 * They are not always the same, and that is the whole reason this type exists.
 * Subsonic gives an album a cover id of its own (`al-123` against the album's
 * `123`), the album header asks by the first and a song row asks by the
 * second, and a picture saved under one was a grey square under the other. A
 * playlist row goes further: all it knows is the song, whose own cover id
 * (`mf-…`) the server does answer, and what it will ask by is the album.
 *
 * So one file, fetched by `from`, found under every one of `keys`.
 */
export interface CoverWant {
  from: string;
  keys: string[];
  /** Large playlist art upgrades older mirror files; ordinary albums stay bounded. */
  size?: number;
}

/** Cover ids already on disk for the loaded profile, and what they take. */
let known = new Set<string>();
/** Lookup id → the id whose file it is. Only for the ones that differ. */
let aliases = new Map<string, string>();
/** Persisted tiers also select immutable image-loader identities on disk. */
let sizes = new Map<string, number>();
let fileBytes = new Map<string, number>();
let bytes = 0;
let loaded = '';
let loading: { profile: string; work: Promise<void> } | undefined;
let loadGeneration = 0;
let saving: Promise<unknown> = Promise.resolve();
/** How many covers are fetched at the same time. */
const FETCH_AT_ONCE = 4;

/** Ids being fetched right now, so two screens don't fetch the same one. */
const inFlight = new Map<string, { size: number }>();
// Automatic mirror writes and explicit full-resolution upgrades share the
// same filename. Serialize each file so an older small download cannot finish
// after its upgrade and replace it. Other pictures still run independently.
const fileOperations = new Map<string, Promise<unknown>>();
const retiring = new Set<string>();
const revisions = new Map<string, number>();
const readers = new Map<string, Set<Promise<unknown>>>();
const revision = (profile: string) => revisions.get(profile) ?? 0;
const writable = (profile: string, generation: number) => !retiring.has(profile) && revision(profile) === generation;
function withCoverFile<T>(profile: string, id: string, work: () => Promise<T>): Promise<T> {
  if (retiring.has(profile)) return Promise.reject(new Error('Cover storage busy'));
  const generation = revision(profile);
  const key = `${profile}\0${id}`;
  const previous = fileOperations.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => {
    if (!writable(profile, generation)) throw new Error('Cover storage busy');
    return work();
  });
  fileOperations.set(key, next);
  void next.finally(() => { if (fileOperations.get(key) === next) fileOperations.delete(key); }).catch(() => {});
  return next;
}
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error('Media cache stopped'));
    if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function indexFile(profile: string): string {
  return `${DIR}${profile}.json`;
}

function fileFor(profile: string, coverId: string, size = sizes.get(coverId) ?? 0): string {
  return `${DIR}${profile}_${hashKey(coverId)}${size > SIZE ? `_s${size}` : ''}.jpg`;
}

/**
 * Writes down what has just been saved, and only that.
 *
 * This used to be an index file rewritten whole every few seconds, which grew
 * with the library: eight hundred ids and their other names, serialised again
 * for each new cover. Rows go into the mirror's database instead, in one
 * statement per batch, and nothing already written is touched.
 */
function persist(profile: string, rows: Db.CoverRow[]): void {
  if (rows.length === 0 || retiring.has(profile)) return;
  saving = saving.then(() => Db.putCovers(BASE, profile, rows).catch(() => {}));
}

/** The index as it is stored, and as older versions stored it (a bare list). */
function parseIndex(raw: string): {
  ids: string[];
  aliases: Record<string, string>;
  bytes: number;
} {
  const data = JSON.parse(raw) as
    | string[]
    | { ids?: string[]; aliases?: Record<string, string>; bytes?: number };
  if (Array.isArray(data)) return { ids: data, aliases: {}, bytes: 0 };
  return { ids: data.ids ?? [], aliases: data.aliases ?? {}, bytes: data.bytes ?? 0 };
}

/**
 * Registers the covers this profile already has, so an offline lookup finds
 * them. The file name is a hash, so which id each one belongs to has to be
 * written down: that is what the `covers` table holds, along with the other
 * names each file answers to.
 */
export async function loadMirrorCovers(profile: string): Promise<void> {
  if (!profile || retiring.has(profile)) return;
  if (loaded === profile) return loading?.profile === profile ? loading.work : undefined;
  const generation = ++loadGeneration;
  loaded = profile;
  known = new Set();
  aliases = new Map();
  sizes = new Map();
  fileBytes = new Map();
  bytes = 0;
  const work = (async () => { try {
    let rows = await Db.allCovers(BASE, profile);
    if (rows.length === 0) rows = await migrateIndex(profile);
    if (loaded !== profile || generation !== loadGeneration) return;
    for (const r of rows) {
      if (r.aliasOf) continue;
      known.add(r.id);
      sizes.set(r.id, r.size ?? 0);
      fileBytes.set(r.id, r.bytes);
      bytes += r.bytes;
      const publish = (r.size ?? 0) > SIZE ? replaceCover : registerCover;
      publish(r.id, fileFor(profile, r.id), r.size ?? 0);
    }
    // The other names the same file answers to. No second copy on disk: the
    // album's cover and the one its songs ask for are one picture.
    for (const r of rows) {
      if (!r.aliasOf || !known.has(r.aliasOf)) continue;
      aliases.set(r.id, r.aliasOf);
      const size = sizes.get(r.aliasOf) ?? 0;
      const publish = size > SIZE ? replaceCover : registerCover;
      publish(r.id, fileFor(profile, r.aliasOf), size);
    }
  } catch {
    // A table that cannot be read leaves the shelves as placeholders, which is
    // what they were before any of this, rather than taking the screen down.
    if (loaded === profile && generation === loadGeneration) loaded = '';
  } })();
  loading = { profile, work };
  const pending = readers.get(profile) ?? new Set<Promise<unknown>>();
  readers.set(profile, pending); pending.add(work);
  try { await work; } finally {
    if (loading?.work === work) loading = undefined;
    pending.delete(work); if (!pending.size) readers.delete(profile);
  }
}

/** Diagnostics must never publish another profile's covers into the live UI. */
export async function readMirrorCoverRows(profile: string): Promise<Db.CoverRow[]> {
  const generation = revision(profile);
  if (!profile || !writable(profile, generation)) throw new Error('Cover storage busy');
  const reads = readers.get(profile) ?? new Set<Promise<unknown>>();
  const task = Db.allCovers(BASE, profile);
  readers.set(profile, reads); reads.add(task);
  try {
    const rows = await task;
    if (!writable(profile, generation)) throw new Error('Cover index changed');
    return rows;
  } finally {
    reads.delete(task); if (!reads.size) readers.delete(profile);
  }
}

/**
 * Moves an index written as JSON into the table, once.
 *
 * Everybody who has used the app before this has one, holding what may be
 * thousands of covers already on disk; without this they would all look
 * missing and be fetched again. The file goes when its contents are safely in.
 */
async function migrateIndex(profile: string): Promise<Db.CoverRow[]> {
  let index: { ids: string[]; aliases: Record<string, string>; bytes: number };
  try {
    index = parseIndex(await FileSystem.readAsStringAsync(indexFile(profile)));
  } catch {
    return []; // no old index: nothing was ever saved
  }
  if (index.ids.length === 0) return [];
  // The size was kept as one number for the lot, and the table keeps it per
  // row: it is shared out so the total still adds up to what it was.
  const each = Math.round(index.bytes / index.ids.length);
  const saved = new Set(index.ids);
  const rows: Db.CoverRow[] = index.ids.map((id) => ({ id, aliasOf: null, bytes: each }));
  for (const [id, from] of Object.entries(index.aliases)) {
    // An id that has a file of its own is not a name for somebody else's: the
    // table has one row per id, so letting the alias through would replace the
    // file with a pointer and leave the file behind.
    if (saved.has(id)) continue;
    rows.push({ id, aliasOf: from, bytes: 0 });
  }
  await Db.putCovers(BASE, profile, rows);
  await FileSystem.deleteAsync(indexFile(profile), { idempotent: true }).catch(() => {});
  return rows;
}

/**
 * Notes that one more id finds this file, and registers it now.
 *
 * The id a file is named after is not recorded as an alias of itself: the index
 * already has it, and writing it twice would be two ways of saying one thing.
 */
function alias(profile: string, key: string, from: string): boolean {
  if (key === from || aliases.get(key) === from) return false;
  // Never over a file of its own. An album whose songs carry no cover id of
  // their own is saved under the album's, and a later song of the same album
  // that does carry one would otherwise point that same id at its file: two
  // rows for one picture, one of them orphaning a file, and the id counted as
  // a name rather than as something saved.
  if (known.has(key)) return false;
  aliases.set(key, from);
  registerCover(key, fileFor(profile, from), sizes.get(from) ?? 0);
  return true;
}

/**
 * Keeps the covers of what was just written to the mirror. Best-effort and in
 * the background: a cover that doesn't arrive is a placeholder, not an error.
 *
 * A bare string is the plain case, where the id asked of the server is also the
 * id the screens look it up by. Where those differ, see `CoverWant`.
 */
export function keepMirrorCovers(
  profile: string,
  auth: SubsonicAuth | null,
  ids: (string | CoverWant | undefined)[],
  stillOwner: () => boolean,
): void {
  // Online only: this is a download, and it goes through the file system rather
  // than the API, so the gate that refuses requests offline cannot see it.
  if (!auth || !profile || retiring.has(profile) || isOfflineMode() || !stillOwner()) return;
  // Every fetch that touches the mirror ends up here, and a pull to refresh is
  // several at once: the favourites alone hand over the album of every
  // favourite song, so on a large library that is thousands of wants rebuilt,
  // deduplicated and filtered, dozens of times a minute, on the thread drawing
  // the screen. Measured at thirty five refreshes of the favourites in three
  // minutes. It is catch-up work, so it is gathered and run on a slow clock.
  // A batch belongs to one profile; another profile's wants start a new one.
  if (pendingFor?.profile !== profile || pendingFor.auth !== auth) pending = [];
  const generation = revision(profile);
  pendingFor = { profile, auth, stillOwner: () => writable(profile, generation) && stillOwner() };
  for (const want of ids) if (want) pending.push(want);
  if (runScheduled) return;
  runScheduled = true;
  const wait = Math.max(0, lastRun + MIN_GAP_MS - Date.now());
  setTimeout(() => {
    runScheduled = false;
    lastRun = Date.now();
    const batch = pending;
    const owner = pendingFor;
    pending = [];
    pendingFor = null;
    if (owner && owner.stillOwner()) runCovers(owner.profile, owner.auth, batch, owner.stillOwner);
  }, wait);
}

/** Explicit requests and automatic upgrades share one per-file transaction. */
export async function cacheManagedCover(
  profile: string,
  auth: SubsonicAuth,
  request: { from: string; url?: string; keys: string[]; size: number },
  stillOwner: () => boolean,
  signal: AbortSignal,
): Promise<{ outcome: 'success' | 'cached' | 'missing'; uri?: string }> {
  return abortable(withCoverFile(profile, request.from, () => cacheManagedCoverFile(profile, auth, request, stillOwner, signal)), signal);
}

/** Leave the file lease before waiting for playback, so explicit taps cannot deadlock behind it. */
class BackgroundCoverDeferred extends Error {}

async function cacheManagedCoverFile(
  profile: string,
  auth: SubsonicAuth,
  request: { from: string; url?: string; keys: string[]; size: number },
  stillOwner: () => boolean,
  signal: AbortSignal,
  background = false,
): Promise<{ outcome: 'success' | 'cached' | 'missing'; uri?: string }> {
  const current = () => !retiring.has(profile) && !signal.aborted && !isOfflineMode() && stillOwner() && loaded === profile;
  if (retiring.has(profile) || !stillOwner() || signal.aborted || isOfflineMode()) throw new Error('Media cache stopped');
  await loadMirrorCovers(profile);
  if (!current()) throw new Error('Media cache stopped');
  const id = request.from;
  const tier = Math.max(SIZE, Math.round(request.size));
  const previousTier = sizes.get(id) ?? 0;
  const previousFile = fileFor(profile, id, previousTier);
  const oldBytes = fileBytes.get(id) ?? 0;
  const existing = await FileSystem.getInfoAsync(previousFile);
  if (!current()) throw new Error('Media cache stopped');
  let durable = false;
  let moved = false;

  // This publishes only after SQLite knows the exact filename tier. A separate
  // URI stops Expo's decoded small bitmap surviving an in-place file upgrade.
  const commit = async (file: string, tier: number, length: number) => {
    if (!current()) throw new Error('Media cache stopped');
    // Memoized cards may still hold this legacy URI. Keep the bounded fallback
    // until the profile/cover is explicitly removed, and count its real bytes.
    const legacyFile = fileFor(profile, id, 0);
    const legacy = tier > SIZE && legacyFile !== file
      ? await FileSystem.getInfoAsync(legacyFile).catch(() => null) : null;
    if (!current()) throw new Error('Media cache stopped');
    const storedBytes = length + (legacy?.exists ? legacy.size ?? 0 : 0);
    const marker = `full-${tier}|${id}`;
    const keys = new Set<string>([marker]);
    for (const [key, from] of aliases) if (from === id) keys.add(key);
    for (const key of request.keys) if (key && key !== id && !known.has(key)) keys.add(key);
    const rows: Db.CoverRow[] = [{ id, aliasOf: null, bytes: storedBytes, size: tier },
      ...[...keys].map((key) => ({ id: key, aliasOf: id, bytes: 0, size: 0 }))];
    await Db.putCovers(BASE, profile, rows);
    durable = true;
    // A profile/credential change during the DB write must never publish the
    // previous owner's image into the currently active index.
    if (!current()) {
      if (loaded === profile) loaded = '';
      return false;
    }
    bytes += storedBytes - oldBytes;
    known.add(id); sizes.set(id, tier); fileBytes.set(id, storedBytes);
    replaceCover(id, file, tier);
    for (const key of keys) {
      aliases.set(key, id);
      replaceCover(key, file, tier);
    }
    return true;
  };
  if (known.has(id) && previousTier >= tier && existing.exists && (existing.size ?? 0) > 100) {
    await commit(previousFile, previousTier, existing.size ?? 0);
    if (!current()) throw new Error('Media cache stopped');
    return { outcome: 'cached', uri: previousFile };
  }
  const url = request.url ?? coverArtUrl(auth, id, tier);
  if (!url) return { outcome: 'missing' };
  const file = fileFor(profile, id, tier);
  const part = file + '.part';
  await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
  try {
    const canRequest = () => current() && (!background || !playbackLoadGate.held);
    const result = await withSpeculativeSlot(canRequest, async () => {
      const download = FileSystem.createDownloadResumable(url, part);
      const abort = () => { void download.pauseAsync().catch(() => {}); };
      signal.addEventListener('abort', abort, { once: true });
      try { return await download.downloadAsync(); }
      finally { signal.removeEventListener('abort', abort); }
    });
    if (!current()) throw new Error('Media cache stopped');
    if (!result && background && playbackLoadGate.held) throw new BackgroundCoverDeferred();
    if (result?.status === 404 || result?.status === 410) return { outcome: 'missing' };
    if (!result || result.status !== 200) throw new Error('Cover download failed');
    const mime = Object.entries(result.headers ?? {}).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
    if (mime && !mime.toLowerCase().startsWith('image/')) throw new Error('Invalid cover response');
    const saved = await FileSystem.getInfoAsync(part);
    if (!current()) throw new Error('Media cache stopped');
    if (!saved.exists || (saved.size ?? 0) <= 100) throw new Error('Invalid cover file');
    await FileSystem.moveAsync({ from: part, to: file });
    moved = true;
    if (!current()) throw new Error('Media cache stopped');
    const published = await commit(file, tier, saved.size ?? 0);
    if (!published) throw new Error('Media cache stopped');
    return { outcome: 'success', uri: file };
  } finally {
    await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => {});
    // A failed DB commit cannot destroy the previously indexed usable file.
    if (moved && !durable && file !== previousFile) {
      await FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {});
    }
  }
}

/** How long between runs, however often they are asked for. */
const MIN_GAP_MS = 30_000;
let pending: (string | CoverWant)[] = [];
let pendingFor: { profile: string; auth: SubsonicAuth; stillOwner: () => boolean } | null = null;
let runScheduled = false;
let lastRun = 0;

function runCovers(
  profile: string,
  auth: SubsonicAuth,
  ids: (string | CoverWant | undefined)[],
  stillOwner: () => boolean,
): void {
  // When the thread is free. This is called from the middle of opening an album
  // or a playlist, and downloading a few hundred covers is not something to
  // start while a transition is still running: nothing here is urgent, and a
  // screen that arrives late is what the user actually notices.
  whenIdle(() => {
    if (!stillOwner() || isOfflineMode()) return;
    void (async () => {
      // What is already on disk has to be known before deciding what is missing.
      // Online the mirror is opened a few seconds after launch, and the first
      // favourites arrive before that: waiting here instead of giving up is the
      // difference between saving them on the first run and on some later one.
      await loadMirrorCovers(profile);
      if (isOfflineMode() || !stillOwner() || loaded !== profile) return;
      // Deduplicated by what is being LOOKED UP, not by what is fetched. Twenty
      // favourites off one record ask for twenty different pictures as far as
      // the server is concerned, since each song has a cover id of its own, and
      // all twenty are the album's one file. Keeping the first want that claims
      // a key is what turns eight hundred downloads into two hundred.
      const claimed = new Set<string>();
      const byFrom = new Map<string, CoverWant>();
      for (const want of ids) {
        if (!want) continue;
        const w = typeof want === 'string' ? { from: want, keys: [want] } : want;
        if (!w.from || w.keys.length === 0) continue;
        const seen = byFrom.get(w.from);
        if (seen) {
          seen.size = Math.max(seen.size ?? SIZE, w.size ?? SIZE);
          for (const k of w.keys) {
            if (claimed.has(k)) continue;
            claimed.add(k);
            seen.keys.push(k);
          }
          continue;
        }
        if (w.keys.every((k) => claimed.has(k))) continue;
        for (const k of w.keys) claimed.add(k);
        byFrom.set(w.from, { from: w.from, keys: [...w.keys], size: w.size ?? SIZE });
      }
      // A want whose keys can all be found already is nothing to do. That is
      // what makes running this over a whole library cheap after the first time.
      const wanted = [...byFrom.values()].filter((w) => {
        const tier = w.size ?? SIZE;
        const running = inFlight.get(`${profile}\0${w.from}`);
        return (!running || running.size < tier)
          && ((tier > SIZE && (sizes.get(w.from) ?? 0) < tier)
            || w.keys.some((key) => !localCoverUrl(key)));
      });
      // Existing files can be upgraded at the cap. A second, larger request
      // queues behind a small in-flight write rather than being lost forever.
      let room = Math.max(0, MAX - known.size);
      const taking = wanted.filter((w) => known.has(w.from)
        || inFlight.has(`${profile}\0${w.from}`) || room-- > 0);
      if (taking.length === 0) return;
      const tokens = new Map(taking.map((w) => [w.from, { size: w.size ?? SIZE }]));
      for (const w of taking) inFlight.set(`${profile}\0${w.from}`, tokens.get(w.from)!);
      // What this run has to write down, gathered as it goes and written in one
      // statement at the end rather than a file rewritten per cover.
      const written: Db.CoverRow[] = [];

      /** One want: the file if it is missing, the names for it either way. */
      const fetchOne = async (w: CoverWant): Promise<void> => {
        const id = w.from;
        const stillWanted = () => !isOfflineMode() && stillOwner() && loaded === profile;
        try {
          let retryAfterPlayback: boolean;
          do {
            retryAfterPlayback = false;
            // Do not own the per-file write lease while waiting for audio: an
            // explicit full-size cache request must still be able to use it.
            await playbackLoadGate.wait();
            if (!stillWanted()) return;
            await withCoverFile(profile, id, async () => {
              if (!stillWanted()) return;
              if (playbackLoadGate.held) { retryAfterPlayback = true; return; }
              if ((w.size ?? SIZE) > SIZE) {
                try {
                  await cacheManagedCoverFile(profile, auth, { ...w, size: w.size! }, stillOwner,
                    new AbortController().signal, true);
                } catch (error) {
                  if (error instanceof BackgroundCoverDeferred) { retryAfterPlayback = true; return; }
                  throw error;
                }
                return;
              }
              // Already on disk, and only the other names for it were missing: the
              // picture does not need fetching twice.
              if (known.has(id)) {
                for (const key of w.keys) {
                  if (alias(profile, key, id)) written.push({ id: key, aliasOf: id, bytes: 0 });
                }
                return;
              }
              if (thumbnailBudget?.profile === profile && thumbnailBudget.bytes > 0 && bytes >= thumbnailBudget.bytes) return;
              const url = coverArtUrl(auth, id, SIZE);
              if (!url) return;
              const file = fileFor(profile, id);
              await FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => {});
              let blockedByPlayback = false;
              const canRequest = () => {
                if (playbackLoadGate.held) { blockedByPlayback = true; return false; }
                return stillWanted();
              };
              const part = file + '.part';
              const size = await withSpeculativeSlot(canRequest, async () => {
                netTally('coverArt.view (mirror)');
                let moved = false;
                try {
                  const res = await FileSystem.downloadAsync(url, part);
                  if (res.status !== 200) { bump('cover refused by server'); return 0; }
                  const info = await FileSystem.getInfoAsync(part);
                  if (!info.exists || info.isDirectory || info.size <= 100 || !stillWanted()) return 0;
                  await FileSystem.moveAsync({ from: part, to: file });
                  moved = true;
                  // Finish recording the moved file even if the owner changed
                  // during the move. Removal waits on this same per-file lease.
                  await Db.putCovers(BASE, profile, [{ id, aliasOf: null, bytes: info.size, size: SIZE }]);
                  return info.size;
                } catch (error) {
                  if (moved) await FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {});
                  throw error;
                } finally {
                  if (!moved) await FileSystem.deleteAsync(part, { idempotent: true }).catch(() => {});
                }
              });
              if (!size && blockedByPlayback && stillWanted()) { retryAfterPlayback = true; return; }
              if (!size || !stillWanted()) return;
              bytes += size - (fileBytes.get(id) ?? 0);
              known.add(id); sizes.set(id, SIZE); fileBytes.set(id, size);
              registerCover(id, file, SIZE);
              for (const key of w.keys) {
                if (alias(profile, key, id)) written.push({ id: key, aliasOf: id, bytes: 0 });
              }
              bump('cover saved');
            });
          } while (retryAfterPlayback && stillWanted());
        } catch {
          // Network, disk, whatever: it stays unknown and can be tried again.
          bump('cover fetch failed');
        } finally {
          if (inFlight.get(`${profile}\0${id}`) === tokens.get(id)) inFlight.delete(`${profile}\0${id}`);
        }
      };

      // A few at a time. One after another meant a library's worth of covers
      // took as many round trips as there were albums, and somebody looking at
      // their favourites five minutes in still saw grey. Four, which is what
      // the playlist prefetch settled on: enough to keep the link busy, few
      // enough not to be a burst at somebody's server.
      for (let i = 0; i < taking.length; i += FETCH_AT_ONCE) {
        await Promise.all(taking.slice(i, i + FETCH_AT_ONCE).map(fetchOne));
      }
      if (stillOwner() && loaded === profile) persist(profile, written);
    })();
  });
}

/**
 * What is on disk for the loaded profile, for the diagnostics screen. A cover
 * that is missing is either not saved (`saved` low against a big library) or
 * saved under a name nothing asks by (`saved` high and the lookups still
 * missing), and those are two different bugs.
 */
export function mirrorCoverState(): { saved: number; aliases: number } {
  return { saved: known.size, aliases: aliases.size };
}

/**
 * How one cover id resolves here, in words, for the Diagnostics screen.
 *
 * Three answers, and only one of them can hand back a picture that is not the
 * one asked for: a file saved under a DIFFERENT id, which this index points at
 * on purpose so twenty songs off one record share one download. Which id it
 * borrowed from is the part worth reading, since that is the picture that ends
 * up on screen.
 *
 * Read on demand and nowhere else. Counting this on every call would mean a
 * tally per row per render, on the thread drawing the list, for a question
 * nobody is asking unless they have this screen open (#50).
 */
export function coverSourceOf(id: string | undefined): string {
  if (!id) return 'none asked for';
  const from = aliases.get(id);
  if (from) return `alias of ${from}`;
  if (known.has(id)) return 'its own file';
  return 'not saved here';
}

let thumbnailBudget: { profile: string; bytes: number } | undefined;

/** Apply only to ordinary automatic requests. Explicit offline artwork
 * and full-size upgrades must work even when previews fill the budget. */
export function setThumbnailBudget(profile: string, limitMb: number) {
  const value = { profile, bytes: limitMb * 1024 ** 2 };
  thumbnailBudget = value;
  return () => { if (thumbnailBudget === value) thumbnailBudget = undefined; };
}

/** Bounded, foreground-only trim of reproducible thumbnails. Never infer
 * ownership from filenames. Skip legacy unknown tiers, managed full-* aliases,
 * files with colliding paths, and images currently being written. */
export async function trimMirrorCoverBudget(profile: string, limitMb: number, current: () => boolean) {
  const limit = limitMb * 1024 ** 2;
  const generation = revision(profile), load = loadGeneration;
  const valid = () => current() && loaded === profile && load === loadGeneration &&
    writable(profile, generation) && !isOfflineMode();
  if (!Number.isSafeInteger(limit) || limit <= 0 || !valid() || bytes <= limit) return 0;
  await saving;
  if (!valid()) return 0;
  const pinned = new Set<string>(), paths = new Set<string>(), collisions = new Set<string>();
  const byId = new Map<string, string[]>();
  for (const [key, id] of aliases) {
    if (/^full-\d+\|/.test(key)) pinned.add(id);
    const keys = byId.get(id) ?? [];
    keys.push(key); byId.set(id, keys);
  }
  for (const id of known) {
    const path = fileFor(profile, id, 0);
    if (paths.has(path)) collisions.add(path);
    paths.add(path);
  }
  let removed = 0;
  for (const id of known) {
    if (!valid() || bytes <= limit || removed >= 128) break;
    const token = profile + '\0' + id;
    const file = fileFor(profile, id);
    if (pinned.has(id) || collisions.has(file) || sizes.get(id) !== SIZE || !fileBytes.get(id)
      || inFlight.has(token) || fileOperations.has(token)) continue;
    await withCoverFile(profile, id, async () => {
      if (!valid() || bytes <= limit || !known.has(id) || sizes.get(id) !== SIZE || inFlight.has(token)
        || aliases.has('full-' + SIZE + '|' + id)) return;
      // An unlink failure leaves the row intact and eligible for retry.
      await FileSystem.deleteAsync(file, { idempotent: true });
      // The write lease prevents a full-resolution upgrade racing this
      // removal. Complete the in-memory update only for the same index.
      if (loaded === profile && load === loadGeneration && known.delete(id)) {
        bytes -= fileBytes.get(id) ?? 0;
        fileBytes.delete(id); sizes.delete(id);
        if (localCoverUrl(id) === file) forgetCover(id);
        for (const key of byId.get(id) ?? []) if (aliases.get(key) === id) {
          aliases.delete(key);
          if (localCoverUrl(key) === file) forgetCover(key);
        }
      }
      await Db.dropCover(BASE, profile, id);
      removed++;
    });
  }
  return removed;
}

/**
 * Forgets one cover, so the next time its entry is written to the mirror it is
 * fetched again. For when the app itself changes it: a playlist's picture can
 * be replaced from here, and the copy on disk would otherwise be the old one
 * for good. A change made from another client is not seen, same as a
 * download's cover.
 */
export function forgetMirrorCover(profile: string, coverId: string | undefined): void {
  if (!profile || !coverId || loaded !== profile || retiring.has(profile)) return;
  coverId = aliases.get(coverId) ?? coverId;
  if (!known.delete(coverId)) return;
  const file = fileFor(profile, coverId);
  const oldBytes = fileBytes.get(coverId) ?? 0;
  sizes.delete(coverId); fileBytes.delete(coverId); bytes -= oldBytes;
  // The other names for it go too, or they would keep pointing at a file that
  // is no longer there. One statement takes the lot.
  for (const [key, from] of aliases) if (from === coverId) {
    aliases.delete(key);
    if (localCoverUrl(key) === file) forgetCover(key);
  }
  if (localCoverUrl(coverId) === file) forgetCover(coverId);
  const id = coverId;
  const generation = revision(profile);
  saving = saving.then(() => !writable(profile, generation) ? undefined : withCoverFile(profile, id, async () => {
    await FileSystem.deleteAsync(file, { idempotent: true });
    const legacy = fileFor(profile, id, 0);
    if (legacy !== file) await FileSystem.deleteAsync(legacy, { idempotent: true });
    await Db.dropCover(BASE, profile, id);
  }).catch(() => {}));
}

/**
 * Throws away one profile's covers: the index and every file it named. They
 * share a folder with other profiles' (the name carries whose it is), so this
 * takes them one by one rather than deleting the folder.
 */
export async function removeMirrorCovers(profile: string, closeAndRemoveDatabase?: () => Promise<void>): Promise<void> {
  if (!profile || retiring.has(profile)) throw new Error('Cover storage busy');
  retiring.add(profile);
  revisions.set(profile, revision(profile) + 1);
  if (pendingFor?.profile === profile) { pendingFor = null; pending = []; }
  if (loaded === profile) {
    for (const id of [...known, ...aliases.keys()]) {
      if (localCoverUrl(id) === fileFor(profile, aliases.get(id) ?? id)) forgetCover(id);
    }
    known = new Set();
    aliases = new Map();
    sizes = new Map();
    fileBytes = new Map();
    bytes = 0;
    loaded = '';
    ++loadGeneration;
  }
  try {
    await Promise.allSettled([saving, ...(readers.get(profile) ?? []), ...[...fileOperations]
      .filter(([key]) => key.startsWith(profile + '\0')).map(([, task]) => task)]);
    // Keep the entire manifest until every removal succeeds. Missing files are
    // idempotent on retry, whereas a lost manifest cannot be reconstructed.
    const files = new Set<string>();
    for (const row of await Db.allCovers(BASE, profile)) {
      if (row.aliasOf) continue;
      files.add(fileFor(profile, row.id, row.size ?? 0));
      if ((row.size ?? 0) > SIZE) files.add(fileFor(profile, row.id, 0));
    }
    const index = indexFile(profile);
    if ((await FileSystem.getInfoAsync(index)).exists) {
      const { ids } = parseIndex(await FileSystem.readAsStringAsync(index));
      for (const id of ids) files.add(fileFor(profile, id, 0));
    }
    for (const file of files) {
      const info = await FileSystem.getInfoAsync(file);
      if (info.exists && info.isDirectory) throw new Error('Invalid mirror cover file');
      if (info.exists) await FileSystem.deleteAsync(file, { idempotent: true });
    }
    await FileSystem.deleteAsync(index, { idempotent: true });
    await Db.dropCovers(BASE, profile);
    await closeAndRemoveDatabase?.();
  } finally { retiring.delete(profile); }
}

/** How many of this profile's covers there are and what they take, for
 *  Settings › Downloads. */
export async function mirrorCoversInfo(
  profile: string,
): Promise<{ bytes: number; count: number }> {
  if (!profile) return { bytes: 0, count: 0 };
  await loadMirrorCovers(profile);
  if (loaded !== profile || retiring.has(profile)) throw new Error('Cover index unavailable');
  const generation = loadGeneration;
  if (bytes > 0 || known.size === 0) return { bytes, count: known.size };
  // Covers saved before the size was being counted, or an index that lost it.
  // Added up once, here: this is asked by a screen about sizes, which is the
  // one place where walking the files is worth what it costs, and the answer
  // is written down so it is not walked again.
  let total = 0;
  const rows: Db.CoverRow[] = [];
  for (const id of known) {
    const info = await FileSystem.getInfoAsync(fileFor(profile, id)).catch(() => null);
    const legacy = (sizes.get(id) ?? 0) > SIZE
      ? await FileSystem.getInfoAsync(fileFor(profile, id, 0)).catch(() => null) : null;
    if (loaded !== profile || generation !== loadGeneration) throw new Error('Cover index changed');
    const size = (info?.exists ? info.size ?? 0 : 0) + (legacy?.exists ? legacy.size ?? 0 : 0);
    total += size;
    fileBytes.set(id, size);
    rows.push({ id, aliasOf: null, bytes: size, size: sizes.get(id) ?? 0 });
  }
  bytes = total;
  persist(profile, rows);
  return { bytes, count: known.size };
}
