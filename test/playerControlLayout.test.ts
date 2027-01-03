import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignPlayerAction, DEFAULT_PLAYER_LAYOUT, MAX_BAR_ACTIONS, moveBarAction, normalizePlayerLayout,
  PLAYER_ACTIONS, PLAYER_LAYOUT_PRESETS, type PlayerControlLayout, type PlayerSlot,
} from '@/lib/playerControlLayout';

const base = PLAYER_LAYOUT_PRESETS.default;

test('profiles without a valid layout keep the original AMLL controls and hidden lyric bar', () => {
  for (const value of [undefined, null, true, 'primuse', [], { cover: 4, lyrics: true, showLyricBar: 'true' }]) {
    assert.deepEqual(normalizePlayerLayout(value), DEFAULT_PLAYER_LAYOUT);
  }
  assert.deepEqual(base, { header: 'favorite', leading: null, trailing: null, bar: ['lyrics', 'output', 'queue'] });
  const copy = normalizePlayerLayout(DEFAULT_PLAYER_LAYOUT);
  copy.cover.bar.length = 0;
  assert.equal(base.bar.length, 3);
});

test('imports discard duplicate and unknown actions, cap each bar and preserve intentional blanks', () => {
  const raw = {
    cover: { header: null, leading: 'repeat', trailing: 'repeat', bar: [2, null, 'unknown', 'repeat', ...PLAYER_ACTIONS] },
    lyrics: { header: null, leading: null, trailing: null, bar: [] },
    showLyricBar: true, showAlbum: 'yes', volumeBelow: 1,
  };
  const normalized = normalizePlayerLayout(raw);
  assert.deepEqual(normalized, {
    cover: { header: null, leading: 'repeat', trailing: null,
      bar: ['favorite', 'lyrics', 'output', 'queue', 'shuffle', 'sleep'] },
    lyrics: raw.lyrics, showLyricBar: true, showAlbum: false, volumeBelow: false,
  });
  assert.deepEqual(normalizePlayerLayout(normalized), normalized);
});

test('assignments move to a blank slot or swap occupied slots across the header, sides and bar', () => {
  const leading = assignPlayerAction(base, 'leading', 'lyrics');
  assert.deepEqual(leading, { ...base, leading: 'lyrics', bar: ['output', 'queue'] });
  const swapped = assignPlayerAction(leading, 0, 'favorite');
  assert.deepEqual(swapped, { ...leading, header: 'output', bar: ['favorite', 'queue'] });
  const appended = assignPlayerAction(swapped, swapped.bar.length, 'output');
  assert.deepEqual(appended, { ...swapped, header: null, bar: ['favorite', 'queue', 'output'] });
  assert.deepEqual(assignPlayerAction(appended, 3, 'favorite').bar, ['queue', 'output', 'favorite']);
  assert.deepEqual(assignPlayerAction(appended, 1, null).bar, ['favorite', 'output']);
  assert.deepEqual(assignPlayerAction(appended, 'leading', null), { ...appended, leading: null });
  assert.deepEqual(base.bar, ['lyrics', 'output', 'queue']);
});

test('all presets stay unique and stable after editing each available position', () => {
  for (const layout of Object.values(PLAYER_LAYOUT_PRESETS)) {
    const original = JSON.stringify(layout);
    const slots: PlayerSlot[] = ['header', 'leading', 'trailing', ...layout.bar.keys(), layout.bar.length];
    for (const slot of slots) {
      for (const action of [...PLAYER_ACTIONS, null]) {
        const edited = assignPlayerAction(layout, slot, action);
        assert.deepEqual(normalizePlayerLayout({ cover: edited }).cover, edited);
        assert.equal(JSON.stringify(layout), original);
      }
    }
  }
});

test('reordering shifts neighboring buttons without crossing either end or overflowing a full bar', () => {
  assert.deepEqual(moveBarAction(base, 0, 2).bar, ['output', 'queue', 'lyrics']);
  assert.deepEqual(moveBarAction(base, 2, 0).bar, ['queue', 'lyrics', 'output']);
  for (const invalid of [-1, .5, NaN, 4]) {
    assert.equal(moveBarAction(base, 0, invalid), base);
    assert.equal(moveBarAction(base, invalid, 0), base);
    assert.equal(assignPlayerAction(base, invalid, 'comments'), base);
  }
  const full: PlayerControlLayout = { ...base, bar: ['lyrics', 'queue', 'output', 'repeat', 'abRepeat', 'comments'] };
  assert.equal(assignPlayerAction(full, MAX_BAR_ACTIONS, 'favorite'), full);
  assert.deepEqual(assignPlayerAction(full, MAX_BAR_ACTIONS, 'queue').bar,
    ['lyrics', 'output', 'repeat', 'abRepeat', 'comments', 'queue']);
});
