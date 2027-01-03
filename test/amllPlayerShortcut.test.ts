import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import * as icons from '@/lib/playerActionIcons';
import { PLAYER_ACTIONS, type PlayerAction } from '@/lib/playerControlLayout';

type Action = Exclude<PlayerAction, 'favorite'>;
type Track = { id: string; title: string; url?: string; vod?: boolean; book?: boolean; podcast?: string };
type Button = { label: string; active: boolean; selected: boolean; onPress: () => void };
type Options = { active?: boolean; remote?: boolean; showLyrics?: boolean; canSpeed?: boolean; location?: 'header' | 'bar' | 'edge' };
const source = ts.transpileModule(readFileSync(new URL('../src/components/AmllPlayerShortcut.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness() {
  const calls: string[] = [];
  const player = {
    song: { id: 'track', title: 'Test song' } as Track,
    shuffle: false, repeat: 'off', speed: 1, tuning: null as { rate: number } | null,
    sleepEndsAt: 0, sleepAtSongEnd: false, sleepSongsLeft: 0,
    toggleShuffle: () => calls.push('shuffle'), cycleRepeat: () => calls.push('repeat'),
  };
  const equalizer = { enabled: false };
  const range = { section: null as { songId: string } | null };
  const podcasts = { values: {} as Record<string, { speed: number }> };
  const store = <S>(state: S) => Object.assign((select: (value: S) => unknown) => select(state), { getState: () => state });
  let button: Button | undefined;
  function jsx(type: string, props: Button) {
    if (type === 'MediaButton') button = props;
    return { type, props };
  }
  const refs = new Map<Action, { current: unknown }[]>();
  let current: { current: unknown }[] = [], cursor = 0;
  const dependencies: Record<string, unknown> = {
    react: { useRef: (value: unknown) => current[cursor++] ??= { current: value } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View' },
    '@/components/AmllPlayerControls': { MediaButton: 'MediaButton' },
    '@/components/Icon': { default: 'Icon' },
    '@/lib/playerActionIcons': icons,
    '@/i18n': { useT: () => (text: string) => text },
    '@/api/data': { canGoIntoPlaylist: (song: Track) => !song.url },
    '@/lib/pushOnce': { pushOnce: (route: string) => calls.push(route) },
    '@/store/albumProgress': { isAudiobookTrack: (song: Track) => !!song.book },
    '@/store/player': {
      usePlayerStore: store(player), currentSong: (state: typeof player) => state.song,
      currentTrackTuning: (state: typeof player) => state.tuning,
      spokenSettingsKey: (song: Track) => song.podcast,
    },
    '@/store/settings': { useSettings: (select: (state: object) => unknown) => select({}) },
    '@/store/podcastPreferences': { usePodcastPreferences: store(podcasts) },
    '@/store/equalizer': { useEqualizer: store(equalizer) },
    '@/store/repeatRange': { useRepeatSection: store(range) },
    '@/store/playlistPicker': { usePlaylistPicker: store({ open: (songs: Track[]) => {
      assert.equal(songs.length, 1);
      assert.equal(songs[0], player.song);
      calls.push('playlist');
    } }) },
    '@/store/songComments': {
      canShowComments: (song: Track) => !!song.title && !song.url,
      openComments: (song: Track, follow: boolean) => {
        assert.equal(song, player.song);
        assert.equal(follow, true);
        calls.push('comments');
        return '37';
      },
    },
  };
  const api = {} as { AmllPlayerShortcut: (props: object) => unknown };
  runInNewContext(source, { exports: api, require: (name: string) => {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  } });
  function render(action: Action, options: Options = {}): Button {
    button = undefined;
    cursor = 0;
    current = refs.get(action) ?? [];
    refs.set(action, current);
    api.AmllPlayerShortcut({
      action, location: 'bar', song: player.song, active: true, remote: false, showLyrics: false, canSpeed: true,
      onLyrics: () => calls.push('lyrics'), onOutput: () => calls.push('output'),
      onSleep: () => calls.push('sleep'), onSpeed: () => calls.push('speed'), ...options,
    });
    assert.ok(button, 'shortcut renders a MediaButton');
    return button;
  }
  return { render, calls, player, range, equalizer, podcasts };
}

test('comments follow the current song using only a session in the route, and playlist picks exactly that song', () => {
  const h = harness();
  h.render('comments', { location: 'header' }).onPress();
  h.render('addToPlaylist').onPress();
  assert.deepEqual(h.calls, ['comments', '/song-comments?session=37', 'playlist']);
});

test('shuffle and repeat call the real player actions and reflect the selected mode on rerender', () => {
  const h = harness();
  assert.equal(h.render('shuffle').selected, false);
  assert.equal(h.render('repeat').selected, false);
  h.render('shuffle', { location: 'edge' }).onPress();
  h.render('repeat', { location: 'edge' }).onPress();
  assert.deepEqual(h.calls, ['shuffle', 'repeat']);
  h.player.shuffle = true;
  assert.equal(h.render('shuffle').selected, true);
  h.player.repeat = 'one';
  assert.equal(h.render('repeat').label, 'Repeat one song');
  h.player.repeat = 'all';
  assert.equal(h.render('repeat').label, 'Repeat all songs');
  assert.equal(h.render('repeat').selected, true);
});

test('sleep and speed shortcuts launch the player sheets and reflect active settings', () => {
  const h = harness();
  for (const key of ['sleepEndsAt', 'sleepAtSongEnd', 'sleepSongsLeft'] as const) {
    assert.equal(h.render('sleep').selected, false);
    const value = h.player[key];
    Object.assign(h.player, { [key]: value === false ? true : 1 });
    assert.equal(h.render('sleep').selected, true);
    Object.assign(h.player, { [key]: value });
  }
  assert.equal(h.render('speed').selected, false);
  h.player.speed = 1.5;
  assert.equal(h.render('speed').selected, true);
  h.render('speed').onPress();
  h.render('sleep').onPress();
  assert.deepEqual(h.calls, ['speed', 'sleep']);
});

test('lyrics and output toggle their panels, queue, EQ and A–B repeat keep their dedicated routes', () => {
  const h = harness();
  const lyrics = h.render('lyrics', { showLyrics: true });
  assert.equal(lyrics.selected, true);
  assert.equal(lyrics.label, 'Show cover');
  lyrics.onPress();
  const output = h.render('output', { remote: true });
  assert.equal(output.selected, true);
  output.onPress();
  h.render('queue').onPress();
  h.equalizer.enabled = true;
  assert.equal(h.render('equalizer').selected, true);
  h.render('equalizer').onPress();
  h.range.section = { songId: 'other' };
  assert.equal(h.render('abRepeat').selected, false);
  h.range.section.songId = h.player.song.id;
  assert.equal(h.render('abRepeat').selected, true);
  h.render('abRepeat').onPress();
  assert.deepEqual(h.calls, ['lyrics', 'output', '/queue', '/settings/equalizer', '/playback-range']);
});

test('inactive and stale buttons reject late native releases even when invoked directly', () => {
  const h = harness();
  const actions = PLAYER_ACTIONS.filter(action => action !== 'favorite');
  for (const action of actions) {
    const disabled = h.render(action, { active: false });
    assert.equal(disabled.active, false);
    disabled.onPress();
  }
  const stale = actions.map(action => h.render(action));
  h.player.song = { id: 'next', title: 'Second song' };
  for (const button of stale) button.onPress();
  assert.deepEqual(h.calls, []);
  h.render('addToPlaylist').onPress();
  assert.deepEqual(h.calls, ['playlist']);
});

test('unsupported tracks and remote playback cannot dispatch unavailable actions', () => {
  const h = harness();
  function blocked(action: Action, options?: Options) {
    const button = h.render(action, options);
    assert.equal(button.active, false);
    button.onPress();
  }
  blocked('speed', { canSpeed: false });
  blocked('abRepeat', { remote: true });
  h.player.song = { id: 'book', title: 'Book', book: true };
  blocked('comments');
  h.player.song = { id: 'stream', title: 'Station', url: 'example' };
  blocked('addToPlaylist');
  blocked('comments');
  blocked('abRepeat');
  assert.deepEqual(h.calls, []);
});
