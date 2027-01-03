import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'zustand/vanilla';
import * as localPaths from '../src/lib/localPaths';
import { createLocalRefreshScheduler } from '../src/lib/localRefreshScheduler';
import { byFolderName } from '../src/lib/librarySort';
import { albumEditionSearchText } from '../src/lib/albumEdition';
const turn = () => new Promise<void>((r) => setImmediate(r));
function deferred() { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; }
function sqlHarness() {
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
    'react-native': { Platform: { OS: 'android' } }, './mediaCacheDb': { mediaCacheDatabase: async () => adapter },
  };
  const api: Record<string, any> = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/localPlaylistDb.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: api, require: (id: string) => imports[id] });
  return { api, sqlite };
}

function harness(sql?: ReturnType<typeof sqlHarness>) {
  const source = { mode: 'folder', uris: ['file:///Music'] };
  const auth = createStore<any>(() => ({ auth: null, offline: true, offlineSource: source }));
  const storage = new Map<string, string>(), files = new Map([['file:///Music/A/list.m3u', '01.mp3'], ['file:///Music/B/list.m3u', '01.mp3']]);
  const songs: { id: string; title: string; uri: string; localUri: string; track?: number }[] = [
    { id: 'a', title: 'A', uri: 'file:///Music/A/01.mp3', localUri: 'file:///Music/A/01.mp3' },
    { id: 'b', title: 'B', uri: 'file:///Music/B/01.mp3', localUri: 'file:///Music/B/01.mp3' },
  ];
  let gate: Promise<void> | undefined, entered = false;
  const hashKey = (text: string) => Array.from(text).reduce((value, c) => Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36);
  const followed: string[] = [];
  const follow = (kind: string) => async (scope: string, ids: Map<string, string>, current: () => boolean) => {
    assert.ok(current());
    for (const [from, to] of ids) followed.push([kind, scope, from, to].join('/'));
  };
  const mocks: Record<string, any> = {
    'expo-file-system/legacy': { documentDirectory: 'file:///app/', readAsStringAsync: async (uri: string) => { entered = true; await gate; return files.get(uri) ?? ''; } },
    '@/i18n': { tg: (text: string) => text }, '@/store/auth': { useAuthStore: auth, profileScopeId: () => auth.getState().auth?.username ?? 'local' },
    '@/store/playCounts': { relinkLocalPlayCounts: follow('counts') }, '@/store/lyricOffsets': { relinkLyricOffsets: follow('offsets') }, '@/store/playHistory': {}, '@/lib/query': { queryClient: { invalidateQueries: async () => {} } },
    '@/lib/librarySort': { byFolderName },
    '@/lib/storage': { getItem: async (key: string) => storage.get(key) ?? null, setItem: async (key: string, value: string) => { storage.set(key, value); }, setItemStrict: async (key: string, value: string) => { storage.set(key, value); } },
    '@/store/downloads': {}, './downloadsDb': {},
    './lyricLibraryDb': { relinkSelectedLyrics: async () => {} }, './lyricDocuments': { lyricRecordingKey: () => 'no-lyrics' },
    './localCustomizations': { customizationScope: () => ({}), captureCustomizationOwner: () => () => true, readLocalCustomization: async () => undefined },
    './localDb': { pendingLocalRelinks: async () => [], songUris: async () => songs, songsByIds: async (_src: unknown, ids: string[]) => new Map(songs.filter((s) => ids.includes(s.id)).map((s) => [s.id, s])) },
    './localLibrary': { hashKey, folderSetKey: (uris: string[]) => uris.join('|'), ensureScanned: async () => ({ src: { name: 'music' }, scanned: false }),
      refreshSource: async () => false, localPlaylistFiles: () => [...files.keys()],
      writeTextToFolder: async (dir: string, name: string, _mime: string, text: string) => { const uri = dir + '/' + name; files.set(uri, text); return uri; } },
    './localPaths': localPaths, './localPlaylistDb': sql?.api ?? { nativePlaylists: false }, './localRefreshScheduler': { createLocalRefreshScheduler },
    './albumEdition': { albumEditionSearchText },
  };
  const exports: any = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/localQueries.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: (name: string) => { assert.ok(name in mocks, `Unexpected ${name}`); return mocks[name]; }, setTimeout, clearTimeout });
  return { api: exports, auth, storage, files, songs, followed, hashKey, entered: () => entered, block: (value?: Promise<void>) => { gate = value; } };
}

