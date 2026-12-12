import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create } from 'zustand';

const a = { _type: 'server', serverUrl: 'https://a.test', username: 'a' };
const b = { _type: 'server', serverUrl: 'https://b.test', username: 'b' };
const folder = { _type: 'offline', name: 'Library', source: { mode: 'folder', uris: ['content://documents/Music'] } };
const device = { _type: 'offline', name: 'Device', source: { mode: 'device' } };
const KEY = 'resonus.auth', PROFILES = 'resonus.profiles', OFFLINE = 'resonus.offline';
const AUTO = 'resonus.offlineAuto', SOURCE = 'resonus.offlineSource';
const root = 'file:///downloads/';

const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const transpile = (value: string) => ts.transpileModule(value, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;

const authCode = transpile(source('store/auth.ts'));
class SubsonicRequestError extends Error { network = true; }

function openSession(disk: Map<string, string>, ping = async () => {}, reachable = async () => true) {
  const read: string[] = [], calls: string[] = [];
  const api: Record<string, any> = {};
  const write = async (key: string, value: string) => { disk.set(key, value); };
  const mocks: Record<string, unknown> = {
    zustand: { create }, '@/api/backend': { ping, reachable, SubsonicRequestError, normalizeUrl: (url: string) => url },
    '@/lib/serverUrls': { primaryUrl: (auth: typeof a & { scopeUrl?: string }) => auth.scopeUrl ?? auth.serverUrl },
    '@/lib/perfLog': { timed: (_label: string, job: () => unknown) => job(), bump() {} },
    '@/lib/localLibrary': { clearLocalCatalog() {}, folderSetKey: (uris: string[]) => [...uris].sort().join('|') },
    '@/lib/profileData': { deleteProfileData: async () => {} },
    '@/api/netGate': { setOfflineMode: (offline: boolean, automatic: boolean) => calls.push(`${offline}|${automatic}`) },
    '@/lib/query': { clearProfileCache() {}, queryClient: { invalidateQueries() {} } },
    '@/lib/storage': { setItem: write, setItemStrict: write,
      getItem: async (key: string) => { read.push(key); return disk.get(key) ?? null; },
      deleteItem: async (key: string) => { disk.delete(key); } },
    '@/api/data': { flushOfflineQueue: async () => {}, snapshotCachesToMirror: async () => {} },
    './player': { usePlayerStore: { getState: () => ({ reset: async () => {}, reloadCurrent() {} }) } },
  };
  runInNewContext(authCode, { exports: api, require: (name: string) => {
    assert.ok(Object.hasOwn(mocks, name), name);
    return mocks[name];
  } });
  return { auth: api.useAuthStore, scope: api.profileScopeId, read, calls };
}

const downloadSource = source('store/downloads.ts');
const downloadAst = ts.createSourceFile('downloads.ts', downloadSource, ts.ScriptTarget.Latest, true);
let hydrate: string | undefined, subscription: string | undefined;
function findDownloadPieces(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(downloadAst) === 'hydrate') hydrate = node.initializer.getText(downloadAst);
  if (ts.isExpressionStatement(node) && node.getText(downloadAst).startsWith('useAuthStore.subscribe(')
    && node.getText(downloadAst).includes('queue.sync()')) subscription = node.getText(downloadAst);
  node.forEachChild(findDownloadPieces);
}
findDownloadPieces(downloadAst);
assert.ok(hydrate && subscription);
const downloadCode = transpile(`${subscription}\nexports.hydrate = ${hydrate};`);

