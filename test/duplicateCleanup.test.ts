import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Song } from '../src/api/subsonic';
import * as selection from '../src/lib/duplicateSelection';
import { hashKey } from '../src/lib/hashKey';

const dir = 'file:///managed/a/';
const scope = { profile: 'one', source: 'downloads' };
function plan(index = 0, overrides: Partial<Song> = {}) {
  const title = 'Track ' + index;
  const copy = (id: string): Song => ({
    id, title, album: 'Home', artist: 'Band', duration: 76, dlBytes: 4096,
    localUri: dir + 'files/' + hashKey(id) + '.flac',
  });
  return selection.planCopies({
    id: String(index), title, artist: 'Band',
    songs: [copy('keep' + index), { ...copy('remove' + index), ...overrides }],
  }, 'quality', new Set());
}
const compile = (name: string) => ts.transpileModule(
  readFileSync(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
const cleanup = compile('duplicateCleanup'), hidden = compile('hiddenDuplicates');

// Run the actual coordinator, selection guards and SQLite visibility transactions.
// Only the app environment (stores, download catalogue, filesystem) is simulated.
function fixture(t: TestContext, plans = [plan()]) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const media = {
    execAsync: async (sql: string) => db.exec(sql),
    getAllAsync: async (sql: string, source: string) => db.prepare(sql).all(source),
    runAsync: async (sql: string, args: (string | number)[]) => db.prepare(sql).run(...args),
    withExclusiveTransactionAsync: async (work: (tx: unknown) => Promise<void>) => {
      db.exec('BEGIN');
      try { await work(media); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  const songs = plans.flatMap(group => group.songs);
  const catalogue = new Map(songs.map(song => [song.id, { ...song }]));
  const files = Object.fromEntries(songs.map(song => [song.id, song.localUri!]));
  const sizes = new Map(songs.map(song => [song.localUri!, song.dlBytes!]));
  const deletes: string[][] = [], invalidated: string[][] = [];
  const gates = {
    read: async () => {}, stat: async () => {}, remove: async (ids: string[]) => ids.length,
  };
  const device = { ...scope, dir: dir as string | null, disabled: [] as string[], playback: [] as Song[] };
  const downloads = {
    hydrated: true, libraryTask: null as object | null, files,
    queue: [] as { song: Song; status: string }[],
    deleteSongs: async (ids: string[]) => { deletes.push([...ids]); return gates.remove(ids); },
  };
  const modules: Record<string, unknown> = {
    './hashKey': { hashKey }, './duplicateSelection': selection,
    './query': { queryClient: { invalidateQueries: async ({ queryKey }: { queryKey: string[] }) => invalidated.push([...queryKey]) } },
    './mediaCacheDb': { mediaCacheDatabase: async (profile: string) => {
      assert.equal(profile, hashKey(scope.profile));
      return media;
    } },
    './localCustomizations': {
      captureCustomizationOwner: (owner: typeof scope, extra = () => true) => () =>
        device.profile === owner.profile && device.source === owner.source && extra(),
    },
    '@/store/downloads': {
      useDownloads: { getState: () => downloads }, activeServerDir: () => device.dir,
      fileSize: async (uri: string) => { await gates.stat(); return sizes.get(uri) ?? 0; },
    },
    '@/store/player': { usePlayerStore: { getState: () => ({ queue: device.playback }) } },
    '@/store/libraries': { useLibraries: { getState: () => ({ disabled: device.disabled }) } },
    './downloadsDb': { songsByIds: async (directory: string, ids: string[]) => {
      assert.equal(directory, dir);
      await gates.read();
      return new Map(ids.filter(id => catalogue.has(id)).map(id => [id, catalogue.get(id)]));
    } },
  };
  function load<T extends object>(code: string): T {
    const api = {} as T;
    runInNewContext(code, {
      exports: api, AbortController, setTimeout, clearTimeout,
      require: (key: string) => { assert.ok(Object.hasOwn(modules, key), key); return modules[key]; },
    });
    return api;
  }
  const storage = load<typeof import('../src/lib/hiddenDuplicates')>(hidden);
  modules['./hiddenDuplicates'] = storage;
  const api = load<typeof import('../src/lib/duplicateCleanup')>(cleanup);
  const run = (mode: 'hide' | 'remove') => api.startCleanup(scope, { mode, plans });
  return { api, storage, plans, device, gates, files, sizes, downloads, catalogue, deletes, invalidated, run };
}

test('hiding is reversible, scoped to one library, persists no file URIs and never deletes media', async t => {
  const h = fixture(t);
  await h.run('hide');
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 1);
  const hidden = await h.storage.hiddenCopies(scope);
  assert.deepEqual([...hidden.keys()], ['remove0']);
  assert.equal(selection.isHiddenSong(h.plans[0].remove[0], hidden), true);
  assert.equal(JSON.stringify([...hidden.values()]).includes('file:'), false);
  h.device.source = 'local';
  assert.equal((await h.storage.hiddenCopies({ ...scope, source: 'local' })).size, 0);
  h.device.source = scope.source;
  await h.api.startCleanup(scope, { mode: 'restore', copies: [...hidden.values()] });
  assert.equal((await h.storage.hiddenCopies(scope)).size, 0);
  assert.deepEqual(h.invalidated, Array(2).fill(['hiddenCopies', hashKey(scope.profile), scope.source]));
  assert.equal(h.deletes.length, 0);
  h.api.dismissCleanup();
  assert.equal(h.api.cleanupSnapshot(), undefined);
});

test('mid-transaction cancellation rolls back every hidden copy and permits a new job', async t => {
  const h = fixture(t, Array.from({ length: 105 }, (_, i) => plan(i)));
  const detach = h.api.subscribeCleanup(() => {
    const job = h.api.cleanupSnapshot();
    if (job?.status === 'running' && job.done > 0) h.api.cancelCleanup();
  });
  await h.run('hide');
  detach();
  assert.equal(h.api.cleanupSnapshot()?.status, 'cancelled');
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 0);
  assert.equal((await h.storage.hiddenCopies(scope)).size, 0);
  assert.equal(h.invalidated.length, 0);
  await h.run('hide');
  assert.equal((await h.storage.hiddenCopies(scope)).size, 105);
});

test('a confirmed cleanup outlives the page, skips a second submit and only hands managed IDs to the download store', async t => {
  const h = fixture(t);
  const job = h.run('remove');
  assert.equal(h.api.cleanupSnapshot()?.status, 'running');
  const duplicate = h.run('remove');
  h.api.dismissCleanup();
  assert.ok(h.api.cleanupSnapshot());
  await Promise.all([job, duplicate]);
  assert.deepEqual(h.deletes, [['remove0']]);
  assert.equal(h.api.cleanupSnapshot()?.status, 'finished');
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 1);
});

test('cancelling between download batches reports only committed removals', async t => {
  const h = fixture(t, Array.from({ length: 35 }, (_, i) => plan(i)));
  h.gates.remove = async ids => { h.api.cancelCleanup(); return ids.length; };
  await h.run('remove');
  assert.equal(h.deletes.length, 1);
  assert.equal(h.deletes[0].length, 32);
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 32);
  assert.equal(h.api.cleanupSnapshot()?.status, 'cancelled');
});

