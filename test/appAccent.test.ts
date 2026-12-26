import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { createAppAccentFollower, normalizeAccentSource } from '@/lib/appAccent';
import { createPlaybackColorWarmup, canWarmPlaybackArtwork, playbackColorWarmupIndices } from '@/lib/playbackColorWarmup';
import { paletteContrast } from '@/lib/playerPalette';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
const request = (identity: string, uri = identity) => ({ identity, uri, enabled: true });

test('a warmed artwork accent applies synchronously without an additional read or repeated publication', () => {
  let reads = 0;
  const colors: (string | null)[] = [];
  const follower = createAppAccentFollower({ cached: () => '#7543ab', read: async () => { reads++; return '#7543ab'; }, publish: (color) => colors.push(color) });
  follower.update(request('song-a', 'album'));
  assert.deepEqual(colors, ['#7543ab']);
  follower.update(request('song-b', 'album'));
  assert.deepEqual(colors, ['#7543ab'], 'two songs on one album do not repaint the whole application');
  assert.equal(reads, 0);
});

test('late reads cannot overwrite a newer song, manual selection, account clear or background suspension', async () => {
  const pending = new Map<string, ReturnType<typeof deferred<string | null>>>();
  const colors: (string | null)[] = [];
  const follower = createAppAccentFollower({ cached: () => undefined, read: (uri) => {
    const next = deferred<string | null>(); pending.set(uri, next); return next.promise;
  }, publish: (color) => colors.push(color) });
  follower.update(request('old')); follower.update(request('new'));
  pending.get('old')!.resolve('#ff0000'); await flush();
  assert.deepEqual(colors, []);
  pending.get('new')!.resolve('#0000ff'); await flush();
  assert.deepEqual(colors, ['#0000ff']);
  follower.update(request('suspended')); follower.suspend();
  pending.get('suspended')!.resolve('#00ff00'); await flush();
  assert.deepEqual(colors, ['#0000ff'], 'backgrounding preserves the current applied color');
  follower.update(request('manual')); follower.update({ ...request('manual'), enabled: false });
  pending.get('manual')!.resolve('#ffffff'); await flush();
  assert.deepEqual(colors, ['#0000ff', null]);
  follower.update(request('other-account')); follower.clear();
  pending.get('other-account')!.resolve('#ff0000'); await flush();
  assert.deepEqual(colors, ['#0000ff', null]);
});

test('failed or missing artwork falls back and can retry; invalid seeds never paint application colors', async () => {
  let calls = 0;
  const colors: (string | null)[] = [];
  const follower = createAppAccentFollower({ cached: () => undefined,
    read: async () => (++calls === 1 ? null : calls === 2 ? 'rgba(1,2,3,.2)' : '#abddef'), publish: (color) => colors.push(color) });
  follower.update(request('a')); await flush();
  follower.update(request('a')); await flush();
  follower.update({ ...request('none'), uri: undefined });
  follower.update(request('b')); await flush();
  assert.deepEqual(colors, [null, '#abddef']);
  assert.equal(normalizeAccentSource('artwork'), 'artwork');
  for (const invalid of ['automatic', 'Manual', undefined, true, {}, ['artwork']]) assert.equal(normalizeAccentSource(invalid), 'manual');
});

test('a cached monochrome cover applies the fallback without repeating artwork reads', () => {
  const colors: (string | null)[] = [];
  const follower = createAppAccentFollower({
    cached: (uri) => uri === 'color' ? '#a13aff' : null,
    read: async () => { throw new Error('The monochrome result is already cached'); },
    publish: (color) => colors.push(color),
  });
  follower.update(request('color'));
  follower.update(request('monochrome'));
  follower.update(request('another track', 'monochrome'));
  assert.deepEqual(colors, ['#a13aff', null]);
});

function compiled(file: string) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}
function themeHarness() {
  const exports: Record<string, any> = {};
  runInNewContext(compiled('../src/theme/index.ts'), { exports, setTimeout, clearTimeout,
    require(name: string) { const customization = defaultCustomizationBoundary(name); if (customization) return customization;
      if (name === 'react') return { useSyncExternalStore: (_s: unknown, read: () => unknown) => read() };
      if (name === 'react-native') return { Platform: { OS: 'android', select: (values: any) => values.android ?? values.default },
        Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove() {} }) },
        AppState: { addEventListener: () => ({ remove() {} }) } };
      throw new Error(name);
    },
  });
  return exports;
}

test('real global theme keeps manual accents separate, adapts artwork contrast in both modes and does not tint backgrounds', () => {
  const theme = themeHarness();
  theme.applyAccents('#ad67e5', '#a52243');
  const manualDark = theme.colors.accent;
  theme.applyThemePreference('light'); const manualLight = theme.colors.accent;
  theme.applyAccents('#ad67e5', '#a52243', 'artwork');
  for (const seed of ['#000000', '#ffffff', '#777777', '#112244', '#e5e0ff', '#ff1100', '#ffff00']) {
    theme.applyArtworkAccent(seed);
    for (const mode of ['light', 'dark']) {
      theme.applyThemePreference(mode);
      const before = { ...theme.colors };
      assert.ok(paletteContrast(theme.colors.accent, theme.colors.background) >= 4.5, `${seed} ${mode}`);
      assert.ok(paletteContrast(theme.colors.accent, theme.colors.surfaceHighlight) >= 4.5, `highlight: ${seed} ${mode}`);
      assert.ok(paletteContrast(theme.colors.accent, theme.colors.onAccent) >= 4.5, `onAccent: ${seed} ${mode}`);
      theme.applyArtworkAccent('#5678ad');
      for (const key of Object.keys(before).filter((key) => !['accent', 'accentPressed', 'accentVivid'].includes(key))) {
        assert.equal(theme.colors[key], before[key], `${key} must remain independent from artwork`);
      }
      theme.applyArtworkAccent(seed);
    }
  }
  theme.applyAccents('#ad67e5', '#a52243', 'manual');
  theme.applyThemePreference('dark'); assert.equal(theme.colors.accent, manualDark);
  theme.applyThemePreference('light'); assert.equal(theme.colors.accent, manualLight);
  theme.applyAccents('#1DB954', '#1DB954', 'artwork', true);
  assert.equal(theme.hasArtworkAccent(), false);
  assert.equal(theme.colors.accentVivid, '#1DB954', 'factory/profile handoff clears the previous session-only artwork seed');
});