type CatalogFiles = Record<string, string>;
function downloads(session: ReturnType<typeof openSession>, lookup: (dir: string) => Promise<CatalogFiles> = async (dir) => ({ same: `${dir}song.m4a` })) {
  const api: Record<string, any> = {}, reads: string[] = [];
  const state: { files: CatalogFiles; dlBitRates: Record<string, number>; hydrated: boolean } = { files: {}, dlBitRates: {}, hydrated: false };
  const serverDir = (owner: typeof a) => `${root}${owner.username}/`;
  runInNewContext(downloadCode, { exports: api, useAuthStore: session.auth, serverDir, hydrateRun: 0,
    removalEpoch: 0, protectionEpoch: 0, releaseProtection: async () => {}, groupRuns: new Map(),
    queue: { sync() {}, removeProfile: async () => {} }, scope: (owner: typeof a) => owner.username,
    activeServerDir: () => session.auth.getState().auth ? serverDir(session.auth.getState().auth) : null,
    set: (patch: Partial<typeof state>) => Object.assign(state, patch),
    timed: (_label: string, job: () => unknown) => job(), setTimeout: () => {},
    Db: { downloadedFiles: (dir: string) => { reads.push(dir); return lookup(dir); }, downloadedBitRates: async () => ({ same: 320 }) },
  });
  return { hydrate: api.hydrate, state, reads };
}

test('a 210 stale server session migrates to the selected folder and server files return after switching back and cold restart', async () => {
  const disk = new Map([[KEY, JSON.stringify(a)], [PROFILES, JSON.stringify([folder, a, b, device])],
    [OFFLINE, '1'], [SOURCE, JSON.stringify(folder.source)]]);
  let session = openSession(disk);
  await session.auth.getState().hydrate();
  assert.equal(session.scope(), 'local');
  assert.equal(session.auth.getState().offlineSource.uris[0], folder.source.uris[0]);
  assert.equal(disk.has(KEY), false);
  assert.ok(session.auth.getState().profiles.some((p: typeof a) => p.username === 'a'));
  let files = downloads(session);
  await files.hydrate();
  assert.deepEqual(files.reads, []);
  assert.equal(await session.auth.getState().switchProfile(a), 'online');
  await session.auth.getState().hydrate();
  assert.equal(session.read.length, 5, 'profile effects do not repeat the boot read');
  await files.hydrate();
  assert.equal(files.state.files.same, `${root}a/song.m4a`);
  assert.deepEqual(files.reads, [`${root}a/`]);
  session = openSession(disk);
  await session.auth.getState().hydrate();
  assert.equal(session.scope(), 'https://a.test|a');
  assert.equal(session.auth.getState().offlineSource, null);
  assert.equal(session.auth.getState().profiles.find((p: typeof folder) => p.name === folder.name)?.source.uris[0], folder.source.uris[0]);
  await session.auth.getState().switchProfile(device);
  session = openSession(disk);
  await session.auth.getState().hydrate();
  assert.equal(session.scope(), 'local');
  assert.equal(session.auth.getState().offlineSource.mode, 'device');
  files = downloads(session);
  await files.hydrate();
  assert.equal(Object.keys(files.state.files).length, 0);
  assert.deepEqual(files.reads, []);
});

test('manual and automatic server-offline states retain their own account and downloaded files across launch', async () => {
  for (const automatic of [false, true]) {
    const disk = new Map([[KEY, JSON.stringify(a)], [PROFILES, JSON.stringify([a, folder, b])],
      [OFFLINE, '1'], [SOURCE, JSON.stringify(folder.source)]]);
    if (automatic) disk.set(AUTO, '1');
    let session = openSession(disk, async () => { throw new SubsonicRequestError(); });
    await session.auth.getState().hydrate();
    assert.equal(session.auth.getState().autoOffline, automatic);
    assert.equal(session.scope(), 'https://a.test|a');
    assert.equal(session.auth.getState().offlineSource, null);
    assert.equal(session.calls.at(-1), `true|${automatic}`);
    assert.equal(await session.auth.getState().switchProfile(b), 'offline');
    session = openSession(disk);
    await session.auth.getState().hydrate();
    assert.equal(session.scope(), 'https://b.test|b');
    assert.equal(session.auth.getState().autoOffline, true);
    const files = downloads(session);
    await files.hydrate();
    assert.equal(files.state.files.same, `${root}b/song.m4a`);
    assert.deepEqual(files.reads, [`${root}b/`]);
  }
});

