import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createStore } from 'zustand/vanilla';
import ts from 'typescript';
import { nextPlayable, removeFrom, resumableAt, songOver } from '../src/lib/queue';

const source = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('player.ts', source, ts.ScriptTarget.Latest, true);
const functions = new Set(['restoredPosition', 'safeKey', 'serverQueueKey', 'queueStorageKey', 'queueRequestOwner', 'ownsQueueRequest', 'savedSpeed', 'isRepeatMode',
  'queueSnapshotMatches', 'commitQueuePayload', 'savePositionCheckpoint', 'saveQueueLocal', 'clearQueueLocal',
  'isOpenListTrack', 'currentSong', 'reloadCurrent', 'replaceSource']);
const variables = new Set(['queueDirty', 'queueContentVersion', 'queueSaveContext', 'queueWriteTails', 'lastPositionCheckpointAt',
  'localSavedAt', 'loadToken', 'resumeSeekGeneration', 'speedIntentGeneration', 'listeningIntent', 'chapterStoppedLoad',
  'queueNeedsSource', 'finishedSourceGeneration', 'activeSourceGeneration',
  'autoplayFetchedFor', 'autoplayRound', 'artistFill', 'artistRound']);
const declarations = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && functions.has(node.name?.text ?? '')
  || ts.isVariableStatement(node) && node.declarationList.declarations.some((item) => variables.has(item.name.getText(ast))))
  .map((node) => node.getText(ast)).join('\n');
