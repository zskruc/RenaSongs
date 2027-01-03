import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import * as index from '../../src/lib/catalog/playlistIndex';
import { canPrune } from '../../src/lib/catalog/readiness';

const executable = ts.transpileModule(readFileSync(new URL('../../src/lib/mirrorDb.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup() {
  const raw = new DatabaseSync(':memory:');
  const reads: string[] = [];
  const sqlite = {
    execAsync: async (sql: string) => raw.exec(sql),
    getAllAsync: async (sql: string, params: SQLInputValue[] = []) => {
      reads.push(sql); return raw.prepare(sql).all(...params);
    },
    getFirstAsync: async (sql: string, params: SQLInputValue[] = []) => {
      reads.push(sql); return raw.prepare(sql).get(...params) ?? null;
    },
    runAsync: async (sql: string, params: SQLInputValue[] = []) => raw.prepare(sql).run(...params),
    withTransactionAsync: async (action: () => Promise<void>) => {
      raw.exec('BEGIN'); try { await action(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; }
    },
    closeAsync: async () => {},
  };
  const imports: Record<string, unknown> = {
    'expo-file-system/legacy': { makeDirectoryAsync: async () => {}, getInfoAsync: async () => ({ exists: false }) },
    './catalog/playlistIndex': index, 'expo-sqlite': { openDatabaseAsync: async () => sqlite },
    './navidromeRemap': {}, './perfLog': { timed: (_n: string, fn: () => unknown) => fn() },
  };
  const db = {} as typeof import('../../src/lib/mirrorDb');
  runInNewContext(executable, { exports: db, require: (id: string) => imports[id], setTimeout });
  return { db, raw, reads };
}

const sample = (id: string, n: number) => ({
  playlist: { id, name: '🌙 早安🎧, "音乐"' },
  songs: Array.from({ length: n }, (_, i) => ({ id: 's' + (i % 23), title: i + ' 🎤 Dès 这首' })),
});

test('legacy mirror gains summary columns before indexes; backfill survives a restart and preserves the exact snapshot', async t => {
  const { db, raw } = setup(); t.after(() => raw.close());
  raw.exec('CREATE TABLE entries(kind TEXT,id TEXT,data TEXT,PRIMARY KEY(kind,id))');
  await db.mirrorDb('/', 'A');
  assert.equal(raw.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum, 0);
  const old = sample('old', 740), text = JSON.stringify(old);
  const put = raw.prepare("INSERT INTO entries(kind,id,data) VALUES ('playlist',?,?)");
  put.run('old', text); put.run('two', JSON.stringify(sample('two', 300)));
  const ids = await db.playlistSongIds('/', 'A');
  assert.deepEqual(ids.get('old'), old.songs.map(s => s.id));
  assert.equal(await db.backfillPlaylistIndex('/', 'A', () => false), 0);
  assert.equal(await db.backfillPlaylistIndex('/', 'A', () => true, 1), 1);
  await db.closeMirrorFor('A');
  assert.equal(await db.backfillPlaylistIndex('/', 'A', () => true), 1);
  assert.equal(await db.backfillPlaylistIndex('/', 'A', () => true), 0);
  assert.equal(raw.prepare("SELECT data FROM entries WHERE id='old'").get()?.data, text);
  assert.deepEqual(await db.playlistSongIds('/', 'A'), ids);
  assert.equal(JSON.stringify(await db.getPlaylistDetail('/', 'A', 'old')), text);
});

test('windowed snapshots preserve Unicode, order, repeated IDs and occurrence-specific tags, falling back on damage', async t => {
  const { db, raw, reads } = setup(); t.after(() => raw.close());
  for (const n of [257, 512, 700, 3300, 10001, 256, 1, 0]) {
    const row = sample('one', n); row.songs.reverse();
    await db.saveEntry('/', 'A', 'playlist', 'one', row);
    reads.length = 0;
    assert.equal(JSON.stringify(await db.getPlaylistDetail('/', 'A', 'one')), JSON.stringify(row));
    assert.equal(reads.filter(r => r.includes(' AS part')).length, n > 256 && n <= 3072 ? Math.ceil(n / 256) : 0);
    assert.deepEqual((await db.playlistSongIds('/', 'A')).get('one'), row.songs.map(s => s.id));
    if (n === 700) {
      let count = 0;
      assert.equal(await index.readPlaylistPages(await db.mirrorDb('/', 'A'), 'one', () => ++count < 4), undefined);
      raw.exec("UPDATE playlist_windows SET bounds='bad'");
      assert.equal(JSON.stringify(await db.getPlaylistDetail('/', 'A', 'one')), JSON.stringify(row));
    }
  }
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM playlist_windows').get()?.n, 0);
  assert.equal(raw.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum, 2);
});

test('only changed memberships are read; a rollback or log wrap cannot poison the cursor', async t => {
  const { db, raw, reads } = setup(); t.after(() => raw.close());
  for (const id of ['one', 'two']) await db.saveEntry('/', 'A', 'playlist', id, sample(id, 260));
  const before = await db.playlistSongIds('/', 'A');
  const changed = sample('one', 5); changed.songs.reverse();
  await db.saveEntry('/', 'A', 'playlist', 'one', changed);
  reads.length = 0;
  const after = await db.playlistSongIds('/', 'A');
  assert.ok(reads.some(sql => sql.includes('id IN (?)')));
  assert.equal(after.get('two'), before.get('two'));
  assert.equal(before.get('one')?.length, 260);
  assert.deepEqual(after.get('one'), changed.songs.map(s => s.id));
  raw.exec("BEGIN; DELETE FROM entries; ROLLBACK;");
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM playlist_changes').get()?.n, 3);
  raw.exec("DELETE FROM entries WHERE id='two'");
  const change = raw.prepare("UPDATE entries SET song_ids=song_ids WHERE id='one'");
  for (let i = 0; i < 520; i++) change.run();
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM playlist_changes').get()?.n, 512);
  await db.saveEntry('/', 'A', 'playlist', 'three', sample('three', 2));
  assert.deepEqual([...(await db.playlistSongIds('/', 'A')).keys()].sort(), ['one', 'three']);
  db.releaseMirrorMemory();
  assert.equal((await db.playlistSongIds('/', 'A')).size, 2);
});

test('prune never treats failed hydration, a changed owner or an unknown album as permission to delete', async t => {
  const { db, raw } = setup(); t.after(() => raw.close());
  await db.mirrorDb('/', 'A');
  const put = raw.prepare("INSERT INTO entries(kind,id,data,starred,song_ids) VALUES('album',?,'{}',?,?)");
  put.run('saved', 0, '["on-disk"]'); put.run('bad', 0, 'bad'); put.run('favorite', 1, '[]'); put.run('unused', 0, '["x"]');
  const snapshot = { files: { 'on-disk': 'audio' }, hydrated: true, catalogReady: true };
  for (const live of [{ ...snapshot, catalogReady: false }, { ...snapshot, files: {} }, { ...snapshot, hydrated: false }]) {
    await db.pruneAlbums('/', 'A', () => false, () => canPrune(snapshot, live));
    assert.equal((await db.albumIds('/', 'A')).size, 4);
  }
  let still = true;
  await db.pruneAlbums('/', 'A', () => { still = false; return false; }, () => still);
  assert.equal((await db.albumIds('/', 'A')).size, 4);
  await db.pruneAlbums('/', 'A', a => a.songIds.includes('on-disk'), () => canPrune(snapshot, snapshot));
  assert.deepEqual([...(await db.albumIds('/', 'A'))].sort(), ['bad', 'favorite', 'saved']);
});

test('broken legacy rows cannot hide healthy playlists or block the next backfill', async t => {
  const { db, raw } = setup(); t.after(() => raw.close());
  await db.mirrorDb('/', 'A');
  const put = raw.prepare("INSERT INTO entries(kind,id,data) VALUES ('playlist',?,?)");
  for (const [id, data] of Object.entries({ a: '{', b: '{"playlist":{"id":"b"}}',
    c: '{"playlist":{"id":"c"},"songs":["broken"]}', d: '{"playlist":{"id":"d"},"songs":[null]}' })) put.run(id, data);
  put.run('valid', JSON.stringify(sample('valid', 300)));
  assert.deepEqual([...(await db.playlistSongIds('/', 'A')).keys()], ['valid']);
  assert.equal(await db.backfillPlaylistIndex('/', 'A', () => true, 4), 0);
  assert.equal(await db.backfillPlaylistIndex('/', 'A', () => true, 4), 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM entries').get()?.n, 5);
  await db.saveEntry('/', 'A', 'playlist', 'c', sample('c', 32));
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM playlist_unreadable').get()?.n, 3);
  assert.equal((await db.playlistSongIds('/', 'A')).get('c')?.length, 32);
});

test('a concurrent rollback cannot leak uncommitted IDs or a partially replaced detail between pages', async t => {
  const { db, raw } = setup(); t.after(() => raw.close());
  const old = sample('test', 520), next = sample('test', 520);
  next.songs.reverse();
  await db.saveEntry('/', 'A', 'playlist', 'test', old);
  const sqlite = await db.mirrorDb('/', 'A');
  let enter!: () => void, release!: () => void;
  const uncommitted = new Promise<void>(resolve => { enter = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  sqlite.withTransactionAsync = async (action: () => Promise<void>) => {
    raw.exec('BEGIN'); await action(); enter(); await blocked; raw.exec('ROLLBACK'); throw new Error('conflict');
  };
  const failed = assert.rejects(db.saveEntry('/', 'A', 'playlist', 'test', next), /conflict/);
  await uncommitted;
  const ids = db.playlistSongIds('/', 'A');
  const detail = db.getPlaylistDetail('/', 'A', 'test');
  await new Promise(resolve => setImmediate(resolve));
  release(); await failed;
  assert.equal(JSON.stringify(await detail), JSON.stringify(old));
  assert.deepEqual((await ids).get('test'), old.songs.map(song => song.id));
});

test('card counts read the compact index without loading tracklists, preserve duplicates and ignore malformed rows', async t => {
  const { db, raw, reads } = setup(); t.after(() => raw.close());
  assert.equal((await db.storedPlaylistCounts('/', 'A')).length, 0, 'no early legacy database creation');
  assert.equal(db.openedMirrorDb('A'), undefined);
  for (const [id, count] of [['long', 2475], ['short', 42], ['corrupt', 4]] as const) {
    const row = sample(id, count);
    await db.saveEntry('/', 'A', 'playlist', id, { ...row, playlist: { ...row.playlist, changed: 'v1', songCount: count + 1 } });
  }
  await db.saveEntry('/', 'A', 'playlist', 'unknown', sample('unknown', 257));
  raw.exec("UPDATE entries SET song_ids='bad' WHERE id='corrupt'");
  reads.length = 0;
  const labels = await db.storedPlaylistCounts('/', 'A');
  assert.equal(labels.find(item => item.id === 'long')?.count, 2475, 'counts all positions, not just 23 unique IDs');
  assert.equal(labels.find(item => item.id === 'short')?.count, 42);
  assert.equal(labels.find(item => item.id === 'unknown'), undefined);
  assert.equal(labels.find(item => item.id === 'corrupt')?.count, 0);
  assert.equal(reads.length, 1);
  assert.doesNotMatch(reads[0], /\bdata\b/);
  assert.equal((await db.getPlaylistDetail('/', 'A', 'long'))?.playlist.songCount, 2476);
});

test('lightweight corrections commit before a delayed tracklist, survive reopen and cannot be overwritten by the old mirror', async t => {
  const { db, raw } = setup(); t.after(() => raw.close());
  const row = { id: 'list', changed: 'summary', count: 2475, signature: 'stable', checkedAt: Date.now() };
  await db.recordPlaylistCount('/', 'A', row, () => true);
  assert.equal((await db.storedPlaylistCounts('/', 'A'))[0]?.count, 2475);
  assert.equal((await db.storedPlaylistCounts('/', 'B')).length, 0, 'unseen profile');
  const old = sample('list', 2476);
  await db.saveEntry('/', 'A', 'playlist', 'list', { ...old, playlist: { ...old.playlist, changed: 'old' } });
  await db.closeMirrorFor('A'); await db.mirrorDb('/', 'A');
  await db.recordPlaylistCount('/', 'A', { ...row, count: 1 }, () => false);
  const rows = await db.storedPlaylistCounts('/', 'A');
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0] }, { ...row, header: null });
  assert.equal((await db.getPlaylistDetail('/', 'A', 'list'))?.songs.length, 2476);
  await db.recordPlaylistCount('/', 'A', { ...row, count: 2476 }, () => true);
  assert.equal((await db.storedPlaylistCounts('/', 'A'))[0]?.count, 2476);
  await db.dropEntry('/', 'A', 'playlist', 'list');
  assert.equal((await db.storedPlaylistCounts('/', 'A')).length, 0);
});