test('switching clears the previous download map immediately and a delayed read cannot restore it', async () => {
  const disk = new Map([[KEY, JSON.stringify(a)], [PROFILES, JSON.stringify([a, b, folder])]]);
  const session = openSession(disk);
  await session.auth.getState().hydrate();
  let resolve!: (value: CatalogFiles) => void, wait = false;
  const h = downloads(session, async (dir) => wait ? new Promise((accept) => { resolve = accept; }) : { same: `${dir}song.m4a` });
  await h.hydrate();
  assert.equal(h.state.files.same, `${root}a/song.m4a`);
  wait = true;
  const pending = h.hydrate();
  await session.auth.getState().switchProfile(folder);
  assert.equal(h.state.files.same, undefined);
  assert.equal(h.state.hydrated, false);
  await h.hydrate();
  resolve({ same: 'file:///stale' });
  await pending;
  assert.equal(Object.keys(h.state.files).length, 0);
  assert.deepEqual(h.reads, [`${root}a/`, `${root}a/`]);
});

test('an in-flight address edit cannot restore a server after switching to a local profile', async () => {
  const disk = new Map([[KEY, JSON.stringify(a)], [PROFILES, JSON.stringify([a, folder])]]);
  let reachable!: (value: boolean) => void;
  const session = openSession(disk, undefined, () => new Promise((resolve) => { reachable = resolve; }));
  await session.auth.getState().hydrate();
  const editing = session.auth.getState().addServerUrl('https://next.test');
  await session.auth.getState().switchProfile(folder);
  reachable(true);
  assert.equal(await editing, 'unreachable');
  assert.equal(disk.has(KEY), false);
  assert.equal(session.scope(), 'local');
});

test('a late server selection cannot overwrite a newer local selection on disk', async () => {
  const disk = new Map([[KEY, JSON.stringify(a)], [PROFILES, JSON.stringify([a, b, folder])]]);
  let releasePing!: () => void;
  const session = openSession(disk, () => new Promise((resolve) => { releasePing = resolve; }));
  await session.auth.getState().hydrate();
  const older = session.auth.getState().switchProfile(b);
  await Promise.resolve();
  await session.auth.getState().switchProfile(folder);
  releasePing();
  await older;
  const fresh = openSession(disk);
  await fresh.auth.getState().hydrate();
  assert.equal(disk.has(KEY), false);
  assert.equal(fresh.scope(), 'local');
});

test('server scan adapters report the backend completion time and preserve an absent time', async () => {
  const finished = '2026-12-11T22:44:33Z';
  function getStatus(file: string, payload: unknown) {
    const ast = ts.createSourceFile(file, source(file), ts.ScriptTarget.Latest, true);
    const fn = ast.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === 'getScanStatus');
    assert.ok(fn);
    const api: Record<string, any> = {};
    runInNewContext(transpile(fn.getText(ast)), { exports: api, request: async () => payload });
    return api.getScanStatus(a);
  }
  const nav = await getStatus('api/subsonic.ts', { scanStatus: { scanning: false, count: 349, lastScan: finished } });
  assert.equal(nav.lastScan, finished);
  assert.equal(nav.count, 349);
  const jellyfin = await getStatus('api/jellyfin.ts', [
    { Key: 'OtherTask', LastExecutionResult: { EndTimeUtc: '2026-12-10T23:00:00Z' } },
    { Key: 'RefreshLibrary', State: 'Running', LastExecutionResult: { EndTimeUtc: finished } },
  ]);
  assert.equal(jellyfin.lastScan, finished);
  assert.equal(jellyfin.scanning, true);
  const legacy = await getStatus('api/subsonic.ts', { scanStatus: { count: 49 } });
  assert.equal(legacy.lastScan, undefined);
  assert.equal(legacy.count, 49);
});