test('paths outside this download directory, CUE tracks, aliases and mismatched file maps are protected', async t => {
  for (const override of [
    { localUri: 'file:///external/loose.flac' }, { localUri: dir + 'files/wrong-id.flac' },
    { localUri: dir + 'files/' + hashKey('remove0') + '.flac/../music' }, { cueSourceId: 'disc' }, { cueStartSec: 0 },
  ]) {
    const h = fixture(t, [plan(0, override)]);
    await h.run('remove');
    assert.deepEqual(h.deletes, []);
  }
  const shared = fixture(t);
  shared.files.other = shared.files.remove0;
  await shared.run('remove');
  assert.deepEqual(shared.deletes, []);
  const mismatch = fixture(t);
  mismatch.files.remove0 = mismatch.files.keep0;
  await mismatch.run('remove');
  assert.deepEqual(mismatch.deletes, []);
});

test('a stale database row, missing keeper or lost file blocks its own group without affecting others', async t => {
  const h = fixture(t, Array.from({ length: 6 }, (_, i) => plan(i)));
  h.catalogue.delete('remove0');
  h.catalogue.get('remove1')!.title = 'Another recording';
  h.catalogue.get('keep2')!.dlBytes = 33;
  h.sizes.delete(h.files.keep3);
  h.catalogue.get('remove4')!.localUri = 'file:///external/file.mp3';
  await h.run('remove');
  assert.deepEqual(h.deletes, [['remove5']]);
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 1);
  assert.equal(h.api.cleanupSnapshot()?.total, 6);
});

