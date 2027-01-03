import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { musicHoldPosition, type MusicHoldSeek } from '@/lib/musicHoldSeek';
import type { Song } from '@/api/subsonic';

const hold: MusicHoldSeek = {
  start: 20, lower: 0, upper: 180, direction: 'next', mode: 'accelerate', startedAt: 1000,
};

test('hold projection uses elapsed time and reaches a constant speed after four seconds', () => {
  assert.equal(musicHoldPosition(hold, 500), 20);
  assert.equal(musicHoldPosition({ ...hold, mode: 'smooth' }, 6000), 35);
  assert.equal(musicHoldPosition(hold, 3000), 30.5);
  assert.equal(musicHoldPosition(hold, 5000), 50);
  assert.equal(musicHoldPosition(hold, 6000), 62);
  assert.equal(musicHoldPosition({ ...hold, upper: 7200 }, 6000), 116);
});

test('forward and reverse stay within the active range without wrapping or jumping back at the tail', () => {
  assert.equal(musicHoldPosition({ ...hold, direction: 'previous', lower: 18 }, 3000), 18);
  assert.equal(musicHoldPosition({ ...hold, lower: 20, upper: 21 }, 3000), 20.95);
  assert.equal(musicHoldPosition({ ...hold, start: 179.8 }, 3000), 179.8);
  assert.equal(musicHoldPosition(hold, 90000), 179);
});

