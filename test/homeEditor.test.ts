import * as hero from '../src/lib/homeHero';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as preferences from '../src/lib/discoveryPreferences';
import * as editor from '../src/lib/homeEditor';
import * as arrange from '../src/lib/homeArrange';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const defaults = [
  { key: 'recentlyAdded', enabled: true }, { key: 'discover', enabled: true }, { key: 'playlists', enabled: true },
] as const;
const initial = () => preferences.currentHomeLayouts(preferences.defaultDiscoveryPreferences(), defaults);

test('editor preserves legacy sections, the unlimited playlist shelf and independent saved layouts on reload', async () => {
  const original = initial();
  const copy = preferences.createHomeLayout(original, 'night', 'Night');
  const changed = preferences.updateHomeLayout(copy, row => ({
    ...editor.editShelf(row, 'playlists', { size: 'large' }), heroStyle: 'medium', heroBackdrop: 'glow', heroVisible: true,
    playlistGroups: [{ id: 'mix', name: 'Mix', playlistIds: ['1', '3'] }],
  }));
  const output = new Map<string, string>();
  let current = 'a';
  const store = new preferences.DiscoveryRepository({ current: () => current, owner: () => () => true,
    write: async (profile, data) => { output.set(profile, data); },
    read: async profile => output.get(profile) ?? null, remove: async profile => { output.delete(profile); } });
  await store.load();
  assert.equal(await store.change(current, data => ({ ...data, homeLayouts: changed })), true);
  current = 'b';
  await store.load();
  assert.equal(store.getSnapshot().data.homeLayouts, undefined);
  assert.equal(await store.change('a', data => ({ ...data, homeLayouts: initial() })), false);
  current = 'a';
  await store.load();
  const layouts = store.getSnapshot().data.homeLayouts!;
  const loaded = preferences.activeHomeLayout(layouts);
  assert.equal(loaded.heroStyle, 'medium');
  assert.equal(loaded.heroVisible, true);
  assert.equal(loaded.heroBackdrop, 'glow');
  assert.equal(loaded.shelves.playlists.allItems, true);
  assert.equal(loaded.shelves.playlists.size, 'large');
  assert.deepEqual(original.items[0], preferences.activeHomeLayout(preferences.selectHomeLayout(layouts, original.activeId)));
  const limited = editor.editShelf(loaded, 'playlists', { limit: 33 });
  assert.equal(limited.shelves.playlists.allItems, undefined);
  assert.equal(editor.editShelf(limited, 'playlists', { layout: 'grid' }).shelves.playlists.limit, 33);
  const restored = editor.resetHomeAppearance(loaded, defaults);
  assert.deepEqual(restored.shelves, {});
  assert.equal(restored.heroVisible, false);
  assert.deepEqual(restored.playlistGroups, loaded.playlistGroups);
  assert.equal(restored.name, 'Night');
  assert.deepEqual(restored.sections, preferences.homeLayoutSections(original.items[0], defaults));
  assert.deepEqual(editor.editShelf(loaded, 'randomSongs', { rows: 2 }).shelves.randomSongs.limit, 30);
});

test('malformed imported visuals fall back without enabling hidden widgets or overriding item caps', () => {
  const damaged = { ...initial().items[0], heroStyle: 'bad', heroBackdrop: 'noise', heroVisible: 'yes',
    shelves: { savedQueues: { layout: 'grid', allItems: true, limit: 20000 } } };
  const parsed = preferences.parseDiscoveryPreferences({ ...preferences.defaultDiscoveryPreferences(), homeLayouts: { items: [damaged] } });
  const row = preferences.activeHomeLayout(parsed.homeLayouts!);
  assert.equal(row.heroStyle, 'classic');
  assert.equal(row.heroBackdrop, 'automatic');
  assert.equal(row.heroVisible, undefined);
  assert.equal(row.shelves.savedQueues.limit, 10);
  assert.equal(row.shelves.savedQueues.allItems, undefined);
});