test('identical relative M3U bodies from different folders resolve independently', async () => {
  const h = harness(); await h.api.refreshLocal(true);
  const lists: Map<string, string[]> = await h.api.playlistTracklists();
  assert.equal(lists.size, 2); assert.deepEqual([...lists.values()].map((ids) => [...ids]).sort(), [['a'], ['b']]);
  await h.api.refreshLocal(true); assert.equal((await h.api.playlistTracklists()).size, 2);
});

test('automatic M3U import and concurrent user changes share a persistence queue without losing unrelated edits', async () => {
  const h = harness(), playlist = await h.api.createPlaylist('Manual'); await h.api.addToPlaylist(playlist, 'a');
  const gate = deferred(); h.block(gate.promise);
  const importing = h.api.refreshLocal(true); while (!h.entered()) await turn();
  const adding = h.api.addToPlaylist(playlist, 'b'), creating = h.api.createPlaylist('New');
  gate.resolve(); await Promise.all([importing, adding, creating]);
  const lists: Map<string, string[]> = await h.api.playlistTracklists();
  assert.equal(lists.size, 4); assert.deepEqual([...lists.get(playlist)!], ['a', 'b']);
});

test('local to server transition during M3U reading cannot create playlists in either replacement profile or old cache', async () => {
  const h = harness(), gate = deferred(); h.block(gate.promise);
  const importing = h.api.refreshLocal(true); while (!h.entered()) await turn();
  h.auth.setState({ auth: { username: 'server' }, offline: false }); gate.resolve();
  assert.equal(await importing, false);
  assert.equal([...h.storage.keys()].some((key) => key.startsWith('resonus.localPlaylists')), false);
  h.auth.setState({ auth: null, offline: true }); h.block();
  await h.api.refreshLocal(true); assert.equal((await h.api.playlistTracklists()).size, 2);
});

test('an exported local playlist is remembered so a later folder check does not create an automatic duplicate', async () => {
  const h = harness(); h.files.clear(); const id = await h.api.createPlaylist('Manual'); await h.api.addToPlaylist(id, 'a');
  await h.api.exportPlaylistFile(id, 'file:///Music/Exports'); await h.api.refreshLocal(true);
  assert.equal((await h.api.playlistTracklists()).size, 1);
});

test('native playlists migrate exactly once, preserve holes and duplicates, and rollback on interrupted changes', async () => {
  const sql = sqlHarness(), h = harness(sql);
  const old = 'resonus.localPlaylists.' + h.hashKey('local');
  const ids = Array.from({ length: 1512 }, (_, i) => i % 2 === 0 ? 'a' : 'missing-' + i);
  const raw = JSON.stringify([{ id: 'legacy', name: 'Local', createdAt: 555, songIds: ids }]);
  h.storage.set(old, raw);
  const lists = await h.api.playlistTracklists();
  assert.deepEqual([...lists.get('legacy')], ids);
  sql.sqlite.exec("CREATE TRIGGER broken BEFORE UPDATE OF song_id ON personal_tracks BEGIN SELECT RAISE(ABORT,'full'); END;");
  await assert.rejects(h.api.reorderPlaylist('legacy', ['b']), /full/);
  assert.deepEqual([...(await h.api.playlistTracklists()).get('legacy')], ids);
  sql.sqlite.exec('DROP TRIGGER broken');
  await h.api.reorderPlaylist('legacy', ['b', 'a', 'a']);
  assert.deepEqual([...(await harness(sql).api.playlistTracklists()).get('legacy')], ['b', 'a', 'a']);
  assert.equal(h.storage.get(old), raw);
  sql.sqlite.close();
});

