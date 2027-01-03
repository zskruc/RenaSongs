import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { create as store } from 'zustand';
import ts from 'typescript';
import type { Song, SongLyrics } from '../src/api/subsonic';
import * as documents from '../src/lib/lyricDocuments';
import * as models from '../src/lib/metadata/models';
import { orderMetadataCandidates } from '../src/lib/metadata/matching';
import { parseTtml } from '../src/lib/ttml';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const code = ts.transpileModule(readFileSync(new URL('../src/hooks/useWordLyricDiscovery.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const song: Song = { id: '1', title: 'Sample', artist: 'Singer', album: 'One', duration: 120 };
const line: SongLyrics = { synced: true, lines: [{ start: 1000, value: 'A B' }] };
const words = parseTtml('<tt><body><p begin="00:01.0"><span begin="00:01.0">A </span><span begin="00:02.0">B</span></p></body></tt>')!;
function harness() {
  const auth = store(() => ({ auth: { id: 'a' }, offline: false, autoOffline: false }));
  const player = store(() => ({ song, isPlaying: true }));
  const prefs = store(() => ({ hydrated: true, exploreWordLyrics: true, lyricsSource: 'local' }));
  const state = { now: 0, searches: 0, lookups: 0, prefs: models.DEFAULT_METADATA_SETTINGS,
    pinned: null as string | null, edited: undefined as object | undefined, result: words, wait: Promise.resolve(),
    source: 'server', baseline: line as SongLyrics | null | undefined, enabled: true, options: ['Sample'], failed: false };
  const timers = new Set<() => void>();
  const modules: Record<string, unknown> = {
    react: React, '@/api/netGate': { isOfflineMode: () => false },
    '@/hooks/useForegroundEffect': { useForegroundEffect: (effect: () => void) => React.useEffect(effect, [effect]) },
    '@/lib/currentContentKind': { isSpokenContent: (track: Song) => track.mediaKind === 'audiobook' },
    '@/lib/localLibrary': { hashKey: (id: string) => 'hash:' + id },
    '@/lib/localCustomizations': { customizationScope: () => ({ profile: auth.getState().auth.id, source: 'server' }),
      readLocalCustomization: async () => state.edited },
    '@/lib/lyricDocuments': documents, '@/lib/lyricLibraryDb': { chosenLyricSource: async (profile: string) => {
      assert.equal(profile, 'hash:' + auth.getState().auth.id);
      return state.pinned;
    } },
    '@/lib/metadata/models': models,
    '@/lib/metadata/repository': { metadataRecordsRevision: () => 0, subscribeMetadataRecords: () => () => {},
      readMetadataRecord: async () => state.prefs,
      metadataOperation: (scope: unknown, signal: AbortSignal, current: () => boolean) => ({ scope, signal, current }) },
    '@/lib/metadata/providers': {
      searchMetadata: async (input: Song, config: models.MetadataSettings, profiles: unknown[], _op: unknown, parts: string) => {
        state.searches++;
        assert.equal(config.enabled.join(','), 'amll');
        assert.equal(config.order.join(','), 'amll');
        assert.equal(profiles.length, 0);
        assert.equal(parts, 'lyrics');
        await state.wait;
        return { issues: state.failed ? ['network'] : [], candidates: orderMetadataCandidates(input,
          state.options.map((title, i) => ({ id: String(i), provider: 'amll', externalId: String(i), fields: { ...song, title } }))) };
      },
      detailMetadata: async () => { state.lookups++; return { lyrics: state.result }; },
    },
    '@/store/auth': { useAuthStore: auth }, '@/store/player': { usePlayerStore: player, currentSong: (s: { song: Song }) => s.song },
    '@/store/settings': { useSettings: prefs },
  };
  const exports: Record<string, any> = {};
  runInNewContext(code, { exports, require: (key: string) => modules[key], AbortController, Date: { now: () => state.now },
    setTimeout: (fn: () => void) => { timers.add(fn); return fn; }, clearTimeout: (fn: () => void) => timers.delete(fn) });
  let root: ReactTestRenderer | undefined;
  let value: SongLyrics | undefined;
  function Screen() {
    value = exports.useWordLyricDiscovery(player(s => s.song), state.baseline, state.source, state.enabled);
    return null;
  }
  async function render() {
    await act(async () => {
      const ui = React.createElement(Screen);
      if (!root) root = create(ui); else root.update(ui);
    });
    await act(async () => { for (const timer of timers) timer(); timers.clear(); });
    return value;
  }
  async function close() { await act(async () => { root?.unmount(); root = undefined; }); }
  return { state, prefs, auth, player, render, close };
}

test('discovery stays silent for off, pending, edited, pinned, spoken, offline and disabled AMLL states', async () => {
  const { state, prefs, auth, player, render, close } = harness();
  for (const patch of [{ exploreWordLyrics: false }, { exploreWordLyrics: true, lyricsSource: 'off' }]) {
    prefs.setState(patch); await render(); await close();
  }
  prefs.setState({ lyricsSource: 'online' });
  auth.setState({ autoOffline: true }); await render(); await close();
  auth.setState({ autoOffline: false, offline: true }); await render(); await close();
  auth.setState({ offline: false });
  player.setState({ isPlaying: false }); await render(); await close();
  player.setState({ isPlaying: true });
  for (const patch of [{ mediaKind: 'audiobook' as const }, { podcastChannelId: '123' }, { artist: '' }]) {
    player.setState({ song: { ...song, ...patch } }); await render(); await close();
  }
  player.setState({ song });
  const base = { ...state };
  for (const patch of [{ source: 'selected' }, { source: 'edited' }, { enabled: false }, { pinned: 'choice' },
    { edited: {} }, { baseline: undefined }, { baseline: words }, { prefs: { ...state.prefs, enabled: ['lrclib'] } },
    { prefs: { ...state.prefs, rules: { lyrics: { mode: 'skip' } } } }]) {
    Object.assign(state, base, patch);
    assert.equal(await render(), undefined);
    assert.equal(state.searches, 0); await close();
  }
});

test('returns only confident, unambiguous word timing and debounces completed lookups per account for six hours', async () => {
  const { state, auth, render, close } = harness();
  state.baseline = null;
  assert.equal(await render(), words); await close();
  state.now += 21600000 - 1; assert.equal(await render(), words); await close();
  assert.equal(state.searches, 1);
  state.now++; state.options = ['Sample (Live)'];
  assert.equal(await render(), undefined); await close();
  assert.equal(state.searches, 2);
  state.options = ['Sample']; assert.equal(await render(), undefined); await close();
  assert.equal(state.searches, 2);
  auth.setState({ auth: { id: 'b' } }); state.options = ['Sample', 'Sample'];
  assert.equal(await render(), undefined); await close();
  assert.equal(state.lookups, 1);
  state.now += 21600000; state.options = ['Sample']; state.result = line;
  assert.equal(await render(), undefined); await close();
  assert.equal(state.lookups, 2);
});

test('paused playback and the closing screen keep the document until a source or song changes', async () => {
  const { state, prefs, player, render, close } = harness();
  assert.equal(await render(), words);
  await act(async () => { player.setState({ isPlaying: false }); });
  assert.equal(await render(), words);
  state.enabled = false;
  assert.equal(await render(), words);
  await act(async () => { prefs.setState({ lyricsSource: 'online' }); });
  assert.equal(await render(), undefined);
  assert.equal(state.searches, 1);
  await close();
});

test('background, rapid track or owner changes and network errors do not consume retries or overwrite a newly pinned song', async () => {
  for (const cause of ['background', 'track', 'account', 'pin', 'offline', 'network']) {
    const { state, auth, player, render, close } = harness();
    let release!: () => void;
    state.wait = new Promise(resolve => { release = resolve; });
    assert.equal(await render(), undefined);
    await act(async () => {
      if (cause === 'track') { player.setState({ song: { ...song, id: '2' } }); player.setState({ song }); }
      if (cause === 'account') { const original = auth.getState().auth; auth.setState({ auth: { id: 'b' } }); auth.setState({ auth: original }); }
      if (cause === 'pin') state.pinned = 'saved';
      if (cause === 'offline') { auth.setState({ offline: true }); auth.setState({ offline: false }); }
      if (cause === 'network') state.failed = true;
    });
    if (cause === 'background') await close();
    await act(async () => release());
    await close();
    state.failed = false; state.pinned = null;
    assert.equal(await render(), words, cause); await close();
    assert.equal(state.searches, 2, cause);
  }
});
