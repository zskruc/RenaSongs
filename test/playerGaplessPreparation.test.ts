import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.createSourceFile('player.ts', readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
function production(name: string) {
  const node = source.statements.find((item): item is ts.FunctionDeclaration => ts.isFunctionDeclaration(item) && item.name?.text === name)!;
  return ts.transpileModule(`${node.getText(source)}\nexports.run=${name}`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

test('download-only podcast episodes advance through the normal resume path', () => {
  const state: { queue: { id: string; podcastChannelId?: string }[]; index: number } = {
    queue: [{ id: 'downloaded-episode', podcastChannelId: 'show' }, { id: 'next-episode', podcastChannelId: 'another-show' }],
    index: 0,
  };
  const settings = { crossfadeSec: 0, gaplessEnabled: true };
  let selected = false;
  let tuning = false;
  const exports: Record<string, any> = {};
  runInNewContext(production('gaplessReady'), { exports, useSettings: { getState: () => settings },
    usePlayerStore: { getState: () => state }, useRepeatSection: { getState: () => ({ section: null }) },
    remoteKind: () => null, silenceTailManaged: () => false, chapterStoppedLoad: 0, loadToken: 1,
    tuningFor: () => tuning ? { rate: 0.75, semitones: 2 } : null,
    nextIndex: () => 1, selectedTrackTransition: () => selected, transitionPreview: null,
    usePlaybackAdaptations: { getState: () => ({ transitions: selected ? new Map([['pair', {}]]) : new Map() }) } });
  assert.equal(exports.run(), false);
  state.queue = [{ id: 'local-music' }, { id: 'next-song' }];
  assert.equal(exports.run(), true);
  settings.gaplessEnabled = false;
  assert.equal(exports.run(), false);
  settings.gaplessEnabled = true;
  tuning = true;
  assert.equal(exports.run(), false, 'a native item must not inherit the previous song’s tuning');
  tuning = false;
  selected = true;
  assert.equal(exports.run(), false);
});

test('actual repeat status reconciliation ignores queued null when the synchronous native status still owns A-B', () => {
  for (const [native, live, clears] of [[{ startSec: 5, endSec: 10 }, false, 0], [null, false, 1], [null, true, 1]] as const) {
    const state = { section: { profile: 'A', songId: 'song', start: 5, end: 10 } as object | null };
    let reset = 0;
    const exports: Record<string, any> = {};
    runInNewContext(production('onStatus'), { exports,
      useRepeatSection: { getState: () => state, setState: (patch: typeof state) => { Object.assign(state, patch); reset++; } },
      profileScopeId: () => 'A', currentSong: () => ({ id: 'song' }), usePlayerStore: { getState: () => ({}) },
      activePlayer: () => ({ currentStatus: { abRepeat: native } }), applyLoop() {}, scheduleNextSource() {},
      beat() {}, expectedAudioBeatIntervalMs: 500, remoteKind: () => 'controlled-early-return',
    });
    exports.run({ abRepeat: null }, live); assert.equal(reset, clears);
    assert.equal(state.section === null, clears === 1);
  }
});

test('actual gapless loudness completion cannot revive a finished source, an obsolete owner or an A-B section', async () => {
  for (const replacement of ['none', 'owner', 'section', 'ended'] as const) {
    const next = { id: 'next' }, queue = [{ id: 'current' }, next], state = { queue, index: 0, repeat: 'off' };
    let owner: object = {}, section: object | null = null, reject!: (error: Error) => void;
    const sources: unknown[] = [], settings = { replayGain: 'track' }, exports: Record<string, any> = {};
    const player = { setNextSource: (value: unknown) => sources.push(value), clearNextSource() {} };
    const context: Record<string, any> = { exports, preparingNext: null, queuedNext: null,
      activeSourceGeneration: 1, finishedSourceGeneration: -1, queueNeedsSource: undefined,
      activePlayer: () => player, usePlayerStore: { getState: () => state }, useRepeatSection: { getState: () => ({ section }) },
      useSettings: { getState: () => settings }, useAuthStore: { getState: () => ({ auth: owner }) }, profileScopeId: () => 'A',
      gaplessReady: () => true, nextIndex: () => 1, gaplessSettingsKey: () => 'same', currentSong: () => queue[0],
      sourceFor: (song: unknown) => song, streamOffsetSec: 0,
      prepareLoudnessSnapshot: () => new Promise<void>((_resolve, fail) => { reject = fail; }),
    };
    runInNewContext(production('scheduleNextSource'), context);
    exports.run(); assert.deepEqual(sources, []);
    if (replacement === 'owner') owner = {};
    if (replacement === 'section') section = { start: 5, end: 10 };
    if (replacement === 'ended') context.finishedSourceGeneration = context.activeSourceGeneration;
    reject(new Error('Controlled cache failure'));
    for (let tick = 0; tick < 4; tick++) await Promise.resolve();
    assert.equal(sources.length, replacement === 'none' ? 1 : 0);
    if (replacement === 'none') assert.equal(sources[0], next);
    assert.equal(context.preparingNext, null);
  }
});

test('an ended native source is never given the new queue’s second song', () => {
  const queue = [{ id: 'new album first' }, { id: 'new album second' }];
  const state = { queue, index: 0, savedQueueId: 'new album', repeat: 'off' };
  const operations: unknown[] = [], exports: Record<string, any> = {};
  const player = { setNextSource: (source: unknown) => operations.push(source), clearNextSource: () => operations.push('clear') };
  const context = {
    exports, preparingNext: null, queuedNext: { index: 2, id: 'old album second' },
    activeSourceGeneration: 1, finishedSourceGeneration: 1, queueNeedsSource: undefined,
    activePlayer: () => player, usePlayerStore: { getState: () => state }, useRepeatSection: { getState: () => ({ section: null }) },
    useSettings: { getState: () => ({ replayGain: 'off' }) }, useAuthStore: { getState: () => ({ auth: null }) },
    gaplessReady: () => true, nextIndex: () => 1, gaplessSettingsKey: () => '', profileScopeId: () => 'A',
    sourceFor: (song: unknown) => song, streamOffsetSec: 0,
  };
  runInNewContext(production('scheduleNextSource'), context);
  exports.run();
  assert.deepEqual(operations, ['clear']);
  context.activeSourceGeneration++;
  exports.run();
  assert.deepEqual(operations, ['clear', queue[1]]);
});

test('saved transitions prepare the incoming file silently and only hand off after the seek is ready', () => {
  const queue = [{ id: 'outgoing' }, { id: 'incoming' }], state = { queue, index: 0 };
  const timings = { outgoingSec: 100, incomingSec: 12, fadeSec: 3 };
  const exports: Record<string, any> = {}, operations: unknown[][] = [];
  const player = { volume: 1, loop: true, currentStatus: { isLoaded: false, isBuffering: true, currentTime: 0 },
    pause: () => operations.push(['pause']), play: () => operations.push(['play']),
    seekTo: async (sec: number) => { operations.push(['seek', sec]); } };
  runInNewContext(production('runSavedTransition'), { exports, transitionReserve: null, transitionPreview: null, activeIdx: 0,
    activeSourceGeneration: 0, ensurePlayer: () => player, sourceFor: (song: unknown) => song,
    replaceSource: (_: unknown, song: unknown) => operations.push(['replace', song]), applySpeed() {},
    takeOverCrossfade: (owner: unknown, index: number, incoming: unknown, fade: number, position: number, interval: number) => {
      assert.equal(owner, state); assert.equal(incoming, player); operations.push(['handoff', index, fade, position, interval]);
    },
  });
  exports.run(state, 1, timings, 94);
  assert.deepEqual(operations, []);
  exports.run(state, 1, timings, 97);
  assert.equal(player.volume, 0);
  assert.deepEqual(operations, [['pause'], ['replace', queue[1]], ['seek', 12]]);
  exports.run(state, 1, timings, 100);
  assert.equal(operations.length, 3, 'unready input leaves the original player running');
  player.currentStatus = { isLoaded: true, isBuffering: false, currentTime: 12 };
  exports.run(state, 1, timings, 100.25);
  assert.deepEqual(operations.slice(3), [['play'], ['handoff', 1, 2.75, 12, 32]]);
});
