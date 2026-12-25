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
  const fs = { makeDirectoryAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) };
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
  const imports: Record<string, unknown> = { 'expo-file-system/legacy': fs, 'expo-sqlite': sqlite,
    './navidromeRemap': remap, './perfLog': { timed: (_name: string, work: () => unknown) => work() } };
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/downloadsDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (name: string) => { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } });
  return { db, exports };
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
