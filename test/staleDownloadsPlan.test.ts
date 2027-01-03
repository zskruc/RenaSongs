import * as downloadFiles from '../src/lib/downloadFiles';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Album, Song } from '../src/api/subsonic';
import * as remap from '../src/lib/navidromeRemap';
import { findStaleAlbum, planStaleAlbum } from '../src/lib/staleDownloadsPlan';

const old: Album = { id: 'a-old', name: 'Album', artist: 'Artist', artistId: 'artist', year: 2021 };
const fresh: Album = { ...old, id: 'a-new' };
const before: Song[] = [
  { id: 'old-1', albumId: old.id, track: 1, title: 'First', duration: 180, coverArt: 'old-1', localUri: 'file:///first.flac' },
  { id: 'old-2', albumId: old.id, track: 2, title: 'Second', duration: 200, localUri: 'file:///second.flac' },
];
const after = before.map((song, index) => ({ ...song, albumId: fresh.id, id: `new-${index + 1}`, localUri: undefined }));
const files = Object.fromEntries(before.map((song) => [song.id, song.localUri!]));

test('search requires an unambiguous match of the album, artist and known edition', () => {
  assert.equal(findStaleAlbum(old, [fresh], 30), fresh);
  assert.equal(findStaleAlbum(old, [fresh, { ...fresh, id: 'second-library' }], 30), undefined);
  assert.equal(findStaleAlbum(old, [old, fresh], 30), undefined);
  assert.equal(findStaleAlbum(old, [{ ...fresh, version: 'Deluxe' }], 30), undefined);
  assert.equal(findStaleAlbum(old, [fresh], 1), undefined);
});

test('exact tracks can be relinked only as a group, and copies are kept', () => {
  assert.deepEqual(planStaleAlbum(old, before, fresh, after, files), { from: old.id, to: fresh.id,
    songs: before.map((song, index) => ({ from: song.id, to: after[index].id, localUri: song.localUri })) });
  assert.equal(planStaleAlbum(old, before, fresh, after.slice(0, 1), files), undefined);
  assert.equal(planStaleAlbum(old, before, fresh, [...after, { ...after[1], id: 'ambiguous' }], files), undefined);
  assert.equal(planStaleAlbum(old, before, fresh, [{ ...after[0], duration: 190 }, after[1]], files), undefined);
  assert.equal(planStaleAlbum(old, before, fresh, after, { ...files, 'new-2': 'file:///existing.flac' }), 'duplicate');
});

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
function catalog() {
  const db = new DatabaseSync(':memory:');
  const disk = new Map<string, number>();
  const faults = new Set<string>();
  const text = new Map<string, string>();
  const fs = {
    makeDirectoryAsync: async () => {},
    getInfoAsync: async (uri: string) => disk.has(uri) ? { exists: true, size: disk.get(uri) } : { exists: false },
    moveAsync: async ({ from, to }: { from: string; to: string }) => {
      if (faults.has(from) || !disk.has(from)) throw new Error('injected move failure');
      disk.set(to, disk.get(from)!); disk.delete(from);
    },
    deleteAsync: async (uri: string) => {
      if (faults.has(uri)) throw new Error('injected unlink failure');
      disk.delete(uri);
    },
    readAsStringAsync: async (uri: string) => text.get(uri) ?? '',
  };
  const sqlite = { openDatabaseAsync: async () => ({
    closeAsync: async () => {},
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, args: any[] = []) => db.prepare(sql).run(...args),
    getAllAsync: async (sql: string, args: any[] = []) => db.prepare(sql).all(...args),
    getFirstAsync: async (sql: string, args: any[] = []) => db.prepare(sql).get(...args) ?? null,
    withTransactionAsync: async (operation: () => Promise<void>) => {
      db.exec('BEGIN');
      try { await operation(); db.exec('COMMIT'); }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  }) };
  const imports: Record<string, unknown> = { './downloadFiles': downloadFiles, 'expo-file-system/legacy': fs, 'expo-sqlite': sqlite,
    './navidromeRemap': remap, './perfLog': { timed: (_name: string, work: () => unknown) => work() } };
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/downloadsDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (name: string) => { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } });
  return { db, exports, disk, faults, text };
}

