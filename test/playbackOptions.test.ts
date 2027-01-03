import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { smartOverlapSeconds } from '../src/lib/trackTransition';
import { spokenResumePosition } from '../src/lib/spokenPlayback';
import { followsOnAlbum } from '../src/lib/albumOrder';

const source = ts.createSourceFile('player.ts', readFileSync(new URL('../src/store/player.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
function load(name: string, context: Record<string, unknown>) {
  const fn = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(fn);
  const code = ts.transpileModule(fn.getText(source) + '\nexports.invoke=' + name, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const api: Record<string, any> = {};
  runInNewContext(code, { ...context, exports: api });
  return api.invoke;
}

test('smart overlap respects the wall clock, whole bars, short tracks, and missing BPM', () => {
  assert.equal(smartOverlapSeconds(7, 180, 120, 120, 1), 6);
  assert.equal(smartOverlapSeconds(7, 180, 120, 120, 2), 7);
  assert.equal(smartOverlapSeconds(7, 180, 120, undefined, 1), 7);
  assert.equal(smartOverlapSeconds(8, 180, 8, NaN, 1), 2);
  assert.equal(smartOverlapSeconds(8, 180, 1, 120, 1), 0);
  assert.equal(smartOverlapSeconds(8, 180, 120, 120, 0), 0);
});

test('crossfade starts once eligible and leaves album joins, speech, sleep, A–B and saved pairs alone', () => {
  const queue = [{ id: 'a', bpm: 120, track: 1, albumId: 'one', duration: 100 },
    { id: 'b', track: 2, albumId: 'two', duration: 150 }];
  const settings = { crossfadeSec: 7, crossfadeMode: 'smart' };
  const state = { queue, index: 0, durationSec: 100, sleepAtSongEnd: false };
  const fades: number[] = [];
  let selected = false, spoken = false, loop = false, manual = 0;
  const run = load('maybeStartCrossfade', {
    useSettings: { getState: () => settings }, usePlayerStore: { getState: () => state },
    useRepeatSection: { getState: () => ({ section: loop }) }, followsOnAlbum, smartOverlapSeconds,
    fadingOut: null, handoffReserve: null, currentTrackTuning: () => null, remoteKind: () => null,
    sleepFadeTimer: null, nextIndex: () => 1, selectedTrackTransition: () => selected ? {} : undefined,
    runSavedTransition: () => manual++, dropTransitionReserve() {}, silenceEffectiveEnd: () => 100,
    streamOffsetSec: 0, speedFor: () => 1, isSpokenContent: () => spoken,
    startCrossfade: (_index: number, seconds: number) => fades.push(seconds),
  });
  const tick = (currentTime: number) => run({ playing: true, currentTime });
  tick(93); assert.deepEqual(fades, []);
  tick(94); assert.deepEqual(fades, [6]);
  settings.crossfadeMode = 'fixed'; tick(93); assert.deepEqual(fades, [6, 7]);
  queue[1].albumId = 'one'; tick(97); queue[1].albumId = 'two';
  spoken = true; tick(97); spoken = false;
  state.sleepAtSongEnd = true; tick(97); state.sleepAtSongEnd = false;
  loop = true; tick(97); loop = false;
  selected = true; tick(97);
  assert.equal(manual, 1);
  assert.deepEqual(fades, [6, 7]);
});

test('spoken rewind is bounded by the intro, time away and sleep limit', () => {
  assert.equal(spokenResumePosition(60, 5, 60, 0, false), 60);
  assert.equal(spokenResumePosition(60, 60, 60, 0, false), 55);
  assert.equal(spokenResumePosition(60, 600, 60, 0, false), 45);
  assert.equal(spokenResumePosition(400, 36000, 60, 0, false), 340);
  assert.equal(spokenResumePosition(60, 2, 60, 0, true), 30);
  assert.equal(spokenResumePosition(65, 7200, 60, 60, false), 60);
  assert.equal(spokenResumePosition(30, 7200, 60, 60, false), 30);
  assert.equal(spokenResumePosition(65, 7200, 0, 60, true), 65);
});

test('rewind is consumed once, never after a manual seek, new source, buffering or a profile change', () => {
  const state = { positionSec: 200, isPlaying: true, isBuffering: false };
  const song = { id: 'book' }, targets: number[] = [];
  let now = 0, profile = 'A', music = false;
  const context = {
    useSettings: { getState: () => ({ spokenRewindLimitSec: 60 }) }, Date: { now: () => now },
    useRepeatSection: { getState: () => ({ section: null }) }, currentSong: () => song,
    isSpokenContent: () => !music, needsOffsetSeek: () => false, remoteKind: () => null, songOver: () => false,
    profileScopeId: () => profile, seekActive: (n: number) => targets.push(n), spokenResumePosition,
  };
  const name = 'observeSpokenPause';
  const fn = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  const api: Record<string, any> = {};
  runInNewContext(ts.transpileModule('let spokenPause, loadToken=0, resumeSeekGeneration=0; ' + fn.getText(source) +
    '\nexports.run=observeSpokenPause; exports.seek=()=>resumeSeekGeneration++; exports.load=()=>loadToken++;', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: api, ...context });
  const pause = () => { api.run({ ...state, isPlaying: false }, state); now += 60_000; };
  const resume = () => api.run(state, { ...state, isPlaying: false });
  pause(); resume(); resume(); assert.deepEqual(targets, [195]);
  pause(); api.seek(); resume();
  pause(); api.load(); resume();
  pause(); profile = 'B'; resume();
  state.isBuffering = true; pause(); state.isBuffering = false; resume();
  music = true; pause(); resume();
  assert.deepEqual(targets, [195]);
});

test('speech defaults are independent from music speed and per-show off is respected', () => {
  const settings = { spokenDefaultSpeed: 1.5, spokenShortenSilence: true, spokenEnhanceVoice: true };
  let custom: object = {}, spoken = true;
  const ctx = { useSettings: { getState: () => settings }, spokenSettingsKey: () => spoken ? 'show' : undefined,
    getPodcastPreferences: () => custom, Platform: { OS: 'android' }, spokenRateRequest: undefined, tuningFor: () => null };
  const speed = load('speedFor', ctx), effects = load('speechSettingsFor', ctx);
  const state = { speed: 0.75 };
  assert.equal(speed({}, state), 1.5);
  assert.equal(effects({}).enhanceVoice, true);
  custom = { speed: 2.25, enhanceVoice: false };
  assert.equal(speed({}, state), 2.25);
  assert.equal(effects({}).enhanceVoice, false);
  assert.equal(effects({}).shortenSilence, true);
  spoken = false;
  assert.equal(speed({}, state), 0.75);
  assert.equal(effects({}), undefined);
});

test('the lock screen favorite is cleared once and can be shown again without a track change', () => {
  const settings = { lockScreenFavorite: true };
  const updates: (boolean | null)[] = [];
  const player = { setLockScreenFavorite: (value: boolean | null) => updates.push(value) };
  const sync = load('applyLockScreenFavorite', { lockFavoriteSent: new WeakMap(), favoriteState: () => true,
    favoriteLabel: () => 'Unlike', useSettings: { getState: () => settings } });
  const song = { id: 'song' };
  sync(player, song); settings.lockScreenFavorite = false; sync(player, song); sync(player, song);
  settings.lockScreenFavorite = true; sync(player, song);
  assert.deepEqual(updates, [true, null, true]);
});
