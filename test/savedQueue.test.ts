import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Song } from '@/api/subsonic';
import { queueMixSeed, readSavedQueueContext, SAVED_QUEUE_WINDOW, savedQueueSnapshot } from '@/lib/savedQueue';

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

test('an autoplay mix keeps its seed outside the bounded window and keeps marks by occurrence', () => {
  const seed: Song = { id: 'seed', title: 'Mix seed', localUri: 'file:///private/seed.flac' };
  const items: Song[] = [seed, ...queue.map((song) => ({ ...song, fromMix: true }))];
  items[1474] = { ...items[1473], fromMix: false, queued: true };
  const snapshot = savedQueueSnapshot({ ...state, queue: items, index: 1473, queuedCount: 1 });
  assert.ok(snapshot);
  const { session } = snapshot;
  assert.equal(session.songs.some((song) => song.id === seed.id), false);
  assert.deepEqual(session.radioSeed, { id: seed.id, title: seed.title });
  assert.equal(session.radioMode, undefined);
  assert.equal(session.nextCount, 1);
  assert.equal(session.songs[session.index].id, session.songs[session.index + 1].id);
  assert.equal(session.trackOrigins?.[session.index], 'mix');
  assert.equal(session.trackOrigins?.[session.index + 1], 'queued');
  const restored = session.songs.map((song, i) => ({
    ...song, fromMix: session.trackOrigins?.[i] === 'mix', queued: session.trackOrigins?.[i] === 'queued',
  }));
  assert.equal(queueMixSeed(restored, session.index, session.radioSeed)?.id, 'seed');
  assert.equal(queueMixSeed(restored, session.index + 1, session.radioSeed), null);
});

test('an explicitly started mix saves safe seed metadata and ignores invalid history extras', () => {
  const snapshot = savedQueueSnapshot({ ...state, index: 0, radioMode: true,
    radioSeed: { id: 'seed', title: 'Starting point', localUri: 'file:///private/seed.flac', url: 'https://private.test/source' } });
  assert.ok(snapshot);
  assert.equal(snapshot.session.radioMode, true);
  assert.deepEqual(snapshot.session.radioSeed, { id: 'seed', title: 'Starting point' });
  const session = { ...snapshot.session, radioMode: undefined, radioSeed: undefined };
  const invalid = readSavedQueueContext({
    radioMode: true, radioSeed: { id: 'file:///private/seed.flac', title: 'Source' },
    trackOrigins: ['mix'], nextCount: 501,
  }, session);
  assert.equal(invalid.radioMode, undefined);
  assert.equal(invalid.radioSeed, undefined);
  assert.equal(invalid.trackOrigins, undefined);
  assert.equal(invalid.nextCount, undefined);
  assert.equal(invalid.index, snapshot.session.index);
  assert.equal(invalid.songs, snapshot.session.songs);
});