function store<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<(value: T, previous: T) => void>();
  return { getState: () => state, subscribe: (callback: (value: T, previous: T) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
    set(next: Partial<T>) { const previous = state; state = { ...state, ...next }; for (const cb of listeners) cb(state, previous); } };
}

test('real warmup adapter applies current cached colors and blocks the old queue during an account handoff', () => {
  let scope = 'one';
  const auth = store({ auth: {} as object | null, offline: false, hydrating: false, offlineSource: 'downloads' });
  const queue = [{ id: 'red', uri: 'red' }, { id: 'blue', uri: 'blue' }];
  const player = store({ queue, index: 0, repeat: 'off' });
  const settings = store({ accentSource: 'artwork', hydrated: true });
  const downloads = store({ files: {} }); const cache = store({ entries: {} });
  const colors: (string | null)[] = [];
  const cleanups: (() => void)[] = [];
  let appStateChanged = () => {};
  let metadataChanged = () => {};
  let replacementArt: string | undefined;
  let painted: string | null = null;
  const state: any = { currentState: 'active', addEventListener: (_name: string, callback: () => void) => {
    appStateChanged = callback; return { remove() {} };
  } };
  const dependencies: Record<string, unknown> = {
    react: { useRef: (value: unknown) => ({ current: value }), useState: (init: () => unknown) => [init()],
      useEffect: (work: () => (() => void) | void) => { const close = work(); if (close) cleanups.push(close); } },
    'react-native': { AppState: state },
    '@/api/data': { CACHED_COVER: 'cached:', COVER: { thumb: 120 }, songCoverUrl: (song: any) => replacementArt ?? song.uri },
    '@/hooks/useDominantColor': {
      cachedArtworkAccent: (uri: string) => uri === 'red' ? '#ff0000' : uri === 'gold' ? '#ffaa00' : '#0000ff',
      readArtworkAccent: async () => '#ffffff', prefetchCoverTint: async () => {},
    },
    '@/lib/appAccent': { createAppAccentFollower },
    '@/lib/metadata/artworkRegistry': {
      subscribeMetadataArtwork: (callback: () => void) => {
        metadataChanged = callback;
        return () => { metadataChanged = () => {}; };
      },
    },
    '@/lib/playbackColorWarmup': { createPlaybackColorWarmup, canWarmPlaybackArtwork, playbackColorWarmupIndices },
    '@/store/auth': { useAuthStore: auth, profileScopeId: () => scope }, '@/store/player': { usePlayerStore: player },
    '@/store/settings': { useSettings: settings }, '@/store/downloads': { useDownloads: downloads },
    '@/store/songCache': { useSongCache: cache, cachedUri: () => undefined },
    '@/theme': { applyArtworkAccent: (color: string | null) => { painted = color; colors.push(color); }, themeMode: () => 'dark', useThemeMode: () => 'dark' },
  };
  const exports: Record<string, any> = {};
  runInNewContext(compiled('../src/components/PlaybackColorWarmup.tsx'), { exports,
    require(name: string) {
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      const customization = defaultCustomizationBoundary(name);
      assert.ok(customization, name);
      return customization;
    } });
  exports.PlaybackColorWarmup();
  assert.deepEqual(colors, ['#ff0000']);
  replacementArt = 'gold'; metadataChanged();
  assert.equal(colors.at(-1), '#ffaa00', 'editing the artwork updates the color without changing the queue');
  replacementArt = undefined; metadataChanged();
  player.set({ index: 1 }); assert.deepEqual(colors, ['#ff0000', '#ffaa00', '#ff0000', '#0000ff']);
  state.currentState = 'background'; appStateChanged();
  settings.set({ accentSource: 'manual' });
  assert.equal(painted, null, 'manual/factory reset must also invalidate the follower while backgrounded');
  painted = null; // importSettings resets the theme's session-only artwork cache.
  settings.set({ accentSource: 'artwork' });
  state.currentState = 'active'; appStateChanged();
  assert.equal(painted, '#0000ff', 'restoring automatic in the background must reapply even the same cached color');
  scope = 'two'; auth.set({ auth: {} });
  assert.equal(colors.at(-1), null);
  settings.set({ hydrated: false }); settings.set({ hydrated: true });
  assert.equal(colors.at(-1), null, 'new preferences alone cannot adopt the old account queue');
  player.set({ queue: [{ id: 'red', uri: 'red' }], index: 0 });
  assert.equal(colors.at(-1), '#ff0000');
  settings.set({ accentSource: 'manual' }); assert.equal(colors.at(-1), null);
  cleanups.forEach((close) => close());
});
import { defaultCustomizationBoundary } from './helpers/defaultCustomizationBoundary';
