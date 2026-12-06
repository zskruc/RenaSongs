import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Song } from '@/api/subsonic';
import { SAVED_QUEUE_WINDOW, savedQueueSnapshot } from '@/lib/savedQueue';

const queue = Array.from({ length: 2000 }, (_, index): Song => ({ id: `song-${index}`, title: `${index}`, duration: 180 }));
const state = { queue, positionSec: 64, space: 'music' as const, shuffle: false, repeat: 'off' as const,
  speed: 1, queueDealt: false, source: 'Album', sourceHref: '/album/example' };

test('saved queue window preserves the exact current occurrence beyond the first 500 tracks', () => {
  const items = queue.slice();
  items[1472] = items[1473];
  const snapshot = savedQueueSnapshot({ ...state, queue: items, index: 1473 });
  assert.ok(snapshot);
  assert.equal(snapshot.songCount, SAVED_QUEUE_WINDOW);
  assert.equal(snapshot.session.songs[snapshot.session.index - 1].id, 'song-1473');
  assert.equal(snapshot.session.songs[snapshot.session.index].id, 'song-1473');
  assert.equal(snapshot.session.songs[snapshot.session.index + 1].id, 'song-1474');
  assert.equal(snapshot.session.position, 64);
});

test('saved queue keeps a full bounded window even when the current song is last', () => {
  const snapshot = savedQueueSnapshot({ ...state, index: 1999 });
  assert.ok(snapshot);
  assert.equal(snapshot.songCount, SAVED_QUEUE_WINDOW);
  assert.equal(snapshot.session.index, SAVED_QUEUE_WINDOW - 1);
  assert.equal(snapshot.currentSong.id, 'song-1999');
});

test('live stations do not archive credentials, media URLs, file paths or playhead', () => {
  const song = { id: 'radio-id', title: 'Station', localUri: 'file:///private/audio', url: 'https://secret@example.com/live' };
  const snapshot = savedQueueSnapshot({ ...state, queue: [song], index: 0, space: 'radio' });
  assert.ok(snapshot);
  const json = JSON.stringify(snapshot);
  assert.doesNotMatch(json, /secret|file:\/\/\/private/);
  assert.equal(snapshot.session.position, 0);
});
