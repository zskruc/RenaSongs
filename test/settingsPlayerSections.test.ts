import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { LYRIC_DEFAULTS } from '../src/lib/lyricAppearance';
import { create as createStore } from 'zustand';
import ts from 'typescript';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function screenHarness(route: 'player' | 'lyrics' | 'playback') {
  const updates: [string, unknown][] = [], pushes: unknown[] = [];
  const initial = {
    playerPresentation: 'amll', seekBarStyle: 'default', showSystemVolume: true, showOutputDevice: false, playerArtworkPalette: true,
    showAudioQuality: true, showRating: true, showAlbumInfo: false, swapPlayerButtons: false, showPlayedInQueue: true,
    playerBackground: 'cover', fitCoverArt: false, animatedCoverBackground: true, blurMiniPlayer: true,
    fullScreenArtwork: false, audioQualityBadgeStyle: 'text', audioQualityBadgeColors: false,
    miniPlayerButtons: 'favorite', showArtistCard: true, coverTapAction: 'none', coverDoubleTapAction: 'screen',
    marqueeTitles: true, seekButtonsSec: 10, previousButtonMode: 'restart', keepPausedOnSkip: true,
    lyricAppearance: LYRIC_DEFAULTS, lyricFilePriority:'auto', lyricsSize: 24, lyricsWeight: '500', lyricsAlign: 'center', blurInactiveLyrics: true,
    lyricsBackground: 'cover', lyricsCardBackground: 'color', showLyricsCard: true, lyricsSource: 'local',
    maxBitRate: 0, maxBitRateCellular: 128, streamFormat: '', streamFormatCellular: 'opus', streamLosslessOnly: true,
    applicationVolume: 1, applicationVolumeEnabled: false, songRadioSource: 'automatic', gaplessEnabled: true, crossfadeMode: 'fixed',
    autoplayOnLaunch: false, rememberMusicPosition: true, holdSeekMode: 'off', lockScreenFavorite: true,
    queueKeepsOrder: false, preloadCount: 5, spokenDefaultSpeed: 0, spokenSkipBackSec: 0, spokenSkipForwardSec: 0,
    spokenRewindLimitSec: 0, spokenEnhanceVoice: false, spokenShortenSilence: false,
    autoplaySimilar: false, syncQueueFromServer: true, crossfadeSec: 3, pauseFadeMs: 180, preloadUpcoming: true, preferDownloads: 'always',
    replayGain: 'off', replayGainPreampDb: 0, keepScreenAwake: false, batteryWarning: true,
  };
  const settings = createStore<Record<string, any>>(() => ({ ...initial }));
  settings.setState(Object.fromEntries(Object.keys(initial).map((key) => [
    `set${key[0].toUpperCase()}${key.slice(1)}`,
    (value: unknown) => { updates.push([key, value]); settings.setState({ [key]: value }); },
  ])));
  const auth = createStore<Record<string, any>>(() => ({ auth: { serverType: 'navidrome' }, offline: false }));
  const glass = createStore(() => ({ recipe: 'dock', setRecipe: async () => {}, hydrate: async () => {} }));
  const context = { local: false, params: {} as { setting?: string; settingVisit?: string } };
  const ui = Object.fromEntries(['SelectList', 'SettingRow', 'SettingsGroup', 'SettingsPage', 'SliderRow', 'SwitchList']
    .map((name) => [name, name]));
  const imports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX, 'react-native': { Platform: { OS: 'android' } },
    'expo-router': { useRouter: () => ({ push: (path: unknown) => pushes.push(path) }),
      useLocalSearchParams: () => context.params, Redirect: 'Redirect' },
    '@/components/PlayerCarouselSettings': { PlayerCarouselSettings: 'PlayerCarouselSettings' },
    '@/components/PlayerEffectChoices': { PlayerEffectChoices: 'PlayerEffectChoices' },
    '@/components/PlayerPreviewStage': { PlayerPreviewStage: 'PlayerPreviewStage' },
    '@/components/PlayerSettingsPreviews': { MiniPlayerPreview: 'MiniPlayerPreview', LyricsCardPreview: 'LyricsCardPreview' },
    '@/components/LyricColorSettings': { LyricColorSettings: 'LyricColorSettings' },
    '@/components/Dialog': { Dialog: 'Dialog' },
    '@/hooks/useLyricLanguageSettings': { useLyricLanguageSettings: () => ({ ready:true, translation:true, reading:true, count:0, supported:true }) },
    '@/components/DockScrollView': { DockScrollView: 'DockScrollView' },
    '@/components/BarBlur': { canBlurBars: true },
    '@/components/AudioQualityBadge': { AudioQualityBadgePreview: 'AudioQualityBadgePreview' },
    '@/components/SettingsUI': { ...ui, settingsStyles: { content: {} } },
    '@/hooks/useLocalProfile': { useLocalProfile: () => context.local },
    '@/i18n': { useT: () => (key: string) => key },
    '@/store/equalizer': { useEqualizer: (select: (s: object) => unknown) => select({ supported: true }) },
    '@/store/settings': { useSettings: settings,
      SPOKEN_SKIP_OPTIONS: [0, 5, 10, 15, 30, 45, 60, 90], SPOKEN_REWIND_OPTIONS: [0, 15, 30, 60, 120, 300],
      SPOKEN_SPEED_OPTIONS: [0, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3],
      BITRATE_OPTIONS: [{ value: 0, label: 'Original' }, { value: 128, label: '128 kbps' }],
      PAUSE_FADE_OPTIONS: [0, 180, 300, 600], TRANSCODE_FORMATS: ['', 'opus'], LYRICS_SIZE_MIN: 14, LYRICS_SIZE_MAX: 48,
      REPLAY_GAIN_PREAMP_LIMIT: 12, clampReplayGainPreamp: (value: number) => value,
    },
    '@/store/auth': { useAuthStore: auth }, '@/store/playerGlass': { usePlayerGlass: glass },
    '@/store/toast': { useToast: (select: (state: unknown) => unknown) => select({ show: () => {} }) },
    '@/theme': { useTheme: () => ({}) },
  };
  function load(file: string): Record<string, any> {
    const source = ts.transpileModule(readFileSync(new URL(`../src/${file}.tsx`, import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports: Record<string, any> = {};
    runInNewContext(source, { exports, require: (name: string) => { assert.ok(name in imports, name); return imports[name]; } });
    return exports;
  }
  if (route === 'player') imports['@/components/PlayerPreferenceSections'] = load('components/PlayerPreferenceSections');
  if (route === 'lyrics') imports['@/components/LyricsPreferenceSections'] = load('components/LyricsPreferenceSections');
  const exports = load(`app/settings/${route}`);
  let renderer!: ReactTestRenderer;
  const rows = (type: string, label?: string) => renderer.root.findAll((node) => node.type === type as any
    && (label === undefined || node.props.label === label));
  const toggles = () => rows('SwitchList').flatMap((node) => node.props.options);
  return { updates, pushes, settings, auth, context, rows, toggles,
    mount: async () => { await act(async () => { renderer = create(React.createElement(exports.default)); }); },
    refresh: async () => { await act(async () => { renderer.update(React.createElement(exports.default)); }); },
    close: async () => { await act(async () => { renderer?.unmount(); }); },
  };
}

test('moved lyric controls preserve saved values and update the same settings without resetting player preferences', async () => {
  const h = screenHarness('lyrics');
  try {
    await h.mount();
    assert.deepEqual(h.updates, [], 'opening the reorganized page must never apply defaults');
    assert.equal(h.rows('PlayerPreviewStage')[0].props.initial, 'lyrics');
    assert.equal(h.rows('LyricsCardPreview').length, 1);
    const groupTitles = h.rows('SettingsGroup').map((group) => group.props.title);
    assert.ok(!groupTitles.includes('Lyrics source') && !groupTitles.includes('Lyrics tools'));
    assert.equal(h.rows('SelectList', 'Lyrics source')[0].props.value, 'local');
    assert.equal(h.rows('SliderRow', 'Lyrics size')[0].props.value, 24);
    assert.equal(h.rows('SelectList', 'Lyrics weight')[0].props.value, '500');
    assert.equal(h.rows('SelectList', 'Lyrics alignment')[0].props.value, 'center');
    assert.equal(h.toggles().find((row) => row.label === 'Blur inactive lyrics').value, true);
    await act(async () => {
      h.rows('SliderRow', 'Lyrics size')[0].props.onChange(30);
      h.rows('SelectList', 'Lyrics source')[0].props.onChange('online');
      h.toggles().find((row) => row.label === 'Blur inactive lyrics').onChange(false);
    });
    assert.deepEqual(h.updates, [['lyricsSize', 30], ['lyricsSource', 'online'], ['blurInactiveLyrics', false]]);
    assert.equal(h.settings.getState().playerPresentation, 'amll');
    await act(async () => { h.rows('SettingRow', 'Lyric fonts')[0].props.onPress(); h.rows('SettingRow', 'Lyrics tools')[0].props.onPress(); });
    assert.deepEqual(h.pushes, ['/settings/lyric-fonts', '/settings/lyrics-tools']);
  } finally { await h.close(); }
});

test('player groups keep appearance and gesture controls, navigate to lyrics, and preserve account-specific controls', async () => {
  const h = screenHarness('player');
  try {
    await h.mount();
    assert.deepEqual(h.updates, []);
    assert.equal(h.rows('PlayerPreviewStage')[0].props.initial, 'player');
    assert.equal(h.rows('MiniPlayerPreview').length, 1);
    assert.equal(h.rows('PlayerCarouselSettings').length, 1);
    assert.deepEqual(h.rows('PlayerEffectChoices').map(row => row.props.kind), ['artwork', 'background']);
    const [shortcuts] = h.rows('SettingsGroup');
    assert.deepEqual(shortcuts.findAllByType('SettingRow' as any).map((row) => row.props.label), ['Customize player', 'Lyrics', 'Comment services']);
    assert.equal(h.rows('SelectList', 'Player background')[0].props.description, 'Applies only to the Resonus layout.');
    assert.equal(h.rows('SelectList', 'On cover tap')[0].props.value, 'none');
    assert.equal(h.rows('SelectList', 'On cover double tap')[0].props.value, 'screen');
    assert.equal(h.rows('SelectList', 'Lyrics source').length, 0, 'lyrics editing has one dedicated destination');
    assert.ok(h.toggles().some((row) => row.label === 'Show rating'));
    assert.equal(h.toggles().find((row) => row.label === 'Full-screen artwork').value, false);
    assert.equal(h.rows('SelectList', 'Quality badge style')[0].props.value, 'text');
    assert.equal(h.rows('AudioQualityBadgePreview').length, 1);
    await act(async () => {
      h.rows('SettingRow', 'Customize player')[0].props.onPress();
      h.rows('SettingRow', 'Lyrics')[0].props.onPress();
      h.rows('SettingRow', 'Comment services')[0].props.onPress();
      h.rows('SelectList', 'Player background')[0].props.onChange('color');
    });
    assert.deepEqual(h.pushes, ['/settings/customize-player', '/settings/lyrics', '/settings/comments']);
    assert.deepEqual(h.updates, [['playerBackground', 'color']]);
    await act(async () => { h.settings.setState({ playerPresentation: 'resonus' }); });
    assert.equal(h.rows('SelectList', 'Player background')[0].props.description, undefined);
    assert.equal(h.rows('PlayerCarouselSettings').length, 0);
    h.context.local = true;
    await act(async () => { h.auth.setState({ auth: null }); });
    assert.ok(!h.toggles().some((row) => row.label === 'Show artist card' || row.label === 'Show rating'));
    assert.ok(h.toggles().some((row) => row.label === 'Show system volume'));
  } finally { await h.close(); }
});

test('existing search and external deep links to old player lyric anchors redirect to the exact moved control', async () => {
  const h = screenHarness('player');
  h.context.params = { setting: 'Blur inactive lyrics', settingVisit: 'saved-visit' };
  try {
    await h.mount();
    const href = h.rows('Redirect')[0].props.href;
    assert.equal(href.pathname, '/settings/lyrics');
    assert.equal(href.params.setting, 'Blur inactive lyrics');
    assert.equal(href.params.settingVisit, 'saved-visit');
    assert.deepEqual(h.updates, []);
  } finally { await h.close(); }
});

test('regrouped playback keeps sound available offline and retains disabled streaming policies without exposing them to local profiles', async () => {
  const h = screenHarness('playback');
  try {
    h.auth.setState({ offline: true });
    await h.mount();
    assert.equal(h.rows('SelectList', 'Streaming quality (Wi-Fi)')[0].props.disabled, true);
    assert.equal(h.rows('SelectList', 'Streaming quality (mobile data)')[0].props.disabled, true);
    await act(async () => { h.rows('SliderRow', 'Crossfade')[0].props.onChange(5); });
    assert.deepEqual(h.updates, [['crossfadeSec', 5]]);
    const fade = h.rows('SelectList', 'Pause and resume fade')[0];
    assert.equal(fade.props.value, 180);
    await act(async () => { fade.props.onChange(0); });
    assert.deepEqual(h.updates, [['crossfadeSec', 5], ['pauseFadeMs', 0]]);
    h.context.local = true; await h.refresh();
    assert.equal(h.rows('SelectList', 'Streaming quality (Wi-Fi)').length, 0);
    assert.ok(h.rows('SelectList', 'Normalize volume').length);
    assert.ok(!h.toggles().some((row) => row.label === 'Autoplay'));
    await act(async () => { h.rows('SettingRow', 'Linked songs in shuffle')[0].props.onPress(); });
    assert.deepEqual(h.pushes, ['/settings/shuffle-links']);
  } finally { await h.close(); }
});

test('player appearance can select all eight upstream progress bars and restore the original layout style', async () => {
  const h = screenHarness('player');
  try {
    await h.mount();
    const row = () => h.rows('SelectList', 'Progress bar')[0].props;
    assert.equal(row().value, 'default');
    const choices = Array.from(row().options, (entry: any) => entry.value);
    assert.deepEqual(choices, ['default', 'normal', 'thin', 'thick', 'wavy', 'dots', 'gap', 'segments', 'inside']);
    for (const choice of choices.slice(1).concat('default')) {
      await act(async () => { row().onChange(choice); });
      assert.equal(row().value, choice);
      assert.equal(h.settings.getState().playerPresentation, 'amll');
    }
  } finally { await h.close(); }
});

test('launch, transport, queue, spoken audio and preload controls edit their own preference only', async () => {
  const h = screenHarness('playback');
  try {
    await h.mount();
    assert.deepEqual(h.updates, []);
    await act(async () => {
      for (const [label, value] of [
        ['Play music on launch', true], ['Remember music position', false], ['Keep queue in order', true],
        ['Enhance speech', true], ['Shorten silent pauses', true], ['Show favorite on lock screen', false],
      ]) h.toggles().find((item) => item.label === label).onChange(value);
      for (const [label, value] of [
        ['Hold previous or next', 'accelerate'], ['Default spoken audio speed', 1.25],
        ['Skip back instead of previous', 15], ['Skip forward instead of next', 30], ['Smart rewind on resume', 60],
      ] as const) {
        const row = h.rows('SelectList', label)[0].props;
        assert.ok(row.options.some((choice: { value: unknown }) => choice.value === value));
        row.onChange(value);
      }
      h.rows('SliderRow', 'Tracks to preload')[0].props.onChange(2);
    });
    assert.deepEqual(h.updates, [
      ['autoplayOnLaunch', true], ['rememberMusicPosition', false], ['queueKeepsOrder', true],
      ['spokenEnhanceVoice', true], ['spokenShortenSilence', true], ['lockScreenFavorite', false],
      ['holdSeekMode', 'accelerate'], ['spokenDefaultSpeed', 1.25], ['spokenSkipBackSec', 15],
      ['spokenSkipForwardSec', 30], ['spokenRewindLimitSec', 60], ['preloadCount', 2],
    ]);
    await act(async () => h.toggles().find((item) => item.label === 'Preload upcoming tracks').onChange(false));
    assert.equal(h.rows('SliderRow', 'Tracks to preload').length, 0);
    assert.equal(h.settings.getState().preloadCount, 2);
  } finally { await h.close(); }
});

test('crossfade, gapless, app volume and server source controls preserve hidden choices', async () => {
  const h = screenHarness('playback');
  const toggle = (label: string) => h.toggles().find((item) => item.label === label);
  try {
    await h.mount();
    assert.ok(!toggle('Gapless playback'));
    assert.equal(h.rows('SliderRow', 'App volume level').length, 0);
    await act(async () => {
      h.rows('SelectList', 'Crossfade mode')[0].props.onChange('smart');
      h.rows('SliderRow', 'Crossfade')[0].props.onChange(0);
      toggle('Independent app volume').onChange(true);
      h.rows('SelectList', 'Song radio source')[0].props.onChange('serverFirst');
    });
    assert.equal(h.rows('SelectList', 'Crossfade mode').length, 0);
    assert.equal(toggle('Gapless playback').value, true);
    await act(async () => {
      toggle('Gapless playback').onChange(false);
      h.rows('SliderRow', 'App volume level')[0].props.onChange(65);
      h.rows('SliderRow', 'Crossfade')[0].props.onChange(5);
    });
    assert.equal(h.rows('SelectList', 'Crossfade mode')[0].props.value, 'smart');
    assert.equal(h.settings.getState().applicationVolume, 0.65);
    assert.equal(h.settings.getState().gaplessEnabled, false);
    h.context.local = true;
    await h.refresh();
    assert.equal(h.rows('SelectList', 'Song radio source').length, 0);
    assert.equal(h.settings.getState().songRadioSource, 'serverFirst');
  } finally { await h.close(); }
});
