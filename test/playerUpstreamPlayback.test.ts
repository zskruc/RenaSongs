import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8');
function run(section: string, next: string, expression: string, globals: Record<string, unknown>) {
  const start = source.indexOf(section), end = source.indexOf(next, start + 1);
  assert.ok(start >= 0 && end > start);
  const script = `${source.slice(start, end)}\n${expression}`;
  return runInNewContext(ts.transpileModule(script, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, globals);
}

test('a song-count timer spends one occurrence per native finish and ignores repeat events for the same source', () => {
  const state = { sleepSongsLeft: 3, sleepAtSongEnd: false };
  let stopped = 0;
  const scope = { activeSourceGeneration: 1, activePlayer: () => ({ currentStatus: { currentTime: 180 } }),
    usePlayerStore: { getState: () => state, setState: (value: Partial<typeof state>) => Object.assign(state, value) },
    handleSleepAtSongEnd: () => { stopped++; return true; } };
  const finish = run('function songCountSleepState(', 'function handleSleepAtSongEnd(', 'finishSongCount', scope);
  const event = { currentTime: 180 };
  assert.equal(finish(event), false);
  assert.equal(state.sleepSongsLeft, 2);
  assert.equal(finish(event), true);
  assert.equal(state.sleepSongsLeft, 2);
  scope.activeSourceGeneration++;
  assert.equal(finish(event), false);
  assert.equal(state.sleepSongsLeft, 1);
  assert.equal(state.sleepAtSongEnd, true);
  scope.activeSourceGeneration++;
  assert.equal(finish(event), true);
  assert.equal(stopped, 1);
});

test('native gapless advancement spends an occurrence even for two identical consecutive tracks', () => {
  const first = { id: 'same', title: 'First occurrence' }, second = { id: 'same', title: 'Second occurrence' };
  const state = { queue: [first, second], index: 0, sleepSongsLeft: 2, sleepAtSongEnd: false };
  const p = { volume: 1 };
  const noop = () => {};
  const scope = { queuedNext: { id: 'same', index: 1 }, activePlayer: () => p, bump: noop, pushHistory: noop,
    consumeQueuedOnIndexChange: noop, pendingSeek: null, setStreamOffset: noop, applyLoop: noop, sourceHasLength: null,
    scrobbledThisTrack: false, sleepFadeTimer: null, pauseFadeTimer: null, effectiveVolume: () => 1, applySpeed: noop,
    applyLockScreen: noop, onTrackChanged: noop, localSourceFor: () => 'local', scheduleNextSource: noop, activeSourceGeneration: 1,
    songCountSleepState: (left: number) => ({ sleepSongsLeft: left, sleepAtSongEnd: left === 1 }),
    usePlayerStore: { getState: () => state, setState: (value: Partial<typeof state>) => Object.assign(state, value) } };
  const advance = run('function onTrackTransition()', '// Crossfade on/off decides', 'onTrackTransition', scope);
  advance();
  assert.equal(state.index, 1);
  assert.equal(state.sleepSongsLeft, 1);
  assert.equal(state.sleepAtSongEnd, true);
  advance();
  assert.equal(state.sleepSongsLeft, 1);
});

function silentResume() {
  const song = { id: 'song' }, other = { id: 'other' };
  const state = { queue: [song, other], index: 0 };
  const p = { currentStatus: { isLoaded: true, currentTime: 70, isBuffering: false, playing: false, didJustFinish: false } };
  let pending: (() => void) | undefined;
  const loads: { index: number; options: { seconds: number; current: () => boolean } }[] = [];
  const auth = { auth: {}, offline: false, offlineSource: null };
  const scope = {
    pendingSeek: null, usePlayerStore: { getState: () => state }, currentSong: () => state.queue[state.index],
    queueRequestOwner: () => ({ seek: 0, ...auth, scope: 'profile', load: 6, index: state.index }),
    listeningIntent: 1, resumeSeekGeneration: 0, useAuthStore: { getState: () => auth }, profileScopeId: () => 'profile',
    activePlayer: () => p, remoteKind: () => null, loadToken: 6, playbackOutage: { pending: false }, streamOffsetSec: 0,
    playbackIsRunning: () => p.currentStatus.playing && !p.currentStatus.isBuffering, bump: () => {}, needsOffsetSeek: () => false,
    setTimeout: (fn: () => void) => { pending = fn; return 1; }, clearTimeout: () => { pending = undefined; },
    loadIndex: async (index: number, _auto: boolean, _ticket: unknown, options: typeof loads[number]['options']) => { loads.push({ index, options }); },
  };
  const arm = run('let silentResumeTimer:', 'function cancelPlaybackRecovery()', 'checkSilentResume', scope);
  arm(p, 70);
  return { p, state, song, other, loads, scope, fire: () => pending?.() };
}

test('silent resume checks once, passes the paused position to the source load, and rejects a reordered occurrence', () => {
  const probe = silentResume();
  probe.fire();
  assert.equal(probe.loads.length, 1);
  assert.equal(probe.loads[0].options.seconds, 70);
  assert.equal(probe.loads[0].options.current(), true);
  probe.state.queue = [probe.other, probe.song];
  probe.state.index = 1;
  assert.equal(probe.loads[0].options.current(), false);
});

test('silent resume leaves working, buffering, intervening-seek and changed-intent playback alone', () => {
  for (const intervene of [
    (probe: ReturnType<typeof silentResume>) => { probe.p.currentStatus.playing = true; },
    (probe: ReturnType<typeof silentResume>) => { probe.p.currentStatus.isBuffering = true; },
    (probe: ReturnType<typeof silentResume>) => { probe.scope.resumeSeekGeneration++; },
    (probe: ReturnType<typeof silentResume>) => { probe.scope.listeningIntent++; },
  ]) {
    const probe = silentResume(); intervene(probe); probe.fire();
    assert.equal(probe.loads.length, 0);
  }
});