test('SQLite repair preserves original audio/cover references, and revocation rolls back every row', async () => {
  const { exports, db } = catalog(), dir = 'file:///downloads/';
  await exports.addToCatalog(dir, { songs: before, albums: [{ ...old, coverUri: 'file:///cover',
    trackCovers: { 'old-1': 'file:///track-cover' } }] });
  const move = planStaleAlbum(old, before, fresh, after, files);
  assert.ok(move && move !== 'duplicate');
  let checks = 0;
  await assert.rejects(exports.relocateDownloadedAlbum(dir, move, () => ++checks < 4), /owner changed/);
  assert.deepEqual(db.prepare('SELECT id FROM songs ORDER BY id').all().map((row: any) => row.id), ['old-1', 'old-2']);
  assert.equal(await exports.relocateDownloadedAlbum(dir, move, () => true), true);
  const rows = db.prepare('SELECT id, album_id, local_uri, legacy_id FROM songs ORDER BY id').all();
  assert.deepEqual(rows.map((row: any) => Array.from(Object.values(row))), [['new-1', 'a-new', files['old-1'], 'old-1'], ['new-2', 'a-new', files['old-2'], 'old-2']]);
  const album = (await exports.albumsByIds(dir, [fresh.id]))[0];
  assert.equal(album.coverUri, 'file:///cover');
  assert.equal(album.trackCovers['new-1'], 'file:///track-cover');
});

test('unfinished download batches and manual pause survive catalog reopening, while cancellation preserves audio rows', async () => {
  const { exports, db } = catalog(), dir = 'file:///downloads/';
  await exports.addToCatalog(dir, { songs: before, albums: [old] });
  const job = { key: 'album:old', songs: after, albums: [fresh] };
  await exports.savePendingDownload(dir, job, () => true);
  await exports.savePendingDownload(dir, { ...job, key: 'revoked' }, () => false);
  await exports.setPendingDownloadsPaused(dir, true, () => true);
  await exports.closeCatalog(dir);
  const parsed = await exports.pendingDownloads(dir);
  assert.equal(parsed.paused, true);
  assert.deepEqual(Array.from(parsed.jobs, (item: typeof job) => item.key), ['album:old']);
  await exports.removePendingDownload(dir, null);
  assert.equal((await exports.pendingDownloads(dir)).jobs.length, 0);
  assert.equal((await exports.pendingDownloads(dir)).paused, false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM songs').get().n, before.length);
});

test('a download collision or added song between lookup and commit cannot split an album', async () => {
  for (const extra of [{ ...before[0], id: 'new-2', albumId: fresh.id }, { ...before[1], id: 'added-later', track: 3 }]) {
    const { exports, db } = catalog(), dir = 'file:///downloads/';
    await exports.addToCatalog(dir, { songs: [...before, extra], albums: [old] });
    const move = planStaleAlbum(old, before, fresh, after, files);
    assert.equal(await exports.relocateDownloadedAlbum(dir, move, () => true), false);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM songs').get().n, 3);
    assert.equal((await exports.albumsByIds(dir, [old.id])).length, 1);
  }
});

test('whole-library preview is inert before confirmation, resumes exactly one page at a time and cancels without removing music', async () => {
  const { exports: db, db: sql } = catalog(), dir = 'file:///downloads/';
  const current = () => true;
  const plan = { token: 'new', total: 2, completed: 0 };
  await db.stageLibraryPage(dir, 'abandoned', 0, after, current);
  await db.stageLibraryPage(dir, plan.token, 0, [after[0]], current);
  await db.stageLibraryPage(dir, plan.token, 1, [after[1]], current);
  assert.equal((await db.pendingDownloads(dir)).library, undefined);
  assert.equal(await db.confirmLibrary(dir, plan, () => false), false);
  assert.equal(await db.confirmLibrary(dir, { ...plan, total: 3 }, current), false);
  assert.equal(await db.confirmLibrary(dir, plan, current), true);
  await db.discardLibraryPreview(dir, plan.token);
  assert.equal((await db.pendingDownloads(dir)).jobs.length, 0);
  assert.equal((await db.nextLibraryPage(dir, plan.token)).songs[0].id, after[0].id);
  await db.finishLibraryPage(dir, { ...plan, completed: 1 }, 0, current);
  await db.closeCatalog(dir);
  assert.equal((await db.pendingDownloads(dir)).library.completed, 1);
  assert.equal((await db.nextLibraryPage(dir, plan.token)).songs[0].id, after[1].id);
  await db.finishLibraryPage(dir, { ...plan, completed: 2 }, 1, current);
  assert.equal((await db.pendingDownloads(dir)).library, undefined);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM library_download_pages').get().n, 0);
  await db.stageLibraryPage(dir, plan.token, 0, after, current);
  await db.confirmLibrary(dir, plan, current);
  await db.addToCatalog(dir, { songs: before });
  await db.removePendingDownload(dir, null);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM library_download_pages').get().n, 0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM songs').get().n, 2);
});

