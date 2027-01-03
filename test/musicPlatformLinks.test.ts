import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchingAppleMusicUrl, musicPlatformLinks } from '../src/lib/musicPlatformLinks';

const song = { title: '星 光', artist: 'A & B', album: 'First', duration: 180 };
const catalogSong = {
  trackId: 42, collectionId: 7, trackName: '星　光', artistName: 'A & B',
  collectionName: 'First', trackTimeMillis: 180_000, kind: 'song',
};

test('all six platform links use a public search and encode song and artist', () => {
  const links = musicPlatformLinks(song, 'zh-CN');
  assert.deepEqual(links.map((link) => new URL(link.url).host), [
    'music.apple.com', 'music.youtube.com', 'open.spotify.com', 'www.deezer.com', 'music.163.com', 'y.qq.com',
  ]);
  assert.ok(links.every(({ url }) => decodeURIComponent(url).includes('星 光 A & B')));
  assert.match(links[0].url, /^https:\/\/music\.apple\.com\/cn\/search\?/);
});

test('Apple Music uses catalog IDs only for a compatible, unambiguous recording', () => {
  assert.equal(matchingAppleMusicUrl([catalogSong], song, 'en'), 'https://music.apple.com/us/album/7?i=42');
  assert.equal(matchingAppleMusicUrl([{ ...catalogSong, artistName: 'Other' }], song, 'en'), undefined);
  assert.equal(matchingAppleMusicUrl([{ ...catalogSong, trackTimeMillis: 120000 }], song, 'en'), undefined);
  assert.equal(matchingAppleMusicUrl([{ ...catalogSong, kind: 'music-video' }], song, 'en'), undefined);
  assert.equal(matchingAppleMusicUrl([catalogSong, { ...catalogSong, trackId: 43 }], song, 'en'), undefined);
  assert.equal(matchingAppleMusicUrl([
    { ...catalogSong, trackId: 43, collectionName: 'Live', trackTimeMillis: 181000 }, catalogSong,
  ], song, 'en'), 'https://music.apple.com/us/album/7?i=42');
});
