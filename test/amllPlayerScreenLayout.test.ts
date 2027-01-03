import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { isLiveRadio } from '../src/lib/backgroundPlayback';
import { songContentKind } from '../src/lib/contentKind';
import { DEFAULT_PLAYER_LAYOUT, PLAYER_LAYOUT_PRESETS, playerLayoutFor } from '../src/lib/playerControlLayout';
import * as layoutRules from '../src/lib/amllPlayerLayout';
import { songAlbumHref } from '../src/lib/albumHref';
import { artistTargets, type ArtistTarget } from '../src/lib/artistNav';
import type { Song } from '../src/api/subsonic';
import { defaultCustomizationBoundary } from './helpers/defaultCustomizationBoundary';
import { nativeMeasureBoundary } from './helpers/nativeMeasureBoundary';

type Element = { type: unknown; props: Record<string, any> };
type Mutable = { value: number; get(): number; set(value: number): void };
type Measurement = { pageX: number; pageY: number; width: number; height: number };
const jsx = (type: unknown, props: object) => ({ type, props });
const find = (node: unknown, name: string): Element[] => {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, name));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [...(element.type === name ? [element] : []), ...find(element.props.children, name)];
};

function harness() {
  let cursor = 0;
  const slots: any[] = [], effects: (() => void)[] = [];
  const cleanups = new Set<() => void>();
  const slot = <T,>(create: () => T): T => slots[cursor++] ??= create();
  const memo = <T,>(create: () => T, deps: unknown[]): T => {
    const state = slot(() => ({ deps: undefined as unknown[] | undefined, value: undefined as T | undefined }));
    if (!state.deps || state.deps.length !== deps.length || deps.some((value, index) => !Object.is(value, state.deps![index]))) {
      state.deps = deps; state.value = create();
    }
    return state.value as T;
  };
  const effect = (create: () => (() => void) | void, deps: unknown[]) => {
    const state = slot(() => ({ deps: undefined as unknown[] | undefined, cleanup: undefined as (() => void) | undefined }));
    if (state.deps && state.deps.length === deps.length && deps.every((value, index) => Object.is(value, state.deps![index]))) return;
    state.deps = deps; effects.push(() => {
      if (state.cleanup) { cleanups.delete(state.cleanup); state.cleanup(); }
      state.cleanup = create() || undefined;
      if (state.cleanup) cleanups.add(state.cleanup);
    });
  };
  const song: Song = { id: 'song', title: 'Title', artist: 'Artist', duration: 277 };
  const player = { song: song as Song | null, isPlaying: false, isBuffering: false, durationSec: 277, shuffle: false, repeat: 'off',
    toggle() {}, next() {}, previous() {}, toggleShuffle() {}, cycleRepeat() {} };
  const settings = { playerLayout: DEFAULT_PLAYER_LAYOUT, showAudioQuality: false, showSystemVolume: false, fitCoverArt: false, marqueeTitles: false, fullScreenArtwork: false };
  const dimensions = { width: 384, height: 832, fontScale: 1 };
  const safeArea = { top: 24, bottom: 16, left: 0, right: 0 };
  const values: Mutable[] = [];
  let measured: Measurement | null = { pageX: 24, pageY: 106.9333333333, width: 336, height: 336 };
  let shadowNode: object | null = {};
  const nativeMeasure = nativeMeasureBoundary(() => measured ? { x: 0, y: 0, ...measured } : null);
  let transitionProps: Record<string, any>;
  let closeCalls = 0;
  const menuCalls: any[][] = [];
  const navigations: string[] = [];
  const artistPickers: ArtistTarget[][] = [];
  let focused = true;
  let menuActive = false;
  let live: { title: string; artist?: string } | null = null;
  const transition = { closing: false, entryReady: true, rootStyle: {}, contentStyle: {}, artworkStyle: {},
    controlsMotionStyle: {}, handleGesture: {}, close() { closeCalls++; }, onArtworkLayout() {}, onClipHostReady() {} };
  const dependencies: Record<string, any> = {
    react: { useRef: (value: unknown) => slot(() => ({ current: value })),
      useState: (initial: unknown) => { const state = slot(() => ({ value: initial }));
        return [state.value, (value: unknown) => { state.value = typeof value === 'function' ? value(state.value) : value; }]; },
      useMemo: memo, useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
      useEffect: effect, useLayoutEffect: effect },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'expo-router': { useIsFocused: () => focused },
    'expo-navigation-bar': { NavigationBar: 'NavigationBar' },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'react-native': { ActivityIndicator: 'Spinner', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
      StyleSheet: { create: (styles: unknown) => styles }, useWindowDimensions: () => dimensions,
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView', ScrollView: 'AnimatedScrollView' },
      cancelAnimation() {}, useAnimatedScrollHandler: (callbacks: unknown) => callbacks,
      useAnimatedRef: () => slot(() => Object.assign(() => shadowNode, { current: null })),
      measure: nativeMeasure.measure,
      useAnimatedStyle: (read: () => unknown) => ({ read }), withSpring: (target: number) => target,
      interpolate: (value: number, [start, end]: number[], [low, high]: number[]) => low + (high - low) * (value - start) / (end - start),
      useSharedValue: (initial: number) => slot(() => {
        const value: Mutable = { value: initial, get() { return this.value; }, set(next) { this.value = next; } };
        values.push(value); return value;
      }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => safeArea },
    'react-native-gesture-handler': { GestureDetector: 'GestureDetector' },
    '@/api/data': { CACHED_COVER: 'cached:', COVER: { card: 'card' }, songCoverUrl: () => 'https://example.test/cover.jpg' },
    '@/hooks/useAmllPlayerTransition': { useAmllPlayerTransition: (props: Record<string, any>) => {
      transitionProps = props; return transition;
    } },
    '@/hooks/useDominantColor': { useCoverTint: () => ({ known: false }) },
    '@/hooks/usePlaybackLyrics': { usePlaybackLyrics: () => ({}) },
    '@/hooks/useMenuPresentationActive': { useMenuPresentationActive: () => menuActive },
    '@/components/PlayerCarousel': { PlayerCarousel: 'PlayerCarousel' },
    '@/components/AmllPlayerShortcut': { AmllPlayerShortcut: 'Shortcut' },
    '@/components/PlainLyrics': { PlainLyrics: 'PlainLyrics' },
    '@/components/SkipPeek': { useSkipPeek: () => ({ show() {}, hide() {}, content: null }) },
    '@/i18n': { useT: () => (text: string) => text },
    '@/lib/amllPlayerLayout': layoutRules,
    '@/lib/playerControlLayout': { playerLayoutFor },
    '@/lib/currentContentKind': { getSongContentKind: songContentKind },
    '@/lib/backgroundPlayback': { isLiveRadio },
    '@/lib/amllLyricPlayback': { seekAndPlayAmllLyricLine() {} },
    '@/lib/artistNav': { artistTargets },
    '@/lib/format': { formatGroupedDeviceLabel: () => '' },
    '@/lib/haptics': { haptic() {} },
    '@/lib/playerPalette': { buildPlayerPalette: () => null },
    '@/lib/pushOnce': { pushOnce(href: string) { navigations.push(href); } },
    '@/lib/albumHref': { songAlbumHref },
    '@/store/jukebox': { useJukebox: (select: (state: object) => unknown) => select({ active: false }) },
    '@/store/player': { currentSong: (state: typeof player) => state.song,
      usePlayerStore: (select: (state: typeof player) => unknown) => select(player), useLiveInfo: () => live },
    '@/store/artistPicker': { useArtistPicker: (select: (state: object) => unknown) => select({
      open(artists: ArtistTarget[]) { artistPickers.push(artists); },
    }) },
    '@/store/settings': { useSettings: (select: (state: typeof settings) => unknown) => select(settings) },
    '@/store/songMenu': { useSongMenu: (select: (state: object) => unknown) => select({ open(...args: any[]) { menuCalls.push(args); } }) },
    '@/store/toast': {},
    '@/store/upnp': { useUpnp: (select: (state: object) => unknown) => select({ connected: false, devices: [] }) },
    '../../modules/liquid-glass': { PlayerSurfaceClipView: 'SurfaceClip', isNativePlayerSurfaceClipAvailable: true },
  };
  for (const name of ['AmllPlayerBackground', 'AmllSlider', 'AudioQualityBadge', 'Cover', 'FullScreenPlayerArtwork', 'PlayerVinyl', 'MarqueeText', 'OutputSheet',
    'PlayerAudioQualitySheet', 'PlayerAudioSpectrum', 'PlayerSystemVolume', 'SeekBar', 'SpeedSheet']) {
    dependencies[`@/components/${name}`] = { [name]: name };
  }
  dependencies['@/components/AmllPlayerControls'] = { AmllPlayerControls: 'Controls', AmllPlayerBottomActions: 'BottomActions',
    AmllPlayerMoreButton: 'More', AmllPlayerFavoriteButton: 'FavoriteControl' };
  dependencies['@/components/LyricsCard'] = { SyncedLyricsView: 'Lyrics' };
  const output = ts.transpileModule(readFileSync(new URL('../src/components/AmllPlayerScreen.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(output, { exports, require(name: string) { const customization = defaultCustomizationBoundary(name); if (customization) return customization;
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected screen dependency ${name}`); return dependencies[name];
  } });
  return { player, settings, dimensions, values, transition, menuCalls, navigations, artistPickers, closeCalls: () => closeCalls,
    focused(value: boolean) { focused = value; },
    menuActive(value: boolean) { menuActive = value; },
    live(value: typeof live) { live = value; },
    unmount() { for (const cleanup of cleanups) cleanup(); cleanups.clear(); },
    shadowNode(value: object | null) { shadowNode = value; },
    nativeMeasureCalls: nativeMeasure.calls,
    measure(value: Measurement | null) { measured = value; },
    readArtwork: () => transitionProps.readArtwork(),
    transitionProps: () => transitionProps,
    render() { cursor = 0; const tree = exports.AmllPlayerScreen(); while (effects.length) effects.shift()!(); return tree; } };
}

test('the real screen reader skips native measure for a null Fabric ref, then measures after attachment', () => {
  const h = harness(); h.render();
  h.shadowNode(null);
  assert.equal(h.readArtwork(), null);
  assert.equal(h.nativeMeasureCalls.length, 0);
  h.shadowNode({ nativeShadowNode: 'mounted' });
  const artwork = h.readArtwork();
  assert.ok(artwork);
  assert.ok(Math.abs(artwork.width - 285.6) < .001);
  assert.equal(h.nativeMeasureCalls.length, 1);
  h.shadowNode(null);
  assert.equal(h.readArtwork(), null);
  assert.equal(h.nativeMeasureCalls.length, 1, 'a later detached ref must not reach the native boundary either');
});

test('the actual screen uses full-window portrait anchors and retains one fixed decoded cover across playback changes', () => {
  const h = harness();
  let tree = h.render();
  const image = find(tree, 'Cover')[0];
  assert.equal(find(tree, 'Cover').length, 1);
  assert.equal(image.props.size, 336);
  assert.equal(image.props.square, true, 'the moving artwork frame owns the image corners');
  assert.equal(image.props.style.borderRadius, undefined);
  assert.equal(find(tree, 'Controls')[0].props.width, 384);
  const frame = find(tree, 'AnimatedView').find((node) => node.props.ref && node.props.collapsable === false)!;
  assert.equal(frame.props.style.left, 24);
  assert.equal(frame.props.style.top + 24 + 8 + 44, 106.9333333333);
  const cover = find(tree, 'AnimatedView').find((node) => Array.isArray(node.props.style)
    && node.props.style[0]?.transformOrigin === 'top left')!;
  assert.ok(Math.abs(cover.props.style[1].read().transform[2].scale - .85) < .000001);
  let artwork = h.readArtwork();
  assert.ok(Math.abs(artwork.x - 49.2) < .001);
  assert.ok(Math.abs(artwork.y - 132.1333333333) < .001);
  assert.ok(Math.abs(artwork.width - 285.6) < .001);
  h.player.isPlaying = true; tree = h.render();
  assert.equal(find(tree, 'Cover').length, 1);
  assert.equal(find(tree, 'Cover')[0].props.size, image.props.size);
  const playingCover = find(tree, 'AnimatedView').find((node) => Array.isArray(node.props.style)
    && node.props.style[0]?.transformOrigin === 'top left')!;
  assert.equal(playingCover.props.style[1].read().transform[2].scale, 1);
  artwork = h.readArtwork();
  assert.equal(artwork.x, 24);
  assert.ok(Math.abs(artwork.y - 106.9333333333) < .001);
  assert.equal(artwork.width, 336);
});

test('the screen forwards the existing volume preference and safe-area geometry without replacing it', () => {
  const h = harness();
  assert.equal(find(h.render(), 'Controls')[0].props.volume, undefined);
  h.settings.showSystemVolume = true;
  const tree = h.render(), controls = find(tree, 'Controls')[0];
  assert.equal(controls.props.volume.type, 'PlayerSystemVolume');
  assert.equal(controls.props.viewportHeight, 832);
  assert.equal(controls.props.active, true);
  assert.equal(controls.props.progress.props.active, true);
  const backgroundClip = find(tree, 'SurfaceClip')[0];
  assert.equal(backgroundClip.props.onClipHostReady, h.transition.onClipHostReady);
  assert.equal(backgroundClip.props.children.type, 'AmllPlayerBackground');
  h.transition.entryReady = false;
  assert.equal(find(h.render(), 'Controls')[0].props.active, false, 'entry preparation cannot expose interactive controls');
});

test('the optional full-screen image takes over only after it paints and keeps the cover gesture and controls', () => {
  const h = harness();
  h.settings.fullScreenArtwork = true;
  let tree = h.render();
  const full = find(tree, 'FullScreenPlayerArtwork')[0];
  assert.ok(full);
  assert.equal(find(tree, 'AmllPlayerBackground').length, 1);
  full.props.onPaint(full.props.uri, true);
  tree = h.render();
  assert.equal(find(tree, 'AmllPlayerBackground').length, 0);
  const coverGesture = find(tree, 'Pressable').find((node) => node.props.accessibilityLabel === 'Lyrics');
  assert.equal(typeof coverGesture?.props.onPress, 'function');
  assert.equal(find(tree, 'Controls')[0].props.active, true);
  full.props.onPaint(full.props.uri, false);
  assert.equal(find(h.render(), 'AmllPlayerBackground').length, 1);
});

test('the actual player pauses only decorative title and cover clocks for menus, including long paused-song titles', () => {
  const h = harness();
  h.settings.marqueeTitles = true;
  h.player.song!.title = 'Above the Chinese Restaurant — a title longer than the available player row';
  h.player.isPlaying = false;
  let tree = h.render();
  const title = () => find(tree, 'MarqueeText').find((node) => node.props.style?.fontSize === 20)!;
  assert.equal(title().props.active, true, 'paused audio must not prevent the normal long-title marquee');
  assert.equal(find(tree, 'Cover')[0].props.autoplay, false);
  h.menuActive(true);
  tree = h.render();
  assert.equal(title().props.active, false);
  assert.equal(title().props.enabled, true, 'coverage cannot replace overflow layout with an ellipsis');
  assert.equal(find(tree, 'Controls')[0].props.active, true, 'decorative pause must not disable player controls');
  assert.equal(find(tree, 'Controls')[0].props.progress.props.active, true, 'playback position keeps updating');
  assert.equal(h.player.isPlaying, false);
  h.menuActive(false);
  tree = h.render();
  assert.equal(title().props.active, true, 'closing resumes long-title reading even while audio remains paused');
  h.player.isPlaying = true;
  tree = h.render();
  assert.equal(find(tree, 'Cover')[0].props.autoplay, true);
  h.menuActive(true);
  tree = h.render();
  assert.equal(find(tree, 'Cover')[0].props.autoplay, false);
  assert.equal(find(tree, 'Controls')[0].props.playing, true, 'cover animation pause cannot pause actual audio');
  h.menuActive(false);
  tree = h.render();
  assert.equal(find(tree, 'Cover')[0].props.autoplay, true);
  h.focused(false);
  tree = h.render();
  assert.equal(title().props.active, false);
  assert.equal(find(tree, 'Cover')[0].props.autoplay, false);
});

test('the source artwork reader follows the small lyric cover without returning the full-size measurement frame', () => {
  const h = harness();
  const controls = find(h.render(), 'Controls')[0];
  controls.props.onLyrics();
  const tree = h.render();
  const artwork = h.readArtwork();
  assert.equal(artwork.x, 32);
  assert.ok(Math.abs(artwork.y - 84) < .001);
  assert.equal(artwork.width, 72);
  assert.equal(artwork.height, 72);
  assert.equal(artwork.cornerRadius, 6);
  assert.equal(find(tree, 'Cover').length, 1);
  assert.equal(find(tree, 'Cover')[0].props.size, 336);
});

test('the source artwork reader applies the native frame origin and scrolling once, with a null-measure fallback', () => {
  const h = harness();
  const tree = h.render();
  const scroll = find(tree, 'AnimatedScrollView')[0];
  scroll.props.onScroll.onScroll({ contentOffset: { y: 70 } });
  assert.equal(h.transitionProps().headerScrollOffset.get(), 70);
  // Native page coordinates already include the column's scroll and any
  // ancestor motion; only the fixed local frame origin should be subtracted.
  h.measure({ pageX: 34, pageY: 36.9333333333, width: 336, height: 336 });
  let artwork = h.readArtwork();
  assert.ok(Math.abs(artwork.x - 59.2) < .001);
  assert.ok(Math.abs(artwork.y - 62.1333333333) < .001);
  h.measure({ pageX: 70, pageY: 200, width: 336, height: 336 });
  artwork = h.readArtwork();
  assert.ok(Math.abs(artwork.x - 95.2) < .001);
  assert.ok(Math.abs(artwork.y - 225.2) < .001);
  h.measure(null);
  assert.equal(h.readArtwork(), null);
});

test('only the full local-song metadata exposes the favorite action while compact lyrics keep their existing More control', () => {
  const h = harness();
  let tree = h.render();
  const favorite = find(tree, 'FavoriteControl');
  assert.equal(favorite.length, 1);
  assert.equal(favorite[0].props.id, 'song');
  assert.equal(favorite[0].props.active, true);
  assert.equal(favorite[0].props.playlistSong, h.player.song, 'the shared favorite hold receives this screen’s exact current song');
  assert.equal(find(tree, 'More').length, 2, 'the retained compact and large metadata keep their own More callback');
  h.player.song!.url = 'https://radio.test/live';
  tree = h.render();
  assert.equal(find(tree, 'FavoriteControl').length, 0, 'radio URL metadata cannot expose the Subsonic star action');
});

test('both cover and lyric modes remove the visual handle and its tap target while retaining header space and accessible dismissal', () => {
  const h = harness();
  for (const lyrics of [false, true]) {
    if (lyrics) find(h.render(), 'Controls')[0].props.onLyrics();
    const tree = h.render();
    const detector = find(tree, 'GestureDetector')[0];
    assert.equal(detector.props.gesture, h.transition.handleGesture, 'the existing header pan remains attached');
    const headerSpace = detector.props.children.props.children[0];
    assert.equal(headerSpace.type, 'View');
    assert.equal(headerSpace.props.style.height, 44, 'retain the exact origin of all reference layout anchors');
    assert.equal(headerSpace.props.pointerEvents, 'none');
    assert.equal(headerSpace.props.accessible, false);
    assert.equal(headerSpace.props.children, undefined, 'there is no bar or transparent Close button in the header');
    assert.equal(headerSpace.props.onPress, undefined);
    const pressables = find(tree, 'Pressable');
    assert.equal(pressables.length, 1, 'only the existing artwork remains a screen-level Pressable');
    const artwork = pressables[0];
    assert.equal(artwork.props.accessibilityLabel, lyrics ? 'Show cover' : 'Lyrics');
    assert.equal(artwork.props.accessibilityActions[0].name, 'dismiss');
    assert.equal(artwork.props.accessibilityActions[0].label, 'Close');
    const calls = h.closeCalls();
    artwork.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    assert.equal(h.closeCalls(), calls);
    artwork.props.onAccessibilityAction({ nativeEvent: { actionName: 'dismiss' } });
    artwork.props.onAccessibilityEscape();
    assert.equal(h.closeCalls(), calls + 2, 'screen-reader actions retain a close entry without a new visual control');
  }
  h.transition.entryReady = false;
  const preparingArtwork = find(h.render(), 'Pressable')[0];
  const calls = h.closeCalls();
  preparingArtwork.props.onAccessibilityAction({ nativeEvent: { actionName: 'dismiss' } });
  preparingArtwork.props.onAccessibilityEscape();
  assert.equal(h.closeCalls(), calls, 'preparing entry cannot receive an accessibility close');
});

test('removed mode controls remain available through the existing More menu in cover and lyric modes', () => {
  const h = harness();
  for (const lyrics of [false, true]) {
    if (lyrics) find(h.render(), 'Controls')[0].props.onLyrics();
    const tree = h.render();
    const controls = find(tree, 'Controls')[0];
    for (const prop of ['shuffle', 'repeat', 'onShuffle', 'onRepeat']) {
      assert.equal(prop in controls.props, false, `${prop} is not retained on hidden transport controls`);
    }
    const menus = find(tree, 'More');
    const ack = () => {};
    menus[lyrics ? 0 : menus.length - 1].props.onPress(ack);
    const options = h.menuCalls.at(-1)![2];
    assert.equal(options.onNativeOpen, ack);
    assert.equal(options.playbackModes, true);
    assert.equal(options.presentation, 'card');
  }
  assert.equal(h.menuCalls.length, 2);
});

const metadataLinks = (tree: unknown) => find(tree, 'Pressable').filter((node) => node.props.accessibilityRole === 'link');

test('the actual metadata shows only title and artist, with independent album and artist links above the retained player', () => {
  const h = harness();
  h.player.song = { id: 'song', title: 'Title', artist: 'Artist', artistId: 'artist-id', album: 'Album', albumId: 'album-id' };
  for (const lyrics of [false, true]) {
    if (lyrics) find(h.render(), 'Controls')[0].props.onLyrics();
    const tree = h.render();
    const links = metadataLinks(tree);
    assert.equal(links.length, 4, 'both retained metadata presentations expose the same two catalog targets');
    for (const label of ['Artist', 'Title']) {
      const candidates = links.filter((node) => node.props.accessibilityLabel === label);
      const target = candidates[lyrics ? 0 : 1];
      assert.ok(target, `${label} remains a distinct metadata link`);
      assert.equal(target.props.disabled, false);
      if (label === 'Title') assert.equal(find(target, 'MarqueeText')[0].props.text, label);
      else {
        assert.equal(find(target, 'Text')[0].props.children, label);
        assert.equal(find(target, 'Text')[0].props.numberOfLines, 1);
      }
      target.props.onPress();
    }
    assert.equal(find(tree, 'MarqueeText').at(-1)!.props.text, 'Title', 'album navigation does not replace the track title');
    assert.equal(find(tree, 'Text').filter((node) => ['Album', ' · '].includes(node.props.children)).length, 0,
      'neither the album name nor a third metadata field is displayed');
    assert.equal(links.some((node) => node.props.accessibilityLabel === 'Album'), false);
  }
  assert.deepEqual(h.navigations, ['/artist/artist-id', '/album/album-id?song=song', '/artist/artist-id', '/album/album-id?song=song']);
  assert.equal(h.closeCalls(), 0, 'details cover the retained player rather than popping its transition first');
  assert.equal(h.artistPickers.length, 0);
});

test('the actual artist metadata uses the shared deduplicated collaboration and remixer picker', () => {
  const h = harness();
  h.player.song = { id: 'collaboration', title: 'Title', artist: 'First, Second', artistId: 'legacy',
    artists: [{ id: 'first', name: 'First' }, { id: '', name: 'Missing ID' }, { id: 'second', name: 'Second' }, { id: 'first', name: 'Duplicate' }],
    contributors: [{ role: 'composer', artist: { id: 'composer', name: 'Composer' } },
      { role: 'remixer', artist: { id: 'second', name: 'Second' } }, { role: 'remixer', artist: { id: 'remix', name: 'Remixer' } }] };
  metadataLinks(h.render()).at(-1)!.props.onPress();
  assert.deepEqual(h.artistPickers, [[{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }, { id: 'remix', name: 'Remixer' }]]);
  assert.deepEqual(h.navigations, []);
  assert.equal(h.closeCalls(), 0);
});

test('missing metadata IDs leave plain title and artist, while an album ID alone makes the existing title navigable', () => {
  const h = harness();
  h.player.song = { id: 'unknown', title: 'Title', artist: 'No catalog artist', album: 'No catalog album' };
  let tree = h.render();
  assert.equal(metadataLinks(tree).length, 0);
  assert.equal(find(tree, 'MarqueeText').filter((node) => node.props.text === 'Title').length, 2);
  assert.equal(find(tree, 'Text').filter((node) => node.props.children === 'No catalog artist').length, 2);
  assert.equal(find(tree, 'Text').filter((node) => node.props.children === 'No catalog album').length, 0);
  h.player.song = { id: 'unnamed-album', title: 'Title', albumId: 'not-a-label' };
  tree = h.render();
  const links = metadataLinks(tree);
  assert.equal(links.length, 2, 'both title presentations can navigate using the real album ID without requiring an album name');
  assert.ok(links.every((node) => node.props.accessibilityLabel === 'Title'));
  links.at(-1)!.props.onPress();
  assert.equal(find(tree, 'Text').filter((node) => node.props.children === 'Unknown artist').length, 2);
  h.player.song = null;
  assert.equal(metadataLinks(h.render()).length, 0);
  assert.deepEqual(h.navigations, ['/album/not-a-label?song=unnamed-album']);
});

test('live radio preserves its broadcast metadata without using station catalog IDs, while a catalog VOD can still navigate', () => {
  const h = harness();
  h.player.song = { id: 'station', title: 'Station', artist: 'Station artist', artistId: 'stale-artist',
    album: 'Station album', albumId: 'stale-album', url: 'https://radio.test/live' };
  h.live({ title: 'Broadcast song', artist: 'Broadcast artist' });
  let tree = h.render();
  assert.equal(find(tree, 'MarqueeText').at(-1)!.props.text, 'Broadcast song');
  assert.equal(find(tree, 'Text').filter((node) => node.props.children === 'Broadcast artist').length, 2);
  assert.equal(find(tree, 'Text').filter((node) => node.props.children === 'Station album').length, 0);
  assert.equal(metadataLinks(tree).length, 0, 'live metadata has no verified song artist or album ID');
  h.live(null);
  h.player.song = { ...h.player.song, id: 'catalog-file', title: 'Catalog file', vod: true };
  tree = h.render();
  metadataLinks(tree).filter((node) => node.props.accessibilityLabel === 'Station artist').at(-1)!.props.onPress();
  const titleLink = metadataLinks(tree).filter((node) => node.props.accessibilityLabel === 'Catalog file').at(-1);
  assert.ok(titleLink, 'the catalog title, rather than an album name, links to its verified album');
  titleLink.props.onPress();
  assert.equal(find(tree, 'Text').filter((node) => node.props.children === 'Station album').length, 0);
  assert.deepEqual(h.navigations, ['/artist/stale-artist', '/album/stale-album?song=catalog-file']);
});

test('metadata callbacks reject old song, covered, closing, preparing and unmounted owners while fresh retained-player links still work', () => {
  const h = harness();
  const songA: Song = { id: 'A', title: 'A', artist: 'Artist A', artistId: 'artist-a', album: 'Album A', albumId: 'album-a' };
  const songB: Song = { id: 'B', title: 'B', artist: 'Artist B', artistId: 'artist-b', album: 'Album B', albumId: 'album-b' };
  const press = (links: Element[]) => { for (const link of links) link.props.onPress(); };
  const assertBlocked = (links: Element[]) => {
    const before = h.navigations.length;
    press(links);
    assert.equal(h.navigations.length, before);
    assert.equal(h.artistPickers.length, 0);
  };
  h.player.song = songA;
  const firstA = metadataLinks(h.render());
  h.player.isPlaying = true;
  h.render();
  press(firstA.slice(-2));
  assert.deepEqual(h.navigations, ['/album/album-a?song=A', '/artist/artist-a'], 'an unrelated playback rerender retains the valid metadata owner');
  h.player.song = songB;
  const oldB = metadataLinks(h.render());
  assertBlocked(firstA);
  h.player.song = songA;
  let currentA = metadataLinks(h.render());
  assertBlocked(firstA);
  assertBlocked(oldB);
  for (const boundary of ['covered', 'closing', 'preparing'] as const) {
    if (boundary === 'covered') h.focused(false);
    if (boundary === 'closing') h.transition.closing = true;
    if (boundary === 'preparing') h.transition.entryReady = false;
    const blocked = metadataLinks(h.render());
    assert.ok(blocked.every((node) => node.props.disabled));
    assertBlocked(currentA);
    assertBlocked(blocked);
    h.focused(true); h.transition.closing = false; h.transition.entryReady = true;
    currentA = metadataLinks(h.render());
    assertBlocked(blocked);
  }
  press(currentA.slice(-2));
  assert.deepEqual(h.navigations.slice(-2), ['/album/album-a?song=A', '/artist/artist-a'], 'returning from details restores fresh navigation');
  h.unmount();
  assertBlocked(currentA);
  assert.equal(h.closeCalls(), 0);
});

test('custom cover and lyrics exchange touch ownership and keep the compact bar below the lyrics', () => {
  const h = harness();
  h.player.song!.album = 'Album';
  h.settings.showSystemVolume = true;
  h.settings.playerLayout = {
    ...DEFAULT_PLAYER_LAYOUT, cover: PLAYER_LAYOUT_PRESETS.primuse, showAlbum: true, volumeBelow: true,
    lyrics: { ...PLAYER_LAYOUT_PRESETS.extended, header: 'sleep' }, showLyricBar: true,
  };
  let tree = h.render();
  assert.ok(find(tree, 'Text').some(label => label.props.children === 'Artist · Album'));
  const cover = find(tree, 'Controls')[0];
  assert.equal(cover.props.buttonLayout, h.settings.playerLayout.cover);
  assert.equal(cover.props.volumeBelow, true);
  assert.equal(cover.props.renderShortcut('shuffle', 'edge').props.active, true);
  cover.props.onLyrics();
  tree = h.render();
  const [compact, hidden] = find(tree, 'Controls');
  assert.equal(compact.props.active, true);
  assert.equal(compact.props.buttonLayout, h.settings.playerLayout.lyrics);
  assert.equal(compact.props.volume, undefined);
  assert.equal(hidden.props.active, false);
  assert.equal(hidden.props.progress.props.active, false);
  const shortcut = find(tree, 'Shortcut').find(button => button.props.location === 'header')!;
  assert.equal(shortcut.props.active, true);
  shortcut.props.onSleep();
  assert.ok(h.menuCalls.at(-1)![2].sleep);
  compact.props.onLyrics();
  tree = h.render();
  const [hiddenLyrics, visible] = find(tree, 'Controls');
  assert.equal(hiddenLyrics.props.active, false);
  assert.equal(visible.props.active, true);
  assert.equal(visible.props.volume.type, 'PlayerSystemVolume');
});

test('media layouts switch with the current track, including radio and landscape lyrics', () => {
  const h = harness();
  const podcast = { ...DEFAULT_PLAYER_LAYOUT, cover: PLAYER_LAYOUT_PRESETS.minimal, lyrics: PLAYER_LAYOUT_PRESETS.extended };
  const radio = { ...DEFAULT_PLAYER_LAYOUT, cover: PLAYER_LAYOUT_PRESETS.primuse };
  h.settings.playerLayout = { ...DEFAULT_PLAYER_LAYOUT, overrides: { podcast, radio } };
  h.player.song = { id: 'pod', title: 'Podcast', podcastChannelId: 'show', url: 'https://audio.test/file', vod: true };
  h.dimensions.width = 880; h.dimensions.height = 416;
  assert.equal(find(h.render(), 'BottomActions')[0].props.buttonLayout, podcast.cover);
  find(h.render(), 'Controls')[0].props.onLyrics();
  assert.equal(find(h.render(), 'BottomActions')[0].props.buttonLayout, podcast.lyrics);
  h.player.song = { id: 'stream', title: 'Station', url: 'https://audio.test/live' };
  assert.equal(find(h.render(), 'BottomActions')[0].props.buttonLayout, radio.cover);
  h.player.song = { id: 'music', title: 'Music' };
  assert.equal(find(h.render(), 'BottomActions')[0].props.buttonLayout, DEFAULT_PLAYER_LAYOUT.cover);
});

test('artist display rules only change visible credit text, retaining the original artist picker IDs and names', () => {
  const h = harness();
  const artists = [{ id: 'first', name: 'North / West' }, { id: 'second', name: 'Guest' }];
  h.player.song = { id: 'collaboration', title: 'Title', artist: 'North / West; Guest', artists };
  Object.assign(h.settings, { artistNameDisplay: { enabled: true, separators: [';', '/'], protectedNames: [], joiner: ' · ' } });
  const link = metadataLinks(h.render()).find(node => node.props.accessibilityLabel === 'North / West · Guest');
  assert.ok(link);
  assert.equal(find(link, 'Text')[0].props.children, 'North / West · Guest');
  link.props.onPress();
  assert.deepEqual(h.artistPickers, [artists]);
  assert.equal(h.player.song.artist, 'North / West; Guest');
});

test('the optional carousel stays off by default and yields to lyrics, background and spoken audio', () => {
  const h = harness();
  assert.equal(find(h.render(), 'PlayerCarousel').length, 0);
  Object.assign(h.settings, { playerCarousel: { enabled: true } });
  const current = () => find(h.render(), 'PlayerCarousel')[0];
  assert.equal(current().props.active, true);
  current().props.onLyrics();
  assert.equal(current().props.active, false);
  current().props.onLyrics();
  assert.equal(current().props.active, true);
  h.focused(false);
  assert.equal(current().props.active, false);
  h.focused(true);
  h.player.song!.mediaKind = 'podcast';
  assert.equal(current(), undefined);
  h.unmount();
});
