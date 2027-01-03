import assert from 'node:assert/strict';
import test from 'node:test';
import type { Song } from '../src/api/subsonic';
import {
  duplicateQualityScore, duplicateSongBytes, duplicateSongSuffix, findDuplicateSongs, rankDuplicateSongs,
} from '../src/lib/duplicateSongs';

const track = (id: string, patch: Partial<Song> = {}): Song => ({
  id, title: 'La nuit', artist: 'Léa', duration: 60.25, ...patch,
});
const ids = (songs: readonly Song[]) => songs.map(song => song.id);

test('folds names and edge spaces while retaining editions, punctuation, internal spaces and distinct kana', async () => {
  const songs = [
    track('album', { artist: ' LÉA ', title: ' La nuit\n', album: 'LP', suffix: 'FLAC' }),
    track('single', { artist: 'lea', title: 'LA NUIT', album: 'Single', suffix: 'mp3' }),
    ...['La nuit (Live)', 'La nuit [Remastered]', 'La nuit!', 'La  nuit', 'が', 'か'].map(s => track(s, { title: s })),
    track('other', { artist: 'Eva' }),
  ];
  const groups = await findDuplicateSongs(songs);
  assert.equal(groups.length, 1);
  assert.deepEqual(ids(groups[0].songs), ['album', 'single']);
  assert.equal(groups[0].artist, 'LÉA');
  assert.equal(groups[0].title, 'La nuit');
  assert.deepEqual(await findDuplicateSongs([...songs].reverse()), groups);
});

test('uses a fixed two-second bucket including the lower bound, without a transitive duration chain', async () => {
  const durations = [59.99, 60, 61.999, 62, 63.1, 64];
  const groups = await findDuplicateSongs(durations.map((duration, i) => track(String(i), { duration })));
  assert.deepEqual(groups.map(g => ids(g.songs)), [['1', '2'], ['3', '4']]);
});

test('rejects missing evidence, duplicate IDs and unrelated content, even with equal sizes', async () => {
  const skip: Partial<Song>[] = [
    { artist: undefined }, { artist: '  ' }, { artist: '未知艺术家' }, { artist: 'Artista desconocido' },
    { title: '' }, { title: 'Unknown Title' }, { title: '<unknown>' },
    { duration: undefined }, { duration: NaN }, { duration: Infinity }, { duration: 0 }, { duration: -2 },
    { id: '' }, { genre: 'AudioBook' }, { genre: '播客' }, { mediaKind: 'podcast' }, { mediaKind: 'audiobook' },
    { url: 'https://example.invalid/live' }, { vod: true }, { podcastChannelId: 'feed' },
  ];
  for (const patch of skip) {
    const pair = ['x', 'y'].map(id => track(id, { album: 'Common', dlBytes: 1024, ...patch }));
    assert.deepEqual(await findDuplicateSongs(pair), [], JSON.stringify(patch));
  }
  assert.deepEqual(await findDuplicateSongs([track('a'), track('a'), track('podcast:1')]), []);
});

test('uses track credits before album credits, never falls back to the album name', async () => {
  const groups = await findDuplicateSongs([
    track('a', { artist: ' ', albumArtist: 'Léa' }),
    track('b', { artist: undefined, albumArtists: [{ id: '1', name: 'LEA' }] }),
    track('c', { artist: undefined, artists: [{ id: '2', name: 'Léa' }], albumArtist: 'Others' }),
    track('d', { artist: 'Lara', albumArtist: 'Lea' }),
    track('e', { artist: undefined, album: 'Léa' }),
  ]);
  assert.deepEqual(groups.map(g => ids(g.songs)), [['a', 'b', 'c']]);
});

test('group IDs cannot collide on title or artist delimiters and names use natural order', async () => {
  const names = [['A|B', 'C'], ['A', 'B|C'], ['Song 10', 'Art'], ['Song 2', 'Art']];
  const songs = names.flatMap(([title, artist], i) => ['b', 'a'].map(s => track(s + i, { title, artist })));
  const groups = await findDuplicateSongs(songs);
  assert.equal(new Set(groups.map(g => g.id)).size, 4);
  assert.deepEqual(groups.map(g => g.title), ['A', 'A|B', 'Song 2', 'Song 10']);
  assert.deepEqual(await findDuplicateSongs(songs.reverse()), groups);
});

test('scores the file actually available on the device, including legacy transcodes and SAF files', () => {
  const raw = { ...track('source', { suffix: 'FLAC', bitDepth: 24, samplingRate: 44100, bitRate: 902 }), size: 12 * 1048576 + 99 };
  assert.equal(duplicateQualityScore(raw), 10000 + 24 * 500 + 44 + 902 + 12);
  const transcoded = { ...raw, localUri: 'file:///downloads/1.mp3', dlBitRate: 128, dlBytes: 2 * 1048576 };
  assert.equal(duplicateQualityScore(transcoded), 130);
  assert.equal(duplicateSongSuffix(transcoded), 'mp3');
  assert.equal(duplicateSongBytes({ ...transcoded, dlBytes: 0 }), 0);
  assert.equal(duplicateQualityScore({ ...transcoded, dlBitRate: undefined }), 2);
  const local = track('saf', { localUri: 'content://documents/folder%2Fname%2EFLAC?hint=.mp3' });
  assert.equal(duplicateQualityScore(local), 10000);
  assert.equal(duplicateSongSuffix(track('malformed', { localUri: 'file:///music/50%.MP3' })), 'mp3');
  assert.equal(duplicateQualityScore(track('bad', { bitRate: Infinity, bitDepth: NaN, samplingRate: -1 })), 0);
});

test('all four preferences order a copy of the inputs and break equal ranks deterministically', () => {
  const songs = Object.freeze([
    track('largest', { dlBytes: 89000123 }),
    track('bitrate', { bitRate: 1300, suffix: 'FLAC', bitDepth: 16 }),
    track('quality', { suffix: 'ALAC', bitDepth: 24, samplingRate: 96000, bitRate: 1190 }),
    track('newest', { created: '2026-07-11T00:00:00Z' }),
    track('old', { addedAt: 12345, created: '2027-01-01' }),
  ]);
  for (const strategy of ['quality', 'bitrate', 'newest', 'size'] as const) {
    const ordered = rankDuplicateSongs(songs, strategy);
    assert.equal(ordered[0].id, strategy === 'size' ? 'largest' : strategy);
    assert.deepEqual(ordered, rankDuplicateSongs([...songs].reverse(), strategy));
  }
  assert.equal(songs[0].id, 'largest');
  const tied = [track('a', { samplingRate: 44100 }), track('b', { samplingRate: 48000 })];
  assert.equal(rankDuplicateSongs(tied, 'bitrate')[0].id, 'b');
});

test('yields during large scans and sorting, discarding cancelled or stale work', async () => {
  const songs = Array.from({ length: 1600 }, (_, i) => track(String(i), { title: 'Title ' + (799 - (i >> 1)) }));
  await assert.rejects(findDuplicateSongs([], () => false), /cancelled/);
  let active = true;
  setTimeout(() => { active = false; }, 0);
  await assert.rejects(findDuplicateSongs(songs, () => active), /cancelled/);
  const groups = await findDuplicateSongs(songs);
  assert.equal(groups.length, 800);
  assert.equal(groups[0].title, 'Title 0');
  assert.equal(groups.at(-1)?.title, 'Title 799');
  const single = await findDuplicateSongs(songs.map((song, bitRate) => ({ ...song, bitRate, title: 'Same' })));
  assert.equal(single.length, 1);
  assert.deepEqual(ids(single[0].songs), ids(songs).reverse());
});
