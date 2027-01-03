import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create } from 'zustand';
import { primaryUrl } from '../src/lib/serverUrls';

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

function openSession(disk: Map<string, string>, ping = async () => {}, reachable = async () => true, options: {
  backend?: Record<string, unknown>;
  beforeWrite?: (key: string) => void;
  cannotSignOut?: boolean;
  deleteData?: () => Promise<void>;
  flush?: (auth: typeof a) => Promise<void>;
} = {}) {
  const read: string[] = [], calls: string[] = [];
  const api: Record<string, any> = {};
  const write = async (key: string, value: string) => { options.beforeWrite?.(key); disk.set(key, value); };
  const mocks: Record<string, unknown> = {
    './toast': { settleUndo: async () => {} },
    zustand: { create }, '@/api/backend': { ping, reachable, SubsonicRequestError, normalizeUrl: (url: string) => url, ...options.backend },
    '@/api/serverAddress': { resolveServerUrl: async (url: string) => url },
    '@/i18n': { tg: (message: string) => message },
    '@/lib/serverUrls': { primaryUrl },
    '@/lib/perfLog': { timed: (_label: string, job: () => unknown) => job(), bump() {} },
    '@/lib/localLibrary': { clearLocalCatalog() {}, folderSetKey: (uris: string[]) => [...uris].sort().join('|') },
    '@/lib/profileData': { deleteProfileData: options.deleteData ?? (async () => {}) },
    '@/api/netGate': { setOfflineMode: (offline: boolean, automatic: boolean) => calls.push(`${offline}|${automatic}`) },
    '@/lib/query': { clearProfileCache() {}, queryClient: { invalidateQueries() {} } },
    '@/lib/storage': { setItem: write, setItemStrict: write,
      getItem: async (key: string) => { read.push(key); return disk.get(key) ?? null; },
      deleteItem: async (key: string) => { if (!options.cannotSignOut) disk.delete(key); },
      deleteItemStrict: async (key: string) => {
        if (options.cannotSignOut) throw new Error('key store unavailable');
        disk.delete(key);
      } },
    '@/api/data': { flushOfflineQueue: options.flush ?? (async () => {}), snapshotCachesToMirror: async () => {} },
    './player': { usePlayerStore: { getState: () => ({ reset: async () => {}, reloadCurrent() {} }) } },
  };
  runInNewContext(authCode, { exports: api, require: (name: string) => {
    assert.ok(Object.hasOwn(mocks, name), name);
    return mocks[name];
  } });
  return { auth: api.useAuthStore, scope: api.profileScopeId, read, calls };
}

test('a failed credential removal cannot delete files under an account that would be restored on restart', async () => {
  const disk = new Map([[PROFILES, JSON.stringify([a, b])], [KEY, JSON.stringify(a)]]);
  let calls = 0;
  const session = openSession(disk, undefined, undefined, {
    cannotSignOut: true, deleteData: async () => { calls++; },
  });
  await session.auth.getState().hydrate();
  await assert.rejects(session.auth.getState().removeProfile(session.auth.getState().profiles[0]), /key store unavailable/);
  assert.equal(calls, 0);
  assert.equal(session.auth.getState().profiles.length, 2);
  assert.equal(disk.get(KEY), JSON.stringify(a));
});

test('a failed account cleanup can be retried without letting a stale profile delete a replacement', async () => {
  const disk = new Map([[PROFILES, JSON.stringify([a, b])]]);
  let failed = false, calls = 0;
  const session = openSession(disk, undefined, undefined, { deleteData: async () => {
    calls++;
    if (!failed) { failed = true; throw Error('cover removal failed'); }
  } });
  await session.auth.getState().hydrate();
  const [target, other] = session.auth.getState().profiles;
  const remove = session.auth.getState().removeProfile;
  await assert.rejects(remove(target), /cover removal failed/);
  assert.equal(session.auth.getState().profiles.length, 2);
  assert.equal(JSON.parse(disk.get(PROFILES)!).length, 2);
  await assert.rejects(remove({ ...target }), /profile changed/);
  await remove(target);
  assert.equal(calls, 2);
  assert.equal(session.auth.getState().profiles[0], other);
  assert.equal(JSON.parse(disk.get(PROFILES)!).length, 1);
  await assert.rejects(session.auth.getState().switchProfile(target), /profile changed/);
});

test('saving a rotated Jellyfin password keeps device ID, active address, scope, and offline mode', async () => {
  const owner = { ...a, serverUrl: 'https://active.test', scopeUrl: a.serverUrl, urls: [a.serverUrl, 'https://active.test'],
    autoUrl: true, serverType: 'jellyfin', jfToken: 'old', jfDeviceId: 'this-device', jfUserId: 'user-a' };
  const disk = new Map([[KEY, JSON.stringify(owner)], [PROFILES, JSON.stringify([owner, b])], [OFFLINE, '1']]);
  const reauth: unknown[][] = [];
  let session = openSession(disk, undefined, undefined, { backend: {
    makeAuth: async (...args: unknown[]) => { reauth.push(args); return { ...owner, jfToken: 'renewed' }; },
  } });
  await session.auth.getState().hydrate();
  const oldScope = session.scope();
  await session.auth.getState().savePassword('new-password');
  assert.deepEqual(reauth[0], [owner.serverUrl, 'a', 'new-password', 'jellyfin', undefined, false, 'this-device']);
  session = openSession(disk);
  await session.auth.getState().hydrate();
  const saved = session.auth.getState();
  assert.equal(session.scope(), oldScope);
  assert.equal(saved.offline, true);
  assert.equal(saved.auth.serverUrl, owner.serverUrl);
  assert.equal(saved.auth.autoUrl, true);
  assert.equal(saved.auth.jfToken, 'renewed');
  assert.equal(saved.profiles[0].jfDeviceId, 'this-device');
  assert.equal(saved.profiles[1].username, 'b');
});

