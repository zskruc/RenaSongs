import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as paths from '../src/lib/localPaths';
import * as plan from '../src/lib/localScanPlan';

const source = { dir: 'local', name: 'music' };
const track = (id: string, localUri: string, number = 1) => ({ id, title: id, localUri, track: number, albumId: 'album' });

function harness() {
  const sqlite = new DatabaseSync(':memory:');
  const transaction = async (work: () => Promise<void>) => {
    sqlite.exec('BEGIN');
    try { await work(); sqlite.exec('COMMIT'); }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  };
  const adapter = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    getAllAsync: async (sql: string, values = []) => sqlite.prepare(sql).all(...values),
    getFirstAsync: async (sql: string, values = []) => sqlite.prepare(sql).get(...values),
    runAsync: async (sql: string, values = []) => sqlite.prepare(sql).run(...values),
    withTransactionAsync: transaction,
    withExclusiveTransactionAsync: (work: (tx: unknown) => Promise<void>) => transaction(() => work(adapter)),
  };
  const imports: Record<string, unknown> = {
    'expo-sqlite': { openDatabaseAsync: async () => adapter },
    './albumEdition': { albumEditionSearchText: (name: string) => name },
    './localPaths': paths,
    './localScanPlan': plan,
    './perfLog': { timed: (_label: string, work: () => unknown) => work() },
  };
  const module: typeof import('../src/lib/localDb') = {} as typeof import('../src/lib/localDb');
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/localDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: module, require: (id: string) => imports[id] });
  return { db: module, sqlite };
}

test('legacy catalog indexes each path, preserves natural order and paginates folders before songs', async () => {
  const { db, sqlite } = harness();
  sqlite.exec(`CREATE TABLE songs(id TEXT PRIMARY KEY NOT NULL, album_id TEXT, artist_key TEXT, title TEXT,
    artist TEXT, disc INTEGER, track INTEGER, added_at INTEGER, data TEXT NOT NULL)`);
  const insert = sqlite.prepare('INSERT INTO songs(id, album_id, title, track, data) VALUES (?,?,?,?,?)');
  const songs = [
    track('later', 'file:///Music/later.flac', 3), track('earlier', 'file:///Music/earlier.flac', 1),
    track('b1', 'file:///Music/Disc%2010/b1.flac'), track('a1', 'file:///Music/Disc%202/a1.flac'),
    ...Array.from({ length: 805 }, (_, index) => track(`extra${index}`, `file:///Music/Disc%202/Sub/${index}.flac`)),
  ];
  const initialVacuum = sqlite.prepare('PRAGMA auto_vacuum').get()!.auto_vacuum;
  for (const song of songs) insert.run(song.id, song.albumId, song.title, song.track, JSON.stringify(song));
  assert.equal(await db.folderRoot(source), '/Music');
  assert.equal(sqlite.prepare('PRAGMA auto_vacuum').get()!.auto_vacuum, initialVacuum);
  const first = await db.localFolderPage(source, '/Music', 0, 2);
  assert.deepEqual(Array.from(first.dirs, (dir) => dir.name), ['Disc 2', 'Disc 10']);
  assert.equal(first.songs.length, 0);
  assert.equal(first.nextOffset, 2);
  const second = await db.localFolderPage(source, '/Music', 2, 2);
  assert.deepEqual(Array.from(second.songs, (song) => song.id), ['earlier', 'later']);
  assert.equal(second.nextOffset, undefined);
  assert.equal((await db.folderDescendantSongs(source, '/Music/Disc 2', 25, 800)).length, 6);
});

test('a replaced catalog publishes its new folder index and kept track order together', async () => {
  const { db } = harness();
  const uri = (name: string) => `content://provider/tree/primary%3AMusic/document/primary%3AMusic%2F${name}.flac`;
  await db.saveCatalog('local', 'music', { songs: [track('old', 'file:///Old/old.flac')], artists: [], albums: [] });
  assert.equal(await db.folderRoot(source), '/Old');
  await db.saveCatalog('local', 'music', { songs: [track('b', uri('B'), 2), track('a', uri('A'))], artists: [], albums: [] });
  assert.equal(await db.folderRoot(source), 'primary:Music');
  assert.equal((await db.folderSongs(source, '/Old')).length, 0);
  assert.deepEqual(Array.from(await db.folderSongs(source, 'primary:Music'), (song) => song.id), ['a', 'b']);
});

test('one insertion into a 5000-row catalog keeps existing rows, artist, album and folder index intact', async () => {
  const { db, sqlite } = harness();
  const songs = Array.from({ length: 5000 }, (_, i) => track(String(i), 'file:///Music/' + i + '.flac', i));
  const other = { artists: [{ id: 'a', name: 'Artist' }], albums: [{ id: 'album', name: 'Album' }] };
  assert.equal(db.openedLocalDatabases().length, 0);
  await db.saveCatalog('local', 'music', { songs, ...other });
  assert.equal(sqlite.prepare('PRAGMA auto_vacuum').get()!.auto_vacuum, 2);
  assert.equal(db.openedLocalDatabases().length, 1);
  const changes = () => Number(sqlite.prepare('SELECT total_changes() AS n').get()!.n);
  const start = changes();
  const next = [track('head', 'file:///Music/first.mp3'), ...songs];
  await db.saveCatalog('local', 'music', { songs: next, ...other }, () => true, new Map(songs.map(s => [s.id, s])));
  assert.equal(changes() - start, 1);
  assert.deepEqual(Array.from(await db.songsPage(source, 'server', 3, 0), s => s.id), ['head', '0', '1']);
  const before = changes();
  await db.saveCatalog('local', 'music', { songs: next, ...other });
  assert.equal(changes() - before, 0);
  const reloaded = (await db.loadCatalog('local', 'music'))!.songs;
  assert.equal(reloaded.length, 5001);
  assert.equal(reloaded[0].id, 'head');
  assert.equal(reloaded[5000].id, '4999');
  assert.equal((await db.songStamps(source)).size, 5001);
});