function load(file: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = readFileSync(new URL('../src/' + file + '.tsx', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  runInNewContext(js, { exports, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  return exports;
}
const colors = { accent: '#2969bb', text: '#111111', textSecondary: '#292929', surface: '#ededed' };
const common = {
  react: React, 'react/jsx-runtime': JSX,
  'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', ActivityIndicator: 'Spinner' },
  '@/components/Icon': { __esModule: true, default: 'Icon' },
  '@/theme': { colors, useTheme: () => colors, themed: (factory: any) => factory(colors) },
  '@/i18n': { useT: () => (value: string) => value },
};

test('the live Home editor previews without writes, edits the selected scheme and restores hidden rows offline', async () => {
  let layouts = initial();
  const writes: string[] = [];
  const listeners = new Set<() => void>();
  const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
  const ui = load('app/settings/home-editor', {
    ...common, 'expo-router': { useRouter: () => ({ push() { assert.fail('preview navigated'); } }) },
    '@/components/BackChevron': { BackChevron: 'Back' },
    '@/components/Dialog': { Dialog: 'Dialog' },
    '@/components/HomeArrangeSheet': { HomeArrangeSheet: 'Arrange' },
    '@/components/HomeEditorBlock': { HomeEditorBlock: 'Block', HomeEditorFrame: ({ controls, children, visible, title }: any) => React.createElement('Fixed', { title }, controls, visible && children) },
    '@/lib/homeHero': hero,
    '@/components/HomeHeroOptions': load('components/HomeHeroOptions', common),
    '@/components/HomeFeed': { HomeFeed: ({ editor: canvas }: any) => React.createElement('Feed', null,
      canvas.fixed({ header: 'Header', chips: 'Chips', hero: 'Art' }),
      canvas.block({ key: 'playlists', enabled: true }, 'Playlist')) },
    '@/components/SheetModal': { SheetModal: ({ children }: any) => children((action: () => void) => action?.()) },
    '@/components/SettingsUI': { SettingsSafeArea: 'Safe', SettingRow: 'Row' },
    '@/hooks/useHomeLayouts': { useHomeLayouts: () => {
      const value = React.useSyncExternalStore(subscribe, () => layouts);
      const layout = preferences.activeHomeLayout(value);
      return { loaded: true, profile: 'a', layouts: value, layout, sections: preferences.homeLayoutSections(layout, defaults),
        change: async (apply: (s: typeof value) => typeof value) => {
          layouts = apply(layouts); writes.push(layouts.activeId); listeners.forEach(f => f()); return true;
        } };
    } },
    '@/lib/homeEditor': editor, '@/lib/homeArrange': arrange, '@/lib/discoveryPreferences': preferences,
    '@/lib/haptics': { haptic() {} },
    '@/store/auth': { useAuthStore: (read: any) => read({ offline: true }) },
    '@/store/settings': { DEFAULT_HOME_SECTIONS: defaults, useSettings: (read: any) => read({ showQuickGrid: false }) },
    '@/store/toast': { useToast: (read: any) => read({ show: assert.fail }) },
  });
  let tree!: ReactTestRenderer;
  const get = (type: string) => tree.root.findByType(type as any);
  const find = (key: string) => tree.root.findByProps({ accessibilityLabel: key });
  const active = () => preferences.activeHomeLayout(layouts);
  await act(async () => { tree = create(React.createElement(ui.default)); });
  assert.deepEqual(writes, []);
  assert.equal(tree.root.findAllByProps({ title: 'Playing on other devices' }).length, 0);
  await act(async () => find('Medium cards').props.onPress());
  assert.equal(active().heroVisible, true);
  await act(async () => find('Flow').props.onPress());
  assert.equal(active().heroBackdrop, 'flow');
  const oldPatch = get('Block').props.onPatch;
  await act(async () => tree.root.findByProps({ label: 'Save as new layout' }).props.onPress());
  await act(async () => get('Dialog').props.onConfirm('Test'));
  assert.equal(active().name, 'Test');
  await act(async () => oldPatch({ size: 'large' }));
  assert.equal(active().shelves.playlists, undefined);
  await act(async () => get('Block').props.onPatch({ size: 'small' }));
  assert.equal(active().shelves.playlists.size, 'small');
  await act(async () => get('Block').props.onArrange());
  assert.equal(get('Arrange').props.focusedKey, 'playlists');
  assert.ok(!get('Arrange').props.sections.some((section: any) => section.key === 'discover'));
  await act(async () => get('Arrange').props.onMove('playlists', 0));
  assert.deepEqual(active().sections.slice(0, 3).map(item => item.key), ['playlists', 'discover', 'recentlyAdded']);
  await act(async () => get('Arrange').props.onToggle('playlists', false));
  assert.equal(active().sections[0].enabled, false);
  await act(async () => get('Arrange').props.onToggle('playlists', true));
  assert.equal(active().sections[0].enabled, true);
  await act(async () => get('Arrange').props.onClose());
  await act(async () => tree.root.findByProps({ label: 'Reset this layout' }).props.onPress());
  await act(async () => get('Dialog').props.onConfirm(''));
  assert.equal(active().heroVisible, false);
  assert.equal(layouts.items[0].heroVisible, true);
  await act(async () => tree.unmount());
});

test('search preview reflects order, density and hidden sections with no queries', async () => {
  const view = load('components/DiscoveryPreview', common);
  let tree!: ReactTestRenderer;
  const draw = (compact: boolean) => React.createElement(view.DiscoveryPreview, {
    search: { density: compact ? 'compact' : 'comfortable',
      sections: [{ key: 'artists', enabled: !compact }, { key: 'lyrics', enabled: true }, { key: 'songs', enabled: true }] },
  });
  await act(async () => { tree = create(draw(false)); });
  const text = () => tree.root.findByProps({ accessibilityLabel: 'Search preview' }).props.accessibilityValue.text;
  const tile = () => tree.root.findByProps({ name: 'musical-note' }).parent!.props.style[1].width;
  assert.equal(text(), 'Artists, Lyrics, Songs');
  const before = tile();
  await act(async () => tree.update(draw(true)));
  assert.equal(text(), 'Lyrics, Songs');
  assert.ok(tile() < before);
  await act(async () => tree.unmount());
});

test('launcher previews follow Android state, ignore double taps, and never claim a rejected change', async () => {
  let current: string | null = 'Classic';
  let shortcuts = 0;
  const messages: string[] = [], calls: string[] = [];
  const palette = JSON.parse(readFileSync(new URL('../src/lib/launcherPalette.json', import.meta.url), 'utf8'));
  const { LauncherIconPicker } = load('components/LauncherIconPicker', {
    ...common, 'react-native': { ...common['react-native'], Image: 'Image' },
    'expo-modules-core': { requireOptionalNativeModule: () => ({
      current: () => current,
      select: async (id: string) => { calls.push(id); if (id === 'Rose') return false; current = id; return true; },
    }) },
    '@/components/SettingsUI': { SettingsGroup: 'Group' },
    '@/lib/homeWidget': { installShortcuts: () => { shortcuts++; } },
    '@/lib/launcherPalette.json': { __esModule: true, default: palette },
    '@/store/toast': { useToast: () => (msg: string) => messages.push(msg) },
    '../../assets/images/favicon.png': 1, '../../assets/images/android-icon-monochrome.png': 2,
  });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(LauncherIconPicker)); });
  const option = (name: string) => tree.root.findByProps({ accessibilityLabel: name }).props;
  assert.equal(option('Classic').accessibilityState.selected, true);
  await act(async () => { option('Ink').onPress(); option('Petal').onPress(); });
  assert.deepEqual(calls, ['Ink']);
  assert.equal(option('Ink').accessibilityState.selected, true);
  assert.equal(shortcuts, 1);
  await act(async () => option('Petal').onPress());
  assert.equal(option('Ink').accessibilityState.selected, true);
  assert.equal(shortcuts, 1);
  assert.equal(messages.length, 1);
  current = null;
  await act(async () => tree.update(React.createElement(LauncherIconPicker, { key: 'unsupported' })));
  assert.equal(tree.toJSON(), null);
  await act(async () => tree.unmount());
});

