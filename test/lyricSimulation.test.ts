import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LyricLine } from '../src/api/subsonic';
import { simulateLyricWords } from '../src/lib/lyricSimulation';

test('simulation preserves text, translations, line IDs and native input while weighting CJK and English syllables', () => {
  const lines = [{ start: 0, value: '清晨的微风', translation: 'Morning breeze', romanization: 'qing chen de wei feng' },
    { start: 5000, value: 'A quiet morning' }];
  const displayed = simulateLyricWords(lines, 12);
  assert.notEqual(displayed, lines);
  assert.equal(displayed[0].words?.length, 5);
  assert.equal(displayed[1].words?.length, 3);
  for (const [index, { words, ...line }] of displayed.entries()) {
    assert.deepEqual(line, lines[index]);
    assert.ok(words);
    assert.equal(words[0].start, line.start);
    assert.equal(words.map((w) => w.value).join(''), line.value);
    assert.ok(words.every((w, i) => w.end! > w.start && (!i || w.start >= words[i - 1].end!)));
    assert.ok(words.at(-1)!.end! < (lines[index + 1]?.start ?? 12000));
  }
  const english = displayed[1].words!;
  assert.ok(english[2].end! - english[2].start > english[0].end! - english[0].start);
  assert.equal(lines.some((line) => 'words' in line), false);
  assert.equal(simulateLyricWords(displayed, 12), displayed);
});

test('joining marks, punctuation, contractions, opening quotes, and mixed scripts are not orphan words', () => {
  const value = "  《你好》， ゆーき 한글 Don't self-made cafe\u0301! 🌙";
  const [row] = simulateLyricWords([{ start: 0, value }], 9);
  const words = row.words!;
  assert.deepEqual(words.map((w) => w.value), ["  《你", '好》， ', 'ゆー', 'き ', '한', '글 ', "Don't ", 'self-made ', 'cafe\u0301! 🌙']);
  assert.ok(words[1].end! < words[2].start, 'a comma leaves a breath');
  assert.equal(words.map((w) => w.value).join(''), value);
});

test('authored timing anywhere, including a backing or reading part, wins for the entire document', () => {
  const words = [{ start: 1200, end: 2300, value: 'Ah' }];
  for (const native of [{ words }, { romanization: 'Ah', romanizationWords: words }, { background: [{ value: 'Ah', words }] }]) {
    const source = [{ start: 0, value: 'One two' }, { start: 1000, value: 'Ah', ...native }];
    assert.equal(simulateLyricWords(source, 9), source);
  }
});

test('simultaneous rows share a boundary, untimed rows stay untouched, and song duration caps the last word', () => {
  const lines: LyricLine[] = [{ start: 100, value: '对唱' }, { value: 'Untimed note' },
    { start: 100, value: '和声' }, { start: 950, value: '终' }, { start: 1450, value: 'Outside' }];
  const shown = simulateLyricWords(lines, 1.3);
  assert.equal(shown[1], lines[1]);
  assert.equal(shown[4], lines[4]);
  assert.equal(shown[0].words!.at(-1)!.end, shown[2].words!.at(-1)!.end);
  assert.ok(shown[0].words!.at(-1)!.end! < 950);
  assert.ok(shown[3].words![0].end! <= 1300);
});

test('an instrumental break or unknown song duration never produces an endless sweep', () => {
  const lines = [{ start: 0, value: 'Yes' }, { start: 30000, value: '清晨的微风轻轻吹过' }];
  for (const duration of [0, NaN, Infinity, 400]) {
    const displayed = simulateLyricWords(lines, duration);
    assert.ok(displayed[0].words![0].end! <= 1150);
    assert.ok(displayed[1].words!.at(-1)!.end! <= 38000);
  }
});

test('invalid times, plain text, oversized rows and excessive word counts safely retain the original', () => {
  for (const lines of [[], [{ value: 'Unsynced' }], [{ start: -1, value: 'Negative' }], [{ start: NaN, value: 'Invalid' }],
    [{ start: 100, value: '   ' }, { start: 200, value: '🎵…' }], [{ start: 0, value: '字'.repeat(60) }],
    [{ start: 4000, value: 'Late' }, { start: 0, value: 'Early' }],
    Array.from({ length: 300 }, (_, i) => ({ start: i * 4000, value: '字'.repeat(30) }))]) {
    assert.equal(simulateLyricWords(lines, 0), lines);
  }
});