let restore = '', dirty = '', toggle = '', remove = '', seek = '';
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'seekTo') seek = node.initializer.getText(ast);
  if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'restoreFromStorage') restore = node.initializer.getText(ast);
  if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'toggle') toggle = node.initializer.getText(ast);
  if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'removeAt') remove = node.initializer.getText(ast);
  if (ts.isIfStatement(node) && node.thenStatement.getText(ast).includes('queueDirty = true;')
    && node.thenStatement.getText(ast).includes('queueContentVersion++')) dirty = node.getText(ast);
  ts.forEachChild(node, visit);
}
visit(ast); assert.ok(restore && dirty && toggle && remove && seek);
const executable = ts.transpileModule(`${declarations}\nexports.save=saveQueueLocal;exports.clear=clearQueueLocal;
exports.seek=${seek};exports.restore=${restore};exports.toggle=${toggle};exports.remove=${remove};exports.observe=(st,prev)=>{${dirty}};
exports.current=()=>queueSaveContext?.current();exports.savedAt=()=>localSavedAt;
exports.cancel=()=>{loadToken++;};exports.seekIntent=()=>{resumeSeekGeneration++;};
exports.installSource=()=>replaceSource(activePlayer(), 'test://restored-song');
exports.flush=async()=>{await Promise.allSettled([...queueWriteTails.values()]);};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
async function tick() { for (let i = 0; i < 24; i++) await Promise.resolve(); }
function harness() {
  const a = { serverUrl: 'https://A', username: 'user' }, b = { serverUrl: 'https://B', username: 'user' };
  const auth = createStore<any>(() => ({ auth: a, offline: false, offlineSource: null }));
  const state = createStore<any>(() => ({ queue: [{ id: 'one', duration: 100 }, { id: 'two', duration: 100 }], index: 0,
    positionSec: 10, speed: 1, shuffle: false, repeat: 'off', source: 'Album', sourceHref: '/album/a', queueDealt: false }));
  let now = 1_000_000, hold: Promise<unknown> | undefined, fail = false, checkpointRead: Promise<any> | undefined;
  const app = { currentState: 'background' }, disk = new Map<string, string>();
  const writes: any[] = [], checkpoints: any[] = [], positions = new Map<string, any>(), loads: string[] = [], seeks: number[] = [];
  const loadAutoplay: boolean[] = [], output: string[] = [];
  const loadStarts: ({ seconds: number; requestOffset: boolean; current?: () => boolean } | undefined)[] = [];
  const native = {
    currentStatus: { isLoaded: true, isBuffering: false, playbackState: 'ready', error: null, currentTime: 0 },
    replace() {},
    pause: () => output.push('pause'), play: () => output.push('play'),
  };
  const api: any = {}, noop = () => {}, profileScopeId = () => auth.getState().auth.serverUrl;
  const authModule = { useAuthStore: auth, profileScopeId };
  function load(path: string, imports: Record<string, any>) {
    const exports: any = {};
    runInNewContext(ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText, { exports, Date: { now: () => now }, require(name: string) { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } });
    return exports;
  }
  const owner = load('src/lib/lyricOwner.ts', { '@/store/auth': authModule });
  const identity = load('src/lib/playbackCheckpoint.ts', { 'expo-crypto': {}, 'expo-file-system/legacy': { documentDirectory: 'file:///test/' }, './lyricOwner': owner });
  const host: any = { exports: api, Date: { now: () => now }, AppState: app, Platform: { OS: 'android' },
    usePlayerStore: state, useAuthStore: auth,
    removeFrom, resumableAt, songOver, playableOffline: () => true,
    nextIndex: () => nextPlayable(state.getState().queue, state.getState().index, state.getState().repeat),
    get: state.getState, set: state.setState, profileScopeId, primaryUrl: (value: any) => value.serverUrl,
    captureLyricOwner: owner.captureLyricOwner, rememberListeningState: noop,
    playedSavedQueueId: undefined, savedQueueScope: profileScopeId,
    archiveSavedQueue: async () => false,
    playbackCheckpointIdentity: identity.playbackCheckpointIdentity, newPlaybackQueueGeneration: identity.newPlaybackQueueGeneration,
    setItemStrict: async (key: string, value: string) => {
      writes.push({ key, data: JSON.parse(value) }); const pending = hold; hold = undefined;
      if (pending) await pending; if (fail) throw new Error('KeyStore unavailable'); disk.set(key, value);
    },
    getItem: async (key: string) => disk.get(key) ?? null,
    writePlaybackCheckpoint: async (profile: string, key: string, target: any, positionSec: number, options: any) => {
      if (!options.current()) return false;
      const row = { profile, key, identity: { ...target }, positionSec, savedAt: now }; checkpoints.push(row);
      positions.set(profile + key, row); return true;
    },
    readPlaybackCheckpoint: async (profile: string, key: string, target: any) => {
      if (checkpointRead) return checkpointRead;
      const row = positions.get(profile + key);
      return target && row && JSON.stringify(row.identity) === JSON.stringify(target) ? row : undefined;
    },
    clearPlaybackCheckpoint: async (profile: string, key: string) => { positions.delete(profile + key); },
    attachAppState: noop, queueOrigin: '', resetWarmed: noop,
    cancelPlaybackRecovery: noop, endBootQuiet: noop, remoteKind: () => null, isManualOffline: () => false,
    activePlayer: () => native, queuedNext: null, preparingNext: null,
    effectiveVolume: () => 1, pauseRampDuration: () => 0, pauseFadeTimer: null, streamOffsetSec: 0, checkSilentResume: noop,
    needsOffsetSeek: () => false, scheduleSync: noop,
    loadIndex: async (index: number, autoplay: boolean, _recovery: unknown, start?: typeof loadStarts[number]) => {
      api.cancel();
      loads.push(state.getState().queue[index].id);
      loadAutoplay.push(autoplay);
      loadStarts.push(start);
      return true;
    },
    seekActive: (position: number) => { seeks.push(position); state.setState({ positionSec: position }); },
    longFormOwner: null, listeningCheckpointEnabled: false, cutCrossfade: noop, reportState: noop,
    silenceLoopManaged: () => false, silenceTailManaged: () => false, silenceSession: { manualSeek: noop },
    isLiveRadio: (song: any) => !!song?.url && !song.vod,
  };
  runInNewContext(executable, host); state.subscribe(api.observe);
  return { api, state, auth, a, b, app, disk, writes, checkpoints, positions, loads, loadAutoplay, loadStarts, seeks, output, native,
    advance(ms: number) { now += ms; }, hold(promise: Promise<unknown>) { hold = promise; },
    fail(value: boolean) { fail = value; }, checkpointRead(value: Promise<any>) { checkpointRead = value; },
    async flush() { await api.flush(); await tick(); },
  };
}

test('removing the last current item pauses the old source and leaves the previous one ready at zero', async () => {
  const h = harness();
  h.state.setState({ index: 1, isPlaying: true, positionSec: 12, queuedCount: 0, savedQueueId: 'queue-live' });
  await h.api.remove(1);
  assert.deepEqual(h.output, ['pause']);
  assert.deepEqual(h.loads, ['one']);
  assert.deepEqual(h.loadAutoplay, [false]);
  assert.equal(h.state.getState().positionSec, 0);
  assert.equal(h.state.getState().isPlaying, false);

  const continuing = harness();
  continuing.state.setState({ isPlaying: true, queuedCount: 0 });
  await continuing.api.remove(0);
  assert.deepEqual(continuing.output, []);
  assert.deepEqual(continuing.loads, ['two']);
  assert.deepEqual(continuing.loadAutoplay, [true]);
});

test('Play replaces a finished source with the added song or restarts the finished one', async () => {
  for (const index of [0, 1]) {
    const h = harness();
    h.state.setState({ index, isPlaying: false, positionSec: 100, durationSec: 100 });
    h.api.toggle(); await tick();
    assert.deepEqual(h.loads, ['two']);
    assert.deepEqual(h.loadAutoplay, [true]);
    assert.deepEqual(h.output, []);
  }
});

test('actual periodic queue saves use tiny checkpoints in background and foreground, never re-encrypt unchanged songs', async () => {
  const h = harness(); h.api.save(); await h.flush(); assert.equal(h.writes.length, 1);
  for (let i = 0; i < 3; i++) {
    h.advance(120_000); h.state.setState({ positionSec: 20 + i }); h.api.save(); await h.flush();
  }
  assert.equal(h.writes.length, 1); assert.equal(h.checkpoints.length, 3);
  h.app.currentState = 'active'; h.advance(20_000); h.state.setState({ positionSec: 40 }); h.api.save(); await h.flush();
  assert.equal(h.checkpoints.at(-1).positionSec, 40); assert.equal(h.writes.length, 1);
  h.state.setState({ positionSec: 45 }); h.api.save(true); await h.flush();
  assert.equal(h.checkpoints.at(-1).positionSec, 45); assert.equal(h.writes.length, 1);
  h.state.setState({ speed: 1.5 }); h.api.save(true); await h.flush();
  assert.equal(h.writes.length, 2); assert.equal(h.writes[1].data.speed, 1.5);
});

test('a paused seek restores the final target without a playback tick or background transition', async () => {
  const h = harness();
  h.app.currentState = 'active';
  h.state.setState({ queue: [{ id: 'a', duration: 318 }, { id: 'b', duration: 210 }],
    index: 0, durationSec: 318, positionSec: 108.594, isPlaying: false });
  h.api.save(true); await h.flush();
  h.api.seek(113.006);
  h.api.seek(106.954);
  await h.flush();
  h.state.setState({ queue: [], index: 0, positionSec: 0 });
  assert.equal(await h.api.restore(), true);
  assert.equal(h.state.getState().positionSec, 106.954);
  assert.equal(h.state.getState().isPlaying, false);
  assert.deepEqual(h.loads, ['a']);
  assert.equal(h.writes.length, 1);
  assert.equal(h.checkpoints.at(-1).positionSec, 106.954);
});

test('a paused seek to zero survives a pending queue write, but playing seeks keep normal throttling', async () => {
  const h = harness(), gate = deferred<void>();
  h.state.setState({ isPlaying: true });
  h.hold(gate.promise); h.api.save(true);
  h.api.seek(21);
  h.state.setState({ isPlaying: false });
  h.api.seek(0);
  gate.resolve(); await h.flush();
  assert.deepEqual(h.checkpoints.map((cp) => cp.positionSec), [0]);
  assert.equal(h.writes.length, 1);
  h.state.setState({ queue: [], index: 0, positionSec: 9 });
  await h.api.restore();
  assert.equal(h.state.getState().positionSec, 0);
});

test('a long queue saves the actual selected occurrence inside500 entries and restores its checkpoint after a cold read', async () => {
  const h = harness(); h.state.setState({ queue: Array.from({ length: 1000 }, (_, i) => ({ id: 'song-' + i, duration: 500 })), index: 750, positionSec: 12 });
  h.api.save(true); await h.flush(); const saved = h.writes[0].data;
  assert.equal(saved.queue.length, 500); assert.equal(saved.index, 250); assert.equal(saved.queue[saved.index].id, 'song-750');
  h.advance(120_000); h.state.setState({ positionSec: 77 }); h.api.save(); await h.flush();
  assert.equal(h.checkpoints[0].identity.index, 250); assert.equal(h.checkpoints[0].identity.songId, 'song-750');
  h.state.setState({ queue: [], index: 0, positionSec: 0 }); assert.equal(await h.api.restore(), true);
  assert.deepEqual(h.loads, ['song-750']); assert.deepEqual(h.seeks, [77]); assert.equal(h.state.getState().positionSec, 77);
});

test('an OpenList queue cold-restores the checkpoint without loading a source until Play', async () => {
  const h = harness();
  const queue = [{ id: 'openlist-track', title: 'Test song', duration: 220, vod: true,
    url: 'openlist:12345678-1234-4123-8123-123456789abc:%2Fmusic%2Ftest.flac' }];
  h.state.setState({ queue, index: 0, positionSec: 12 });
  h.api.save(true); await h.flush();
  h.advance(120_000);
  h.state.setState({ positionSec: 74 });
  h.api.save(); await h.flush();
  h.state.setState({ queue: [], index: 0, positionSec: 0 });

  let restored = 0;
  assert.equal(await h.api.restore(() => { restored++; }), true);
  assert.equal(restored, 1);
  assert.equal(h.state.getState().queue.length, 1);
  assert.equal(h.state.getState().queue[0].id, queue[0].id);
  assert.equal(h.state.getState().positionSec, 74);
  assert.equal(h.state.getState().isPlaying, false);
  assert.deepEqual(h.loads, []);
  assert.deepEqual(h.seeks, []);

  h.api.toggle(); await tick();
  assert.deepEqual(h.loads, [queue[0].id]);
  assert.deepEqual(h.loadAutoplay, [true]);
  assert.deepEqual(h.seeks, [74]);
});

test('Play after a failed cold restore reloads the same queue item at its saved position', async () => {
  const h = harness();
  const queue = ['before', 'selected', 'after', 'last'].map((id) => ({ id, duration: 100 }));
  const positionSec = 48.502;
  h.state.setState({ queue, index: 1, positionSec });
  h.api.save(true); await h.flush();
  h.state.setState({ queue: [], index: 0, positionSec: 0 });

  assert.equal(await h.api.restore(), true);
  assert.equal(h.state.getState().isPlaying, false);
  // The bridge accepted the paused source before Media3 reported its failure.
  // Its synchronous status exposes idle/unloaded even after the connection returns.
  h.api.installSource();
  h.native.currentStatus.isLoaded = false;
  h.native.currentStatus.playbackState = 'idle';
  const attempts = h.loads.length;
  h.api.toggle(); await tick();

  assert.deepEqual(h.output, []);
  assert.deepEqual(h.loads.slice(attempts), ['selected']);
  assert.equal(h.loadAutoplay.at(-1), true);
  const start = h.loadStarts.at(-1);
  assert.equal(start?.seconds, positionSec);
  assert.equal(start?.requestOffset, false);
  assert.equal(h.state.getState().positionSec, positionSec);
  assert.equal(h.state.getState().index, 1);
  assert.deepEqual(Array.from(h.state.getState().queue, ({ id }: { id: string }) => id), queue.map(({ id }) => id));
  assert.equal(start?.current?.(), true);
  h.api.seekIntent();
  assert.equal(start?.current?.(), false);
});

test('a ready or buffering Android source keeps normal native resume', async () => {
  for (const isBuffering of [false, true]) {
    const h = harness();
    h.state.setState({ isPlaying: false, positionSec: 48, durationSec: 100 });
    h.api.installSource();
    h.native.currentStatus.isLoaded = !isBuffering;
    h.native.currentStatus.isBuffering = isBuffering;
    h.native.currentStatus.playbackState = isBuffering ? 'buffering' : 'ready';
    h.api.toggle(); await tick();
    assert.deepEqual(h.output, ['play']);
    assert.deepEqual(h.loads, []);
  }
});

test('queued full writes serialize, account ABA revokes ownership, and old completions cannot create a checkpoint', async () => {
  const h = harness(), pending = deferred<void>(); h.hold(pending.promise); h.api.save(true); await tick();
  h.auth.setState({ auth: h.b }); h.auth.setState({ auth: h.a }); assert.equal(h.api.current(), false);
  h.state.setState({ queue: [{ id: 'new' }], index: 0, positionSec: 30 }); h.api.save(true);
  pending.resolve(); await h.flush();
  const actual = JSON.parse([...h.disk.values()][0]); assert.equal(actual.queue[0].id, 'new');
  assert.equal(h.checkpoints.length, 0); h.api.save(true); await h.flush(); assert.equal(h.checkpoints[0].identity.songId, 'new');
});

test('a failed full write retries the full metadata before accepting any position-only write', async () => {
  const h = harness(); h.fail(true); h.api.save(true); await h.flush(); assert.equal(h.disk.size, 0);
  h.state.setState({ positionSec: 25 }); h.fail(false); h.api.save(true); await h.flush();
  assert.equal(h.writes.length, 2); assert.equal(h.checkpoints.length, 0);
  h.api.save(true); await h.flush(); assert.equal(h.checkpoints.length, 1);
});

test('clearing writes a tombstone and removes the old checkpoint rather than reviving a completed queue', async () => {
  const h = harness(); h.api.save(true); await h.flush(); h.api.save(true); await h.flush(); assert.equal(h.positions.size, 1);
  h.state.setState({ queue: [], index: 0, positionSec: 0 }); h.api.clear(); await h.flush();
  assert.equal(h.positions.size, 0); assert.deepEqual(h.writes.at(-1).data.queue, []);
  assert.equal(await h.api.restore(), true); assert.equal(h.loads.length, 0);
});

test('a sidecar read cannot seek over a new manual queue or reset while disk IO was pending', async () => {
  const h = harness(); h.api.save(true); await h.flush(); h.state.setState({ queue: [], index: 0 });
  const pending = deferred<any>(); h.checkpointRead(pending.promise); const restore = h.api.restore(); await tick();
  h.state.setState({ queue: [{ id: 'user-choice' }], positionSec: 11 }); h.api.cancel();
  pending.resolve({ positionSec: 90, savedAt: 2_000_000 }); await restore;
  assert.equal(h.loads.length, 0); assert.equal(h.seeks.length, 0); assert.equal(h.state.getState().queue[0].id, 'user-choice');
});
