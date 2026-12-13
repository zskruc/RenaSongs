import { captureSnapshot, restoreSnapshot } from '../src/lib/playerSnapshot';
import { cueDeletionBlocked } from '../src/lib/cueDeletionLease';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { dealt, shuffleOn } from '../src/lib/queue';
import { unshuffleQueue } from '../src/lib/unshuffleQueue';
import { weightedShuffle, type ShuffleMode } from '../src/lib/weightedShuffle';
import type { Song } from '../src/api/subsonic';
import { sessionSpace, shuffleLinkedGroups } from '../src/lib/listeningTools';
import { savedShuffleTransitions, shuffleAfterManualTracks, trackTransitionKey, type TrackTransition } from '../src/lib/trackTransition';

const source = readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('player.ts', source, ts.ScriptTarget.Latest, true);
const deal = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'dealPlayerSongs')!.getText(ast);
const actions: Record<string, string> = {};
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && ['playQueue', 'toggleShuffle'].includes(node.name.getText(ast))) actions[node.name.getText(ast)] = node.initializer.getText(ast);
  ts.forEachChild(node, visit);
}
visit(ast);
const code = ts.transpileModule(`${deal}\nexports.deal=dealPlayerSongs;exports.play=${actions.playQueue};exports.toggle=${actions.toggleShuffle};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
function harness(mode: ShuffleMode, disliked = new Set<string>(), transitions?: ReadonlyMap<string, TrackTransition>) {
  const state: any = { queue: [], index: 0, shuffle: false, originalQueue: null, source: null, sourceHref: null, queuedCount: 0 };
  const policies: ShuffleMode[] = [], local = { one: 100 };
  const noop = () => {};
  const api: Record<string, any> = {};
  const auth = {};
  let generation = 0;
  runInNewContext(code, { captureSnapshot, restoreSnapshot, cueDeletionBlocked, exports: api, listeningIntent: 0, get: () => state, set: (value: object) => Object.assign(state, value),
    newPlaybackQueueGeneration: () => `queue-${++generation}`, playedSavedQueueId: undefined, installingSavedQueueId: undefined,
    loadToken: 0, resumeSeekGeneration: 0, savedQueueScope: () => 'test-profile',
    usePlayerStore: { getState: () => state }, useAuthStore: { getState: () => ({ auth, offline: false }) },
    getShuffleMode: () => mode, ownedPlayCounts: () => local, isAudiobookTrack: (song: Song | null) => song?.genre === 'audiobook',
    rememberListeningState: noop, currentListeningSource: () => undefined, sessionSpace, currentSong: (value: any) => value.queue[value.index] ?? null, shuffleLinkedGroups,
    dealt, shuffleOn, unshuffleQueue, isDislikedSong: (song: Song) => disliked.has(song.id),
    scopedPlaybackAdaptations: () => transitions ? { followTransitionsOnShuffle: true, transitions, disliked } : undefined,
    savedShuffleTransitions, shuffleAfterManualTracks, transitionMusic: (song: Song) => !!song.localUri,
    useToast: { getState: () => ({ show: noop }) }, tg: (value: string) => value,
    weightedShuffle: (songs: Song[], policy: ShuffleMode, counts: object) => { assert.equal(counts, local); policies.push(policy); return weightedShuffle(songs, policy, counts, () => .5); },
    remoteKind: () => null, contextKey: () => null, forgetHistoryOf: noop, pushHistory: noop, attachAppState: noop,
    cancelPlaybackRecovery: noop, autoplayFetchedFor: null, autoplayRound: null, artistFill: null,
    streamWarming: { beginQueue: () => ({}), release: () => true, owns: () => true },
    parkLongFormSource: noop, queueOrigin: null, loadIndex: async () => true, warmUpcoming: noop, scheduleSync: noop,
  });
  return { api, state, policies };
}
const songs: Song[] = [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two' }, { id: 'two', title: 'Second occurrence' }];
test('the actual queue shuffle button deals with the selected preference and retains duplicate occurrences', async () => {
  const h = harness('rareSongs'); assert.equal(await h.api.play(songs, 0, undefined, undefined, { shuffled: true }), true);
  assert.deepEqual(h.policies, ['rareSongs']);
  assert.equal(h.state.queue.length, songs.length); assert.equal(h.state.queue.filter((song: Song) => song.id === 'two').length, 2);
  assert.equal(h.state.shuffle, false, 'list shuffle must not change the persistent shuffle mode');
});
test('shuffle mode keeps the tapped song first and unshuffle restores the original album order', async () => {
  const h = harness('frequentArtists'); h.state.shuffle = true;
  await h.api.play(songs, 1);
  assert.equal(h.state.queue[0], songs[1]); assert.equal(h.state.originalQueue, songs); assert.deepEqual(h.policies, ['frequentArtists']);
  h.api.toggle(); assert.equal(h.state.shuffle, false); assert.deepEqual(h.state.queue, songs); assert.equal(h.state.index, 1); assert.equal(h.state.queue[h.state.index], songs[1]); assert.equal(h.state.originalQueue, null);
});
test('ordered books/podcasts bypass music preferences, while a normal toggle invokes the policy', async () => {
  const h = harness('rareArtists'); h.state.shuffle = true;
  await h.api.play(songs, 1, undefined, undefined, { ordered: true });
  assert.equal(h.state.queue, songs); assert.equal(h.state.index, 1); assert.deepEqual(h.policies, []);
  h.api.toggle(); assert.deepEqual(h.policies, ['rareArtists']); assert.equal(h.state.queue[0], songs[1]);
});
test('ordinary random mode and live/book queues retain their existing uniform path', () => {
  const uniform = harness('uniform'); uniform.api.deal(songs); assert.deepEqual(uniform.policies, []);
  for (const fields of [{ podcastChannelId: 'pod' }, { url: 'https://station' }, { genre: 'audiobook' }]) {
    const h = harness('rareSongs'); h.api.deal([{ ...songs[0], ...fields }, songs[1]]); assert.deepEqual(h.policies, []);
  }
});
test('list shuffle skips a disliked choice while an explicit song tap still starts it', async () => {
  const h = harness('rareSongs', new Set(['two']));
  assert.equal(await h.api.play(songs, 0, undefined, undefined, { shuffled: true }), true);
  assert.equal(h.state.queue[h.state.index].id, 'one');
  assert.equal(await h.api.play(songs, 1), true);
  assert.equal(h.state.queue[h.state.index].id, 'two');
  const all = harness('rareSongs', new Set(['one', 'two']));
  assert.equal(await all.api.play(songs, 0, undefined, undefined, { shuffled: true }), false);
  assert.equal(all.state.queue.length, 0);
});

test('shuffle follows eligible saved fades and keeps manually queued tracks at the head', async () => {
  const [a, b, c, d, e] = Array.from({ length: 5 }, (_, index): Song => ({
    id: String(index), title: `Track ${index}`, localUri: `file:///track-${index}.flac`, duration: 90,
  }));
  const fade = { outgoingSec: 85, incomingSec: 2, fadeSec: 4 };
  const transitions = new Map([
    [trackTransitionKey(a.id, b.id), fade],
    [trackTransitionKey(d.id, e.id), fade],
  ]);
  const h = harness('uniform', new Set(), transitions);
  h.state.shuffle = true;
  await h.api.play([c, a, d, b, e], 1);
  assert.equal(h.state.queue[0], a);
  assert.equal(h.state.queue[1], b);
  assert.equal(h.state.queue.indexOf(e), h.state.queue.indexOf(d) + 1);

  h.state.shuffle = false;
  h.state.queue = [c, a, { ...d, queued: true }, b, e];
  h.state.index = 1;
  h.state.queuedCount = 1;
  h.api.toggle();
  assert.equal(h.state.queue[0], a);
  assert.equal(h.state.queue[1].id, d.id);
  assert.equal(h.state.queue[2], e);
  assert.equal(h.state.queuedCount, 1);
  assert.equal(h.state.queue.length, 5);

  const absent = trackTransitionKey(a.id, 'other-source');
  assert.deepEqual(savedShuffleTransitions([a, b], new Map([[absent, fade], [trackTransitionKey(a.id, b.id), fade]]),
    (song) => song.id !== b.id), []);
});
