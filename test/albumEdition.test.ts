import assert from 'node:assert/strict';
import { test } from 'node:test';
import { albumEditionPresentation, albumEditionSearchText, normalizeAlbumEdition, normalizeAlbumEditionDisplay, sharedAlbumEdition, visibleAlbumEdition } from '@/lib/albumEdition';

test('edition labels preserve explicit versions and do not repeat a title suffix', () => {
  assert.equal(visibleAlbumEdition('The Album', ' Deluxe Edition \0 '), 'Deluxe Edition');
  assert.equal(visibleAlbumEdition('The Album (Deluxe Edition)', 'deluxe edition'), undefined);
  assert.equal(visibleAlbumEdition('专辑（重制版）', '重制版'), undefined);
  assert.equal(visibleAlbumEdition('Redeluxe', 'Deluxe'), 'Deluxe');
  assert.equal(normalizeAlbumEdition(2026), undefined);
  assert.equal(albumEditionSearchText('The Album', 'Deluxe'), 'The Album Deluxe');
  assert.equal(albumEditionSearchText('The Album (Deluxe)', 'Deluxe'), 'The Album (Deluxe)');
});

test('album metadata falls back to consistent track tags without guessing across editions', () => {
  assert.equal(sharedAlbumEdition([{}, { albumVersion: 'Deluxe' }, { version: 'deluxe' }]), 'Deluxe');
  assert.equal(sharedAlbumEdition([{ albumVersion: 'Deluxe' }, { albumVersion: 'Vinyl' }]), undefined);
});

test('album display preferences move matching version text and leave actual title text and search intact', () => {
  assert.equal(normalizeAlbumEditionDisplay(undefined), 'below');
  assert.equal(normalizeAlbumEditionDisplay('junk'), 'below');
  assert.deepEqual(albumEditionPresentation('Album', 'Deluxe', 'inline'), { title: 'Album (Deluxe)' });
  assert.deepEqual(albumEditionPresentation('Album (Deluxe)', 'Deluxe', 'inline'), { title: 'Album (Deluxe)' });
  assert.deepEqual(albumEditionPresentation('专辑（重制版）', '重制版', 'below'), { title: '专辑', edition: '重制版' });
  assert.deepEqual(albumEditionPresentation('Album (Live) [Deluxe]', 'Deluxe', 'hidden'), { title: 'Album (Live)', edition: undefined });
  assert.deepEqual(albumEditionPresentation('Album (Live)', undefined, 'hidden'), { title: 'Album (Live)' });
  assert.equal(albumEditionSearchText('Album', 'Deluxe'), 'Album Deluxe');
});
