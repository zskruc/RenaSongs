import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lyricsShareText } from '@/lib/lyricShare';

const lines = [
  { value: '  First line\n', translation: 'Translation' },
  { value: ' ' },
  { value: 'Second line' },
  { value: 'Unselected line' },
];

test('shares selected lyric text in song order without duplicate lines or companions', () => {
  assert.equal(
    lyricsShareText(lines, [2, 0, 2, 1, -1, 99, 1.5], ' Sample title ', ' Sample artist '),
    'First line\nSecond line\n\n— Sample title · Sample artist',
  );
});

test('omits empty selections and handles missing attribution', () => {
  assert.equal(lyricsShareText(lines, [1, 4], 'Title', 'Artist'), '');
  assert.equal(lyricsShareText(lines, [], 'Title', 'Artist'), '');
  assert.equal(lyricsShareText(lines, [0]), 'First line');
  assert.equal(lyricsShareText(lines, [0], undefined, 'Artist'), 'First line\n\n— Artist');
});
