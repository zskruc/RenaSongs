import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHiddenPlayerMenuActions } from '@/lib/playerMenuActions';

test('menu visibility preferences keep valid action IDs independently per media type', () => {
  const result = readHiddenPlayerMenuActions({
    music: ['favorite', 'favorite', 'transition', 'episodeDetails'],
    podcast: ['episodeDetails', 'lyrics', 12],
    audiobook: ['chapters', 'transition'],
  });
  assert.deepEqual(result, {
    music: ['favorite', 'transition'],
    podcast: ['episodeDetails'],
    audiobook: ['chapters'],
  });
  assert.deepEqual(readHiddenPlayerMenuActions({ music: 'sleep' }), { music: [], podcast: [], audiobook: [] });
});