const compiled = ts.transpileModule(readFileSync(new URL('../src/components/SkipPeek.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function harness(mode = 'smooth', overrides: Partial<Song> = {}, back = 0, forward = 0) {
  const seeks: number[] = [], peeks: string[] = [];
  const clock = { now: 1000, intent: 1, seek: 1 };
  const player = { song: { id: 'a', title: 'A', ...overrides }, isPlaying: false, isBuffering: false,
    positionSec: 20, durationSec: 180, index: 0, seekTo: (time: number) => seeks.push(time) };
  const loop = { section: null as { songId: string; start: number; end: number } | null };
  let cleanup!: () => void;
  let notify!: () => void;
  let background!: (state: string) => void;
  const deps: Record<string, unknown> = {
    '@/i18n': { useT: () => (key: string, values: {n: number}) => key.replace('{n}', String(values.n)) },
    'react/jsx-runtime': { jsx: (type: unknown, props: unknown) => ({ type, props }) },
    react: { useState: () => [undefined, () => {}], useRef: () => ({ current: null }),
      useLayoutEffect: (fn: () => () => void) => { cleanup = fn(); } },
    'react-native': { AppState: { currentState: 'active', addEventListener: (_: string, fn: typeof background) => {
      background = fn; return { remove() {} };
    } } },
    '@/store/player': {
      spokenSettingsKey: (song: Song) => song.podcastChannelId || song.mediaKind === 'podcast' || song.mediaKind === 'audiobook',
      currentSong: () => player.song, peekSkip: (dir: string) => { peeks.push(dir); return null; },
      playbackIntentVersion: () => clock.intent, playbackUserSeekVersion: () => clock.seek,
      usePlayerStore: { getState: () => player, subscribe: (fn: typeof notify) => { notify = fn; return () => {}; } },
    },
    '@/lib/musicHoldSeek': { musicHoldPosition },
    '@/lib/haptics': { haptic() {} },
    '@/lib/currentContentKind': { isSpokenContent: (song: Song) => !!song.mediaKind && song.mediaKind !== 'music' },
    '@/store/settings': { useSettings: (read: (settings: object) => unknown) => read({ holdSeekMode: mode, spokenSkipBackSec: back, spokenSkipForwardSec: forward }) },
    '@/store/repeatRange': { useRepeatSection: { getState: () => loop } },
    '@/theme': { themed() {} },
  };
  const exports: Record<string, any> = {};
  runInNewContext(compiled, { exports, require: (key: string) => deps[key] ?? {}, performance: { now: () => clock.now } });
  const controls = exports.useSkipPeek(true, player.song);
  const event = { nativeEvent: { identifier: '1', touches: [] } };
  function press(direction = 'next') {
    const button = controls.bind(direction);
    button.onTouchStart?.(event);
    button.onLongPress(event);
    return button;
  }
  return { controls, clock, player, loop, seeks, peeks, press, event, cleanup, notify, background };
}

test('a held transport seeks only on a valid lift, once, without starting paused playback', () => {
  const h = harness();
  const button = h.press();
  h.clock.now += 2000;
  button.onPressOut(h.event);
  assert.deepEqual(h.seeks, []);
  button.onTouchEnd({ nativeEvent: { identifier: 'other' } });
  assert.deepEqual(h.seeks, []);
  button.onTouchEnd(h.event);
  button.onTouchEnd(h.event);
  assert.deepEqual(h.seeks, [26]);
  assert.equal(h.player.isPlaying, false);
  h.loop.section = { songId: 'a', start: 17, end: 35 };
  const previous = h.press('previous');
  h.clock.now += 5000;
  previous.onTouchEnd(h.event);
  assert.deepEqual(h.seeks, [26, 17]);
});

test('leaving the rect, changing songs or intent, backgrounding and a cancelled touch never seek', () => {
  for (const cancel of ['outside', 'song', 'duplicate', 'intent', 'seek', 'cancel', 'hide', 'background', 'loop']) {
    const h = harness('accelerate');
    const button = h.press();
    h.clock.now += 4000;
    switch (cancel) {
      case 'outside': button.onPressOut({ nativeEvent: { touches: [h.event] } }); break;
      case 'song': h.player.song = { ...h.player.song, id: 'b' }; break;
      case 'duplicate': h.player.index++; h.notify(); h.player.index--; break;
      case 'intent': h.clock.intent++; break;
      case 'seek': h.clock.seek++; break;
      case 'cancel': button.onTouchCancel(h.event); break;
      case 'hide': h.cleanup(); break;
      case 'background': h.background('background'); break;
      case 'loop': h.loop.section = { songId: 'a', start: 18, end: 30 }; break;
    }
    button.onTouchEnd(h.event);
    assert.deepEqual(h.seeks, [], cancel);
  }
});

test('preview mode and spoken or unseekable tracks keep adjacent song previews', () => {
  for (const h of [harness('off'), harness('smooth', { podcastChannelId: 'rss' }),
    harness('smooth', { mediaKind: 'audiobook' }), harness('accelerate', { url: 'radio' }), harness('smooth', { mediaKind: 'podcast' })]) {
    const button = h.press();
    h.clock.now += 1000;
    button.onTouchEnd?.(h.event);
    assert.deepEqual(h.seeks, []);
    assert.deepEqual(h.peeks, ['next']);
  }
});


test('spoken buttons replace only configured sides, seek from the live position and keep the old preview on hold', () => {
  const h = harness('accelerate', { podcastChannelId: 'channel' }, 15, 30);
  const back = h.controls.spokenButton('previous', 38, 'white');
  const forward = h.controls.spokenButton('next', 38, 'white');
  assert.equal(back.label, 'Back 15 seconds');
  assert.equal(forward.label, 'Forward 30 seconds');
  assert.equal(forward.glyph.props.seconds, 30);
  h.player.positionSec = 10;
  back.onPress();
  forward.onPress();
  h.player.positionSec = 178;
  forward.onPress();
  assert.equal(h.press().delayLongPress, 260);
  assert.deepEqual(h.peeks, ['next']);
  assert.deepEqual(h.seeks, [0, 40, 179]);
  assert.equal(h.player.isPlaying, false);
  h.player.song = { ...h.player.song, id: 'other' };
  forward.onPress();
  assert.equal(h.seeks.length, 3);
});

test('spoken settings respect A-B and never replace music or the other direction', () => {
  const h = harness('off', { mediaKind: 'audiobook' }, 45, 0);
  h.loop.section = { songId: 'a', start: 15, end: 23 };
  h.controls.spokenButton('previous', 34, 'white').onPress();
  assert.deepEqual(h.seeks, [15]);
  assert.equal(h.controls.spokenButton('next', 34, 'white'), undefined);
  const music = harness('smooth', { mediaKind: 'music' }, 15, 30);
  assert.equal(music.controls.spokenButton('previous', 34, 'white'), undefined);
  assert.equal(music.controls.spokenButton('next', 34, 'white'), undefined);
});
