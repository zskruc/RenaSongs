/** Which artists a song lets you go to. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { artistTargets, guestArtistCredit } from '@/lib/artistNav';

const ids = (list: { id: string }[]) => list.map((a) => a.id);

describe('artistTargets', () => {
  it('adds remixers after the artists, once', () => {
    const song = {
      artists: [{ id: 'a', name: 'A' }],
      contributors: [
        { role: 'remixer', artist: { id: 'r', name: 'R' } },
        { role: 'remixer', artist: { id: 'a', name: 'A' } },
        { role: 'composer', artist: { id: 'c', name: 'C' } },
      ],
    };
    assert.deepEqual(ids(artistTargets(song)), ['a', 'r']);
  });

  it('falls back to artistId when the list has no usable ids', () => {
    const song = { artist: 'A', artistId: 'a', artists: [{ id: '', name: 'A' }] };
    assert.deepEqual(ids(artistTargets(song)), ['a']);
  });

  it('keeps a remixer even without any artist', () => {
    const song = { contributors: [{ role: 'remixer', artist: { id: 'r', name: 'R' } }] };
    assert.deepEqual(ids(artistTargets(song)), ['r']);
  });
});

describe('guestArtistCredit', () => {
  const page = { id: 'page', name: '陈奕迅' };

  it('uses structured identities even if the display string omits guests', () => {
    const song = { artist: page.name, artists: [page, { id: 'guest', name: '王菲' }] };
    assert.equal(guestArtistCredit(song, page), '王菲');
    assert.deepEqual(song.artists, [page, { id: 'guest', name: '王菲' }]);
  });

  it('removes a repeated solo credit and keeps a different artist with the same name', () => {
    assert.equal(guestArtistCredit({ artist: page.name, artists: [page] }, page), undefined);
    assert.equal(guestArtistCredit({ artist: page.name, artists: [{ id: 'other', name: page.name }] }, page), page.name);
    assert.equal(guestArtistCredit({ artist: page.name, artistId: 'other' }, page), page.name);
  });

  it('uses a matched name in older unstructured credits and keeps other names intact', () => {
    assert.equal(guestArtistCredit({ artist: '陈奕迅 • 王菲', artistId: page.id }, page), '王菲');
    assert.equal(guestArtistCredit({ artist: 'Chen, 王菲' }, page), 'Chen, 王菲');
    assert.equal(guestArtistCredit({ artist: 'Earth, Wind & Fire' }, { id: 'earth', name: 'Earth, Wind & Fire' }), undefined);
  });
});