test('unavailable songs stay retryable without blocking later whole-library pages', async () => {
  const { exports: db } = catalog(), dir = 'file:///downloads/';
  const current = () => true;
  const plan = { token: 'partial', total: 3, completed: 0 };
  await db.stageLibraryPage(dir, plan.token, 0, after, current);
  await db.stageLibraryPage(dir, plan.token, 1, [{ ...after[0], id: 'later' }], current);
  await db.confirmLibrary(dir, plan, current);
  await db.finishLibraryPage(dir, { ...plan, completed: 1 }, 0, current, [after[1]]);
  assert.equal((await db.nextLibraryPage(dir, plan.token, 0)).songs[0].id, 'later');
  await db.finishLibraryPage(dir, { ...plan, completed: 2 }, 1, current);
  assert.equal(await db.nextLibraryPage(dir, plan.token, 1), undefined);
  await db.closeCatalog(dir);
  const retry = await db.nextLibraryPage(dir, plan.token);
  assert.equal(retry.songs.length, 1);
  assert.equal(retry.songs[0].id, after[1].id);
  assert.equal((await db.pendingDownloads(dir)).library.completed, 2);
});

test('the paused preview query includes only unfinished originals, never transcodes or publish intents', async () => {
  const { exports: api } = catalog(), dir = 'file:///downloads/A/';
  await api.rememberPart(dir, 'original', dir + 'files/a.queue-1.flac', true, () => true);
  await api.rememberPart(dir, 'transcode', dir + 'files/b.queue-2.mp3', false, () => true);
  const committing = dir + 'files/c.queue-3.wav';
  await api.rememberPart(dir, 'committing', committing, true, () => true);
  await api.prepareAudioPublish(dir, committing, { id: 'committing', title: 'Ready' });
  assert.deepEqual(Object.fromEntries(await api.resumableParts(dir)), { original: 'a.queue-1.flac' });
});

