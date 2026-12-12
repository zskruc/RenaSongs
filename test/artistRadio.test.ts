import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Song } from '../src/api/subsonic';
import { artistRadioKey, artistRadioTracks } from '../src/lib/artistRadio';

const track = (id: string, extra: Partial<Song> = {}): Song => ({ id, title: id, ...extra });

test('artist radio keeps one occurrence of each song and alternates seed and similar tracks', () => {
  const tracks = artistRadioTracks([track('a'), track('b'), track('c')],
    [track('a'), track('d'), track('e')]);
  assert.deepEqual(tracks.map(({ id }) => id), ['a', 'b', 'd', 'c', 'e']);
  assert.equal(artistRadioKey(' Artist '), artistRadioKey('artist'));
  assert.notEqual(artistRadioKey('Artist', 'artist-one'), artistRadioKey('Artist', 'artist-two'));
});

test('persisted radio tracks are bounded and omit external media and playable paths', () => {
  const tracks = artistRadioTracks([
    track('episode', { mediaKind: 'podcast' }), track('chapter', { mediaKind: 'audiobook' }),
    track('stream', { url: 'https://example.invalid/radio' }), track('local', { localUri: 'file:///music.flac' }),
    ...Array.from({ length: 48 }, (_, index) => track(String(index))),
  ], []);
  assert.equal(tracks.length, 36);
  assert.equal(tracks[0].id, 'local');
  assert.equal(tracks[0].localUri, undefined);
});

test('artist radio keeps the seed catalog and accepts related artists or matching genres from the filler pool', () => {
  const seed = track('seed', { artist: 'Artist', genre: 'Post-Punk' });
  const tracks = artistRadioTracks([seed], [
    track('wrong', { artist: 'Other', genre: 'Pop' }),
    track('genre', { genre: 'post-punk' }),
    track('related', { artistId: 'neighbor', genre: 'Rock' }),
    track('disliked', { genre: 'Post-Punk' }),
  ], { related: [{ id: 'neighbor' }], eligible: (song) => song.id !== 'disliked' });
  assert.deepEqual(tracks.map(({ id }) => id), ['seed', 'genre', 'related']);
});
