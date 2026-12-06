import assert from 'node:assert/strict';
import test from 'node:test';

import { breaksGenreWord } from '@/lib/genreLabel';

const lines = (...texts: string[]) => texts.map((text) => ({ text }));

test('detects Android line wrapping inside a long genre word', () => {
  assert.equal(breaksGenreWord('Adult Contemporary', lines('Adult Cont', 'emporary')), true);
  assert.equal(breaksGenreWord('Современная классика', lines('Современ', 'ная классика')), true);
});

test('does not shrink legitimate spaces, hyphens or Chinese wraps', () => {
  assert.equal(breaksGenreWord('Adult Contemporary', lines('Adult', 'Contemporary')), false);
  assert.equal(breaksGenreWord('Post-Rock', lines('Post-', 'Rock')), false);
  assert.equal(breaksGenreWord('中国流行音乐', lines('中国流行', '音乐')), false);
  assert.equal(breaksGenreWord('Jazz', lines('Jazz')), false);
});