test('carousel editor selects, moves and hides tools without opening the real player', async () => {
  const carousel = await import('../src/lib/playerCarousel');
  const scene = { ...common, 'react-native': { ...common['react-native'], StyleSheet: { create: (x: unknown) => x } }, '@/lib/playerCarousel': carousel };
  const face = load('components/PlayerCarouselFace', scene);
  const ready = { playerCarousel: carousel.DEFAULT_PLAYER_CAROUSEL, setPlayerCarousel: (config: unknown) => {
    ready.playerCarousel = carousel.normalizePlayerCarousel(config);
  } };
  const ui = load('components/PlayerCarouselSettings', {
    ...scene,
    '@/components/PlayerCarouselFace': face,
    '@/components/SettingsUI': { SettingsGroup: 'Group', SwitchList: 'SwitchList' },
    '@/components/PlayerPreview': { SampleArt: 'SampleArt', usePreviewMusic: () => ({ recent: [] }) },
    '@/store/settings': { useSettings: (fn: (s: object) => unknown) => fn(ready) },
    '@/store/songComments': { useSongComments: () => false, hydrateComments: async () => {} },
  });
  let tree!: ReactTestRenderer;
  const element = () => React.createElement(ui.PlayerCarouselSettings);
  await act(async () => { tree = create(element()); });
  const press = (label: string) => act(async () => {
    const control = tree.root.findByProps({ accessibilityLabel: label });
    assert.ok(!control.props.disabled);
    control.props.onPress();
    tree.update(element());
  });
  const option = (label: string) => tree.root.findAllByType('SwitchList' as any)
    .flatMap(row => row.props.options).find(opt => opt.label === label);
  await act(async () => { option('Player carousel').onChange(true); tree.update(element()); });
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Add on left · Comments' }).length, 0);
  await press('Sound');
  assert.equal(tree.root.findByType(face.PlayerCarouselFace).props.page, 'sound');
  await act(async () => { option('Playback speed').onChange(false); tree.update(element()); });
  assert.ok(ready.playerCarousel.hidden.includes('speed'));
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Playback speed' }).length, 0);
  await press('Move right');
  assert.equal(ready.playerCarousel.pages[2], 'sound');
  await press('Remove');
  assert.ok(!ready.playerCarousel.pages.includes('sound'));
  await press('Add on left · Sound');
  assert.equal(ready.playerCarousel.pages[0], 'sound');
  assert.equal(tree.root.findByType(face.PlayerCarouselFace).props.onTool, undefined);
  await act(async () => tree.unmount());
});