test('native M3U import retries missing positions without overwriting user edits or resurrecting deleted lists', async () => {
  const sql = sqlHarness(), h = harness(sql), uri = 'file:///Music/A/list.m3u';
  const id = 'lp_m3u_' + h.hashKey(uri);
  const tracks = async () => [...(await h.api.playlistTracklists()).get(id)];
  h.files.set(uri, '01.mp3\n02.mp3\n01.mp3');
  h.songs.push({ id: 'other', title: 'other', uri: 'file:///Music/B/02.mp3', localUri: 'file:///Music/B/02.mp3' });
  await h.api.refreshLocal(true);
  assert.deepEqual(await tracks(), ['a', 'a']);
  h.songs.push({ id: 'c', title: 'C', uri: 'file:///Music/A/02.mp3', localUri: 'file:///Music/A/02.mp3' });
  await h.api.refreshLocal(true);
  assert.deepEqual(await tracks(), ['a', 'c', 'a']);
  h.files.set(uri, '01.mp3\nmissing.mp3');
  await h.api.refreshLocal(true);
  assert.deepEqual(await tracks(), ['a', 'c', 'a']);
  await h.api.reorderPlaylist(id, ['c', 'a']);
  h.files.set(uri, '02.mp3');
  await h.api.refreshLocal(true);
  assert.deepEqual(await tracks(), ['c', 'a']);
  await h.api.deletePlaylist(id);
  h.files.set(uri, '01.mp3');
  await h.api.refreshLocal(true);
  assert.equal((await h.api.playlistTracklists()).has(id), false);
  sql.sqlite.close();
});

test('owned moves carry duplicate memberships and favorites precisely once, and reject a revoked account', async () => {
  const sql = sqlHarness(), h = harness(sql), id = await h.api.createPlaylist('Mine');
  await h.api.reorderPlaylist(id, ['a', 'b', 'a']);
  await Promise.all([h.api.starLocal('a'), h.api.starLocal('bb', 'album')]);
  const moves = [{ from: 'a', song: { id: 'new', title: 'Same' } }];
  await assert.rejects(h.api.reconnectPersonalSongs(moves, () => false), /profile/);
  for (let i = 0; i < 2; i++) await h.api.reconnectPersonalSongs(moves, () => true);
  assert.deepEqual(h.followed, ['counts/local/a/new','offsets/local/a/new','counts/local/a/new','offsets/local/a/new']);
  assert.deepEqual([...(await h.api.playlistTracklists()).get(id)], ['new', 'b', 'new']);
  assert.deepEqual(JSON.parse(h.storage.get('resonus.localFavorites.' + h.hashKey('local'))!), {
    songs: ['new'], albums: ['bb'], artists: [],
  });
  sql.sqlite.close();
});

test('migration retries after a storage read error and native append leaves all other positions untouched', async () => {
  const sql = sqlHarness(), h = harness(sql);
  const old = 'resonus.localPlaylists.' + h.hashKey('local');
  h.storage.set(old, '{bad');
  await assert.rejects(h.api.createPlaylist('Would replace the index'));
  assert.equal(sql.sqlite.prepare('SELECT count(*) n FROM personal_playlist_version').get()?.n, 0);
  h.storage.set(old, JSON.stringify([{ id: 'existing', name: 'Existing', createdAt: 123, songIds: ['a'] }]));
  await h.api.playlistTracklists();
  sql.sqlite.exec("CREATE TRIGGER detect BEFORE UPDATE ON personal_tracks BEGIN SELECT RAISE(ABORT,'rewritten'); END;");
  await Promise.all(['b', 'a', 'b'].map(id => h.api.addToPlaylist('existing', id)));
  assert.deepEqual([...(await h.api.playlistTracklists()).get('existing')], ['a', 'b', 'a', 'b']);
  sql.sqlite.close();
});