test('rechecks a truncated keeper, exact duration, new CUE binding and transcode before dropping a copy', async t => {
  const h = fixture(t, Array.from({ length: 5 }, (_, i) => plan(i)));
  h.sizes.set(h.files.keep0, 1);
  h.catalogue.get('remove1')!.duration = 76.5;
  h.catalogue.get('remove2')!.cueSourceId = 'disc';
  h.catalogue.get('keep3')!.cueStartSec = 0;
  h.catalogue.get('remove4')!.dlBitRate = 96;
  await h.run('remove');
  assert.deepEqual(h.deletes, []);
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 0);
});

test('a scope change while restoring hidden copies rolls back every page and preserves the prior selection', async t => {
  const h = fixture(t, Array.from({ length: 126 }, (_, i) => plan(i)));
  await h.run('hide');
  const copies = [...(await h.storage.hiddenCopies(scope)).values()];
  const detach = h.api.subscribeCleanup(() => {
    const job = h.api.cleanupSnapshot();
    if (job?.status === 'running' && job.done) h.device.source = 'device';
  });
  await h.api.startCleanup(scope, { mode: 'restore', copies });
  detach();
  assert.equal(h.api.cleanupSnapshot()?.status, 'cancelled');
  h.device.source = scope.source;
  assert.equal((await h.storage.hiddenCopies(scope)).size, 126);
  assert.equal(h.invalidated.length, 1);
  assert.deepEqual(h.deletes, []);
});

test('downloads and queue changes during file verification are checked again before deletion', async t => {
  const h = fixture(t, Array.from({ length: 6 }, (_, i) => plan(i)));
  h.gates.stat = async () => {
    if (h.device.playback.length) return;
    h.device.playback.push(h.catalogue.get('remove0')!, h.catalogue.get('keep1')!);
    for (const [i, status] of ['queued', 'downloading', 'paused', 'failed'].entries()) {
      h.downloads.queue.push({ song: h.catalogue.get('remove' + (i + 2))!, status });
    }
  };
  await h.run('remove');
  assert.deepEqual(h.deletes, [['remove5']]);
});

test('profile, music source, folder and downloads directory changes interrupt in-flight cleanup', async t => {
  for (const change of [{ profile: 'two' }, { source: 'device' }, { disabled: ['folder2'] }, { dir: 'file:///managed/new/' }]) {
    const h = fixture(t);
    h.gates.read = async () => { Object.assign(h.device, change); };
    await h.run('remove');
    assert.deepEqual(h.deletes, []);
    assert.equal(h.api.cleanupSnapshot()?.succeeded, 0);
  }
  const missing = fixture(t);
  missing.device.dir = null;
  await missing.run('remove');
  assert.equal(missing.api.cleanupSnapshot()?.status, 'failed');
  assert.deepEqual(missing.deletes, []);
});

test('no removal during a library-wide job or a cold catalogue hydrate, and a rejected delete releases the lock', async t => {
  const h = fixture(t);
  h.downloads.hydrated = false;
  await h.run('remove');
  h.downloads.hydrated = true;
  h.downloads.libraryTask = {};
  await h.run('remove');
  assert.deepEqual(h.deletes, []);
  h.downloads.libraryTask = null;
  h.gates.remove = async () => { throw new Error('disk busy'); };
  await h.run('remove');
  assert.equal(h.api.cleanupSnapshot()?.status, 'failed');
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 0);
  h.gates.remove = async ids => ids.length;
  await h.run('remove');
  assert.equal(h.api.cleanupSnapshot()?.succeeded, 1);
});