test('legacy SAF song ids resolve under another live permission, without crossing authorities', async () => {
  const { db } = harness();
  const current = 'content://provider/tree/Music/document/primary%3AMusic%2Fa.mp3';
  const alias = current.replace('/tree/Music/', '/tree/primary/');
  const miss = alias.replace('provider', 'another');
  await db.saveCatalog('local', 'music', { songs: [track('local:' + current, current)], artists: [], albums: [] });
  const found = await db.songsByIds(source, ['local:' + alias, 'local:' + miss]);
  assert.equal(found.size, 1);
  assert.equal(found.get('local:' + alias)?.localUri, current);
  assert.equal(found.get('local:' + alias)?.id, 'local:' + alias);
});

test('checkpoints omit embedded bytes and survive a cancelled transaction without changing published data', async () => {
  const { db, sqlite } = harness();
  const old = track('old', 'file:///Old/old.mp3');
  const song = { ...track('new', 'file:///New/new.mp3'), coverBase64: 'xxxx', coverMime: 'image/png' };
  await db.saveCatalog('local', 'music', { songs: [old], artists: [], albums: [] });
  await db.checkpointTags(source, [{ song, stamp: 'one' }], () => true);
  const resume = () => db.resumeTags(source, new Map([['new', 'one']]));
  const pending = (await resume()).get('new');
  assert.equal(pending?.hasCover, true);
  assert.equal(pending?.coverBase64, undefined);
  assert.equal((await db.resumeTags(source, new Map([['new', 'different']]))).size, 0);
  let checks = 0;
  const updated = { songs: [track('new', 'file:///New/new.mp3')], artists: [], albums: [] };
  await assert.rejects(db.saveCatalog('local', 'music', updated, () => ++checks === 1), /source changed/);
  assert.equal((await resume()).size, 1);
  assert.equal(await db.folderRoot(source), '/Old');
  assert.equal(sqlite.prepare('SELECT id FROM songs').get()!.id, 'old');
  await db.saveCatalog('local', 'music', updated);
  assert.equal((await resume()).size, 0);
  assert.equal(await db.folderRoot(source), '/New');
});

test('local catalog targets incomplete MP3 tags and ambiguous albums, with track order restarting on each disc', async () => {
  const { db } = harness();
  const songs = [
    { ...track('a', 'file:///single/a.MP3'), albumId: 'legacy' },
    { ...track('b', 'file:///single/b.mp3'), albumId: 'done', artist: 'Complete' },
    ...[1, 2, 1, 2].map((number, i) => ({ ...track('part-' + i, 'file:///disc/' + i + '.flac', number), artist: 'Artist' })),
  ];
  await db.saveCatalog('local', 'music', { songs, artists: [], albums: [] });
  assert.deepEqual([...await db.songsForTagUpgrade(source)].sort(), ['a', 'part-0', 'part-1', 'part-2', 'part-3']);
  const upgraded = songs.map((song, i) => ({ ...song, artist: 'Artist', discNumber: i < 4 ? 1 : 2 })).reverse();
  await db.saveCatalog('local', 'music', { songs: upgraded, artists: [], albums: [] });
  assert.equal((await db.songsForTagUpgrade(source)).size, 0);
  assert.deepEqual(Array.from(await db.albumSongs(source, 'album'), (song) => song.id), ['part-0', 'part-1', 'part-2', 'part-3']);
});

test('a unique renamed file journals a durable personal relink, but copies and partial identifiers are never guessed', async () => {
  const { db, sqlite } = harness();
  const old = { ...track('a', 'file:///Music/a.mp3'), title: 'Exact', artist: 'Singer', album: 'Album', addedAt: 999, localFileBytes: 12344 };
  const next = { ...old, id: 'b', localUri: 'file:///Music/b.mp3' };
  const previous = new Map([[old.id, old]]);
  assert.equal(plan.planLocalRenames(previous, [old, next]).length, 0);
  assert.equal(plan.planLocalRenames(previous, [next, { ...next, id: 'copy' }]).length, 0);
  assert.equal(plan.planLocalRenames(previous, [{ ...next, addedAt: 11 }]).length, 0);
  assert.equal(plan.planLocalRenames(previous, [{ ...next, album: '' }]).length, 0);
  await db.saveCatalog('local', 'music', { songs: [old], albums: [], artists: [] });
  await db.saveCatalog('local', 'music', { songs: [next], albums: [], artists: [] }, () => true, previous);
  const pending = await db.pendingLocalRelinks(source);
  assert.equal(pending.length, 1);
  assert.equal(pending[0].from, 'a');
  assert.equal(pending[0].song.id, 'b');
  await assert.rejects(db.finishLocalRelinks(source, pending, () => false));
  assert.equal((await db.pendingLocalRelinks(source)).length, 1);
  await db.finishLocalRelinks(source, pending, () => true);
  assert.equal((await db.pendingLocalRelinks(source)).length, 0);
  sqlite.close();
});
