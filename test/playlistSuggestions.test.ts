import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createStore } from 'zustand/vanilla';
import ts from 'typescript';

import type { Song } from '../src/api/subsonic';
import { songContentKind } from '../src/lib/contentKind';
import { MAX_UNTAGGED_RADIO_TRACKS, musicAffinity, musicGenreTags, radioTrackAffinity } from '../src/lib/musicAffinity';
import { dealt, handAdded } from '../src/lib/queue';

const track = (id: string, fields: Partial<Song> = {}): Song => ({ id, title: id, duration: 180, ...fields });
const playerSource = ts.createSourceFile('player.ts', readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const playlistSource = ts.createSourceFile('playlist.tsx', readFileSync(new URL('../src/app/playlist/[id].tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
function declarations(ast: ts.SourceFile, names: string[]) {
  return names.map((name) => {
    const node = ast.statements.find((value) => ts.isFunctionDeclaration(value) && value.name?.text === name);
    assert.ok(node, name);
    return node.getText(ast);
  }).join('\n');
}
function run(code: string, globals: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, ...globals });
  return exports;
}

let action = '';
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(playerSource) === 'playSuggestedNow') action = node.initializer.getText(playerSource);
  ts.forEachChild(node, visit);
}
visit(playerSource);
assert.ok(action);
const production = `let openListLoad;\n${declarations(playerSource, ['loadIndex', 'loadIndexSource', 'isOpenListTrack', 'remoteLoadIndex', 'jukeboxUpcoming'])}\nexports.play=${action};`;

function deferred() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  return { release, waiting };
}

function playerHarness(output: null | 'upnp' | 'jukebox' = null, initial: Song[] | undefined = undefined) {
  const before = initial ?? [track('same', { title: 'Previous copy' }), track('current'), track('manual', { queued: true }),
    track('same', { title: 'Previously queued copy', queued: true }), track('tail')];
  const store = createStore<any>(() => ({ queue: before, index: 1, queuedCount: 2, positionSec: 50, durationSec: 180,
    isPlaying: false, savedQueueId: 'existing', sourceHref: '/playlist/playing', repeat: 'off' }));
  const wait = deferred(), noop = () => {}, playedSources: Song[] = [], actions: unknown[][] = [], history: Song[][] = [], toasts: string[] = [];
  const state = store.getState;
  let failSource = false, epoch = 0;
  const oldAuth = {}, auth = { auth: oldAuth, offline: false };
  const native = { play: () => actions.push(['play']), volume: 1 };
  const api = run(production, {
    get: state, usePlayerStore: store, useAuthStore: { getState: () => auth }, profileScopeId: () => `profile:${epoch}`,
    captureLyricOwner: () => { const at = epoch; return () => at === epoch; }, remoteKind: () => output,
    useSettings: { getState: () => ({ replayGain: 'off' }) },
    useEqualizer: { getState: () => ({ hydrate: () => wait.waiting }) }, ensureAudioMode: async () => {},
    streamWarming: { beginSource: () => ({}), sourceReady: noop, releaseSource: () => true }, warmUpcoming: noop,
    loadToken: 0, listeningIntent: 0, resumeSeekGeneration: 0, pendingSeek: null, awaitingSpeculativeSource: null,
    sourceHasLength: true, scrobbledThisTrack: true, activeIdx: 0,
    bootQuiet: true, endBootQuiet: noop, cutCrossfade: noop, cancelPlaybackRecovery: noop, setStreamOffset: noop,
    scheduleNextSource: noop, handAdded, isDislikedSong: () => false, cueDeletionBlocked: () => false,
    isSpokenContent: (song: Song) => songContentKind(song) !== 'music',
    currentSong: (value: ReturnType<typeof state>) => value.queue[value.index], spokenSettingsKey: () => undefined,
    localSourceFor: () => undefined, playableOffline: () => false, podcastProgressVersion: () => 0,
    consumeQueuedOnIndexChange: () => { throw new Error('Suggestion must consume only its newly inserted occurrence'); },
    ensurePlayer: () => native, applyLockScreen: noop, applyLoop: noop, applySpeed: noop,
    effectiveVolume: () => 1, sourceFor: (song: Song) => song, maybeAnalyzeMissingLoudness: noop,
    replaceSource: (_native: unknown, song: Song) => {
      if (failSource) throw new Error('Native source refused');
      playedSources.push(song);
    },
    pushHistory: () => history.push(state().queue), beginLongFormTrack: noop,
    onTrackChanged: (song: Song) => actions.push(['ui', song.title]),
    bump: noop, note: noop, errorTag: String, tg: String, useToast: { getState: () => ({ show: (message: string) => toasts.push(message) }) },
    isJukeboxActive: () => output === 'jukebox',
    jukeboxLoad: async (next: Song, autoplay: boolean, start: number, tail: Song[], index: number) => {
      actions.push(['jukebox', next.title, autoplay, start, Array.from(tail, (song) => song.title), index]); return true;
    },
    loadUpnpRemoteTrack: async (next: { queue: Song[]; index: number; positionSec: number }, autoplay: boolean, current: () => boolean) => {
      assert.ok(current()); actions.push(['upnp', next.queue[next.index].title, autoplay, next.positionSec,
        Array.from(next.queue.slice(next.index + 1), (song) => song.title), next.index]); return true;
    },
  });
  store.setState({ playQueue: async (songs: Song[], start: number) => { actions.push(['empty', songs[0].id, start]); return true; } });
  return { before, state, store, auth, wait, playedSources, history, actions, toasts,
    play: (song: Song): Promise<boolean> => api.play(song), fail: () => { failSource = true; }, switchAndBack: () => { epoch += 2; } };
}