test('horizontal artwork gestures do not consume vertical drags or navigate when the player is hidden', async () => {
  const carousel = await import('../src/lib/playerCarousel');
  const calls: string[] = [];
  const song = { title: 'Current', id: 'current' };
  const state = { song, index: 0, queue: [song], repeat: 'off' };
  const gestures: Record<string, any> = {};
  const pan = new Proxy({}, { get: (_, key: string) => (arg: unknown) => { gestures[key] = arg; return pan; } });
  const { PlayerCarousel } = load('components/PlayerCarousel', {
    ...common, '@/lib/playerCarousel': carousel, '@/components/PlayerCarouselFace': { PlayerCarouselFace: 'Face' },
    'react-native-gesture-handler': { Gesture: { Pan: () => pan }, GestureDetector: 'Detector' },
    'react-native-reanimated': { __esModule: true, default: { View: 'Animated' },
      useAnimatedStyle: (read: () => unknown) => read(), withTiming: (n: number) => n,
      useSharedValue: (n: number) => React.useMemo(() => ({ get: () => n, set: (value: number) => { n = value; } }), []) },
    'react-native-worklets': { scheduleOnRN: (fn: (v: number) => void, value: number) => fn(value) },
    '@/store/player': { currentSong: () => state.song, usePlayerStore: Object.assign((select: (v: object) => unknown) => select(state), { getState: () => state }) },
    '@/store/settings': { useSettings: (read: (v: object) => unknown) => read({ playerArtworkStyle: 'cover' }) },
    '@/lib/pushOnce': { pushOnce: (route: string) => calls.push(route) },
    '@/store/songComments': { canShowComments: () => true },
  });
  const config = { ...carousel.DEFAULT_PLAYER_CAROUSEL, enabled: true };
  const props = { config, title: song.title, song, size: 320, artist: 'Name' };
  const draw = (active: boolean) => React.createElement(PlayerCarousel, { ...props, active }, 'ART');
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(draw(true)); });
  assert.deepEqual([...gestures.failOffsetY], [-7, 7]);
  assert.deepEqual([...gestures.activeOffsetX], [-14, 14]);
  const face = (page: string) => tree.root.findByProps({ page });
  assert.equal(face('upNext').parent!.props.pointerEvents, 'none');
  await act(async () => gestures.onEnd({ translationX: -135, velocityX: -10 }));
  assert.equal(face('upNext').parent!.props.pointerEvents, 'auto');
  await act(async () => face('upNext').props.onTool('queue'));
  assert.deepEqual(calls, ['/queue']);
  await act(async () => tree.update(draw(false)));
  assert.equal(gestures.enabled, false);
  assert.equal(tree.root.findAllByType('Face' as any).length, 0);
  await act(async () => tree.update(draw(true)));
  assert.equal(face('upNext').parent!.props.pointerEvents, 'none');
  await act(async () => tree.unmount());
});