test('fresh catalogs opt into incremental auto-vacuum and an interrupted publish is replayed exactly once', async () => {
  for (const when of ['before-move', 'after-move', 'partial', 'blocked']) {
    const { exports: api, disk, db, faults } = catalog(), dir = 'file:///downloads/A/';
    const part = downloadFiles.audioPart(dir, 'abc', '999', 'flac');
    const final = downloadFiles.finalAudioPath(part);
    assert.equal(api.openedDownloadDb(dir), undefined);
    await api.rememberPart(dir, 'track', part, true, () => true);
    assert.equal(db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 2);
    assert.ok(api.openedDownloadDb(dir));
    assert.equal(await api.savedPart(dir, 'track'), 'abc.queue-999.flac');
    await api.prepareAudioPublish(dir, part, { id: 'track', title: 'Track', localUri: final, dlBytes: 123 });
    assert.equal(await api.savedPart(dir, 'track'), undefined);
    disk.set(when === 'after-move' ? final : part, when === 'partial' ? 100 : 123);
    disk.set(downloadFiles.lyricsOf(part), 12);
    if (when === 'blocked') faults.add(part);
    await api.closeCatalog(dir);
    assert.equal(api.openedDownloadDb(dir), undefined);
    const entries = await api.downloadedFiles(dir);
    if (when === 'partial') {
      assert.equal(entries.track, undefined); assert.equal(disk.get(part), 100); continue;
    }
    if (when === 'blocked') {
      assert.equal(entries.track, undefined);
      assert.equal((await api.fileActivity(dir)).protectedNames.size, 1);
      faults.clear();
    } else assert.equal(entries.track, final);
    await api.closeCatalog(dir);
    assert.equal((await api.downloadedFiles(dir)).track, final);
    assert.equal(disk.get(final), 123);
    assert.equal(disk.get(downloadFiles.lyricsOf(final)), 12);
    assert.equal((await api.fileActivity(dir)).protectedNames.size, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM songs').get().n, 1);
  }
});

test('a failed removal rolls back its file jobs, and a failed unlink is retried after reopen without touching external files', async () => {
  const { exports: api, disk, db, faults } = catalog(), dir = 'file:///downloads/A/';
  const uri = dir + 'files/abc.flac', foreign = 'file:///downloads/B/files/abc.flac';
  const lrc = downloadFiles.lyricsOf(uri);
  for (const path of [uri, foreign, lrc]) disk.set(path, 100);
  await api.addToCatalog(dir, { songs: [
    { id: 'local', title: 'Local', localUri: uri }, { id: 'foreign', title: 'Foreign', localUri: foreign },
  ] });
  await assert.rejects(api.removeFromCatalog(dir, ['local'], new Set(), { local: 'different' }), /changed/);
  assert.equal((await api.downloadedFiles(dir)).local, uri);
  db.exec("CREATE TRIGGER broken BEFORE INSERT ON download_deletes BEGIN SELECT RAISE(ABORT,'full'); END;");
  await assert.rejects(api.removeFromCatalog(dir, ['local']), /full/);
  assert.equal((await api.downloadedFiles(dir)).local, uri);
  assert.equal((await api.fileActivity(dir)).pendingDeletes, 0);
  db.exec('DROP TRIGGER broken');
  await api.removeFromCatalog(dir, ['local', 'foreign']);
  assert.equal((await api.fileActivity(dir)).pendingDeletes, 2);
  faults.add(uri);
  assert.equal(await api.retryFileDeletes(dir, () => true), 1);
  assert.ok(disk.has(uri) && disk.has(foreign) && !disk.has(lrc));
  await api.closeCatalog(dir);
  assert.equal((await api.fileActivity(dir)).pendingDeletes, 1);
  await assert.rejects(api.retryFileDeletes(dir, () => false), /owner changed/);
  faults.clear();
  assert.equal(await api.retryFileDeletes(dir, () => true), 0);
  assert.equal((await api.fileActivity(dir)).pendingDeletes, 0);
  assert.deepEqual([...disk.keys()], [foreign]);
});

test('a lyric-only retry and a shared cover cannot remove another download’s resources', async () => {
  const { exports: api, disk, faults } = catalog(), dir = 'file:///downloads/A/';
  const audio = dir + 'files/one.flac', lyric = downloadFiles.lyricsOf(audio), cover = dir + 'covers/track_one.jpg';
  for (const path of [audio, lyric, cover]) disk.set(path, 100);
  await api.addToCatalog(dir, { songs: [
    { id: 'one', title: 'One', albumId: 'aa', localUri: audio },
    { id: 'two', title: 'Two', albumId: 'bb', localUri: dir + 'files/two.mp3' },
  ], albums: [{ id: 'aa', name: 'Album', coverUri: cover }, { id: 'bb', name: 'Other', trackCovers: { two: cover } }] });
  await api.removeFromCatalog(dir, ['one']);
  faults.add(lyric);
  assert.equal(await api.retryFileDeletes(dir, () => true), 1);
  assert.ok(disk.has(cover));
  await api.addToCatalog(dir, { songs: [{ id: 'one', title: 'Replacement', localUri: dir + 'files/one.mp3' }] });
  faults.clear();
  assert.equal(await api.retryFileDeletes(dir, () => true), 0);
  assert.ok(disk.has(lyric));
});

test('legacy catalog migration cannot deadlock a pending write or resurrect cleared downloads on a failed backup move', async () => {
  const { exports: api, disk, text, faults } = catalog(), dir = 'file:///downloads/A/';
  const legacy = dir + 'catalog.json';
  disk.set(legacy, 100);
  text.set(legacy, '{broken');
  await assert.rejects(api.downloadedFiles(dir), /Legacy/);
  text.set(legacy, JSON.stringify({ songs: before }));
  faults.add(legacy);
  await api.removePendingDownload(dir, null);
  assert.equal((await api.downloadedFiles(dir))['old-1'], before[0].localUri);
  await api.removeFromCatalog(dir, before.map(song => song.id));
  await api.closeCatalog(dir);
  assert.equal(Object.keys(await api.downloadedFiles(dir)).length, 0);
  assert.ok(disk.has(legacy));
});

test('an unchanged album can retain other tracks on a proven single-file move and journal the affected song', async () => {
  const { exports: api, db } = catalog(), dir = 'file:///downloads/';
  const source = { ...before[0], isrc: ['USABC0123456'] }, next = { ...source, id: 'moved' };
  await api.addToCatalog(dir, { songs: [source, before[1]], albums: [old] });
  assert.equal(planStaleAlbum(old, [source], old, [{ ...next, isrc: ['GBABC0123456'] }], files), undefined);
  assert.equal(planStaleAlbum(old, [source], old, [{ ...next, isrc: undefined }], files), undefined);
  const move = planStaleAlbum(old, [source], old, [next], files);
  assert.ok(move && move !== 'duplicate');
  assert.ok(await api.relocateDownloadedAlbum(dir, move, () => true));
  const pending = await api.pendingDownloadRelinks(dir);
  assert.equal(pending.length, 1); assert.equal(pending[0].from, 'old-1'); assert.equal(pending[0].song.id, 'moved');
  assert.deepEqual(db.prepare('SELECT id FROM songs ORDER BY id').all().map((row: any) => row.id), ['moved', 'old-2']);
  await assert.rejects(api.finishDownloadRelinks(dir, pending, () => false));
  await api.finishDownloadRelinks(dir, pending, () => true);
  assert.equal((await api.pendingDownloadRelinks(dir)).length, 0);
});