test('the main player selects precisely the inserted occurrence, preserving earlier copies and the full queued block', async () => {
  const h = playerHarness(), song = track('same', { title: 'Tapped suggestion' });
  const playing = h.play(song);
  assert.equal(h.state().queue, h.before, 'the queued and playing rows wait for the accepted native source');
  h.wait.release(); assert.equal(await playing, true);
  assert.deepEqual(h.playedSources.map(({ title }) => title), ['Tapped suggestion']);
  assert.deepEqual(h.actions, [['play'], ['ui', 'Tapped suggestion']]);
  const state = h.state();
  assert.equal(state.queue[state.index].title, 'Tapped suggestion');
  assert.equal(state.index, 2); assert.equal(state.queuedCount, 2);
  assert.equal(state.positionSec, 0); assert.equal(state.savedQueueId, 'existing');
  assert.equal(state.sourceHref, '/playlist/playing');
  assert.deepEqual(Array.from(state.queue).filter((_, index) => index !== 2), h.before);
  assert.deepEqual(h.history, [h.before]);
});

test('a refused native source keeps the exact old queue, position and history', async () => {
  const h = playerHarness(); h.fail(); h.wait.release();
  assert.equal(await h.play(track('rejected')), false);
  assert.equal(h.state().queue, h.before); assert.equal(h.state().positionSec, 50);
  assert.equal(h.state().index, 1); assert.equal(h.state().queuedCount, 2);
  assert.deepEqual(h.history, []); assert.equal(h.toasts.length, 1);
});

test('a superseded suggestion or returning profile never installs an old source', async () => {
  const h = playerHarness(), old = h.play(track('old'));
  const latest = h.play(track('latest'));
  h.wait.release(); assert.equal(await old, false); assert.equal(await latest, true);
  assert.deepEqual(h.playedSources.map(({ id }) => id), ['latest']);
  const switched = playerHarness(), previousProfile = switched.play(track('stale'));
  switched.switchAndBack(); switched.wait.release(); assert.equal(await previousProfile, false);
  assert.equal(switched.state().queue, switched.before); assert.deepEqual(switched.playedSources, []);
});

test('the existing remote output gets the exact start and unchanged continuation, while an empty player starts a one-song queue', async () => {
  for (const output of ['upnp', 'jukebox'] as const) {
    const h = playerHarness(output);
    assert.equal(await h.play(track('same', { title: 'Tapped suggestion' })), true);
    assert.deepEqual(h.actions[0], [output, 'Tapped suggestion', true, 0, ['manual', 'Previously queued copy', 'tail'], 2]);
    assert.equal(h.state().index, 2); assert.equal(h.state().queuedCount, 2);
    assert.deepEqual(h.playedSources, []);
  }
  const empty = playerHarness(null, []);
  assert.equal(await empty.play(track('new')), true); assert.deepEqual(empty.actions, [['empty', 'new', 0]]);
});

test('the playlist suggestion query rejects duplicates, unrelated music, dislikes, spoken content and late responses', async () => {
  const seed = track('playlist', { artist: 'Band', genres: [{ name: 'Post-Punk' }, { name: 'New Wave' }] });
  const related = track('same-genre', { genre: '  new wave ' });
  const collaboration = track('same-artist', { genre: 'Rock', artists: [{ id: 'band', name: ' Band ' }] });
  const mocks = { musicAffinity, dealt, SEED_COUNT: 5, SEEDS_AT_ONCE: 2, SUGGESTION_MAX: 5, SIMILAR_PER_SEED: 6,
    currentContentClassifier: () => songContentKind, isDislikedSong: (song: Song) => song.id === 'disliked',
    getSimilarSongs: async () => [track('playlist'), related, related, collaboration, track('wrong', { genre: 'Country' }),
      track('disliked', { artist: 'Band' }), track('podcast', { artist: 'Band', mediaKind: 'podcast' })] };
  const api = run(`${declarations(playlistSource, ['fetchSuggestions'])}\nexports.fetch=fetchSuggestions;`, mocks);
  assert.deepEqual(Array.from(await api.fetch([seed], new Set([seed.id]), () => false)), [related, collaboration]);
  let reads = 0;
  assert.equal((await api.fetch([seed], new Set([seed.id]), () => ++reads > 1)).length, 0);
});