test('cold boot recovers verified credentials when the second storage write fails', async () => {
  const owner = { ...a, token: 'old', salt: 'old-salt' };
  const disk = new Map([[KEY, JSON.stringify(owner)], [PROFILES, JSON.stringify([owner])]]);
  const session = openSession(disk, undefined, undefined, {
    beforeWrite: (key) => { if (key === KEY) throw new Error('active storage failure'); },
    backend: { makeAuth: async () => ({ ...owner, token: 'renewed', salt: 'renewed-salt' }) },
  });
  await session.auth.getState().hydrate();
  await assert.rejects(session.auth.getState().savePassword('new-password'), /active storage failure/);
  assert.equal(JSON.parse(disk.get(KEY)!).token, 'old');
  const reopened = openSession(disk);
  await reopened.auth.getState().hydrate();
  assert.equal(reopened.auth.getState().auth.token, 'renewed');
  assert.equal(reopened.scope(), 'https://a.test|a');
});

test('switching accounts cancels a pending password edit before the mutation', async () => {
  const disk = new Map([[KEY, JSON.stringify(a)], [PROFILES, JSON.stringify([a, b])]]);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  let mutated = false;
  const session = openSession(disk, undefined, undefined, { backend: {
    changeServerPassword: async (_owner: unknown, _current: string, _next: string, checkOwner: () => void) => {
      await waiting;
      checkOwner();
      mutated = true;
    },
  } });
  await session.auth.getState().hydrate();
  const result = assert.rejects(session.auth.getState().changePassword('old', 'new'), /active profile changed/);
  await session.auth.getState().switchProfile(b);
  release();
  await result;
  assert.equal(mutated, false);
  assert.equal(JSON.parse(disk.get(KEY)!).username, 'b');
});

test('API-key profiles never use password management requests', async () => {
  const owner = { ...a, apiKey: 'test-key' };
  const disk = new Map([[KEY, JSON.stringify(owner)], [PROFILES, JSON.stringify([owner])]]);
  const session = openSession(disk);
  await session.auth.getState().hydrate();
  await assert.rejects(session.auth.getState().savePassword('new'), /unavailable/);
  await assert.rejects(session.auth.getState().changePassword('old', 'new'), /unavailable/);
  assert.deepEqual(JSON.parse(disk.get(KEY)!), owner);
});

test('Navidrome clears email on the authenticated user while preserving the rest of the user document', async () => {
  const calls: { url: string; method?: string; body?: string }[] = [];
  const user = { id: 'own-user', name: 'Current Name', email: 'old@example.test', userName: 'a', isAdmin: false };
  const api: Record<string, any> = {};
  const fakeFetch = async (url: string, init: { method?: string; body?: string }) => {
    calls.push({ url, method: init.method, body: init.body });
    if (url.endsWith('/auth/login')) return Response.json({ token: 'valid-session', id: user.id });
    if (init.method === 'GET') return Response.json(user);
    return new Response(null, { status: 204 });
  };
  const mocks: Record<string, unknown> = {
    'expo-file-system': {}, 'expo/fetch': { fetch: fakeFetch },
    './deadline': { withDeadline: async (_ms: number, work: (signal: AbortSignal) => unknown) => work(new AbortController().signal) },
    './netGate': { assertCanRequest() {} }, '@/lib/perfLog': { netTally() {} },
    '@/i18n': { tg: (value: string) => value },
  };
  runInNewContext(transpile(source('api/navidrome.ts')), { exports: api, require: (name: string) => mocks[name] });
  await api.updateOwnAccount(a, 'current-password', { email: '' }, () => {});
  assert.equal(calls.at(-1)?.url, `${a.serverUrl}/api/user/own-user`);
  assert.equal(calls.at(-1)?.method, 'PUT');
  assert.deepEqual(JSON.parse(calls.at(-1)?.body ?? ''), { ...user, email: '' });
});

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
    libraryWorker: undefined, LIBRARY_GROUP: 'whole-library', restoredOwners: new WeakSet(),
    queue: { sync() {}, cancelGroup() {}, removeProfile: async () => {} }, scope: (owner: typeof a) => owner.username,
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

test('automatic recovery persists the responding address before flushing edits and leaves manual offline alone', async () => {
  const alternate = 'https://alternate.test';
  const owner = { ...a, urls: [a.serverUrl, alternate] };
  for (const automatic of [true, false]) {
    const disk = new Map([[KEY, JSON.stringify(owner)], [PROFILES, JSON.stringify([owner, b])], [OFFLINE, '1']]);
    if (automatic) disk.set(AUTO, '1');
    const flushed: string[] = [];
    const session = openSession(disk, undefined, undefined, { flush: async (auth) => {
      assert.equal(JSON.parse(disk.get(KEY)!).serverUrl, alternate);
      assert.equal(session.auth.getState().auth.serverUrl, alternate);
      assert.equal(session.auth.getState().offline, false);
      flushed.push(auth.serverUrl);
    } });
    await session.auth.getState().hydrate();
    await session.auth.getState().goOnline(alternate);
    assert.equal(session.auth.getState().offline, !automatic);
    assert.deepEqual(flushed, automatic ? [alternate] : []);
    assert.equal(session.scope(), 'https://a.test|a');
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
  let markStarted!: () => void;
  const pingStarted = new Promise<void>((resolve) => { markStarted = resolve; });
  const session = openSession(disk, () => new Promise((resolve) => { releasePing = resolve; markStarted(); }));
  await session.auth.getState().hydrate();
  const older = session.auth.getState().switchProfile(b);
  await pingStarted;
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