test('Navidrome suggestions preserve order and fail closed if the library answer is missing or stale', async () => {
  const owner = { serverType: 'navidrome' };
  const songs = [track('b'), track('outside'), track('a')];
  let enabled = ['music'];
  let lookup = async (_owner: object, _ids: string[], _folders: string[]) => new Set(['a', 'b']);
  const dataSource = ts.createSourceFile('data.ts', readFileSync(new URL('../src/api/data.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  const api = run(`${declarations(dataSource, ['filterSuggestedSongs'])}\nexports.filter=filterSuggestedSongs;`, {
    isOffline: () => false, currentMediaOwner: (auth: object) => auth === owner,
    enabledFolderIds: () => enabled, canListNative: () => true,
    Navidrome: { songIdsInLibraries: (...args: Parameters<typeof lookup>) => lookup(...args) },
  });
  assert.deepEqual(Array.from(await api.filter(owner, songs), (song: Song) => song.id), ['b', 'a']);
  lookup = async () => { throw new Error('disconnected'); };
  assert.equal((await api.filter(owner, songs)).length, 0);
  lookup = async () => { enabled = ['other']; return new Set(['a', 'b']); };
  assert.equal((await api.filter(owner, songs)).length, 0);
});

function songRadio(overrides: Record<string, unknown>) {
  return run(`${declarations(playerSource, ['radioCandidates'])}\nexports.radio=radioCandidates;`, {
    radioTrackAffinity, musicGenreTags, MAX_UNTAGGED_RADIO_TRACKS,
    dealt: (songs: Song[]) => [...songs], BATCH_SIZE: 12, MIN_RADIO_BATCH: 6, MAX_PER_ARTIST: 2,
    captureLyricOwner: () => () => true, currentContentClassifier: () => songContentKind,
    isDislikedSong: (song: Song) => song.id === 'disliked',
    getTopSongs: async () => [], getSimilarSongsForProfile: async () => [],
    filterSuggestedSongs: async (_owner: object, songs: Song[]) => songs,
    similarArtistCandidates: async () => ({ artists: [{ id: 'related', name: 'Related' }], songs: [] }),
    ...overrides,
  }).radio as (auth: object, seed: Song, have: Set<string>) => Promise<Song[]>;
}

test('song radio waits for matching genres, then accepts at most two untagged tracks from known artists', async () => {
  const seed = track('seed', { artist: 'Band', artistId: 'band', genre: 'Jazz', genres: [{ name: 'Fusion' }] });
  const styles: Array<string | undefined> = [];
  const known = { artistId: 'related', artist: 'Related' };
  const radio = songRadio({
    getSimilarSongsForProfile: async () => [
      track('wrong', { ...known, genre: 'Country' }), track('unrelated'), track('namesake', { ...known, artistId: 'different' }),
      track('first', { ...known, genre: ' ' }), track('first', known), track('second', { artist: ' BAND ' }),
      track('third', { artistId: 'band' }), track('disliked', known), track('spoken', { ...known, mediaKind: 'podcast' }),
    ],
    getRandomSongs: async (_limit: number, style?: string) => {
      styles.push(style);
      return style ? [] : [track('same-style', { ...known, genre: ' FUSION ' }), track('same-style-2', { genre: 'Jazz' })];
    },
  });
  const result = await radio({}, seed, new Set(['seed']));
  assert.deepEqual(Array.from(result, ({ id }) => id), ['same-style', 'same-style-2', 'first', 'second']);
  assert.deepEqual(styles, ['Jazz', 'Fusion', undefined]);
});

test('song radio skips untagged substitutes when the batch has enough genre matches', async () => {
  const seed = track('seed', { artistId: 'band', genre: 'Jazz' });
  const matching = Array.from({ length: 6 }, (_, index) => track(`match-${index}`, { artistId: `artist-${index}`, genre: 'Jazz' }));
  const radio = songRadio({
    getSimilarSongsForProfile: async () => [track('untagged', { artistId: 'band' }), ...matching],
    getRandomSongs: async () => [],
  });
  assert.deepEqual(Array.from(await radio({}, seed, new Set(['seed'])), ({ id }) => id), matching.map(({ id }) => id));
});

test('a compilation supplies style tags without treating every artist on it as related', async () => {
  const seed = track('seed', { artistId: 'band', albumId: 'compilation' });
  const radio = songRadio({
    getAlbum: async () => ({ songs: [track('album-style', { artistId: 'guest', genre: 'Jazz' })] }),
    getSimilarSongsForProfile: async () => [track('other-by-guest', { artistId: 'guest' }), track('untagged', { artistId: 'band' })],
    getRandomSongs: async () => [track('genre-match', { artistId: 'another', genre: 'Jazz' })],
  });
  assert.deepEqual(Array.from(await radio({}, seed, new Set(['seed'])), ({ id }) => id), ['genre-match', 'untagged']);
});
