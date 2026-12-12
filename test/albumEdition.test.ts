import assert from 'node:assert/strict';
import { test } from 'node:test';
import { albumEditionSearchText, normalizeAlbumEdition, sharedAlbumEdition, visibleAlbumEdition } from '@/lib/albumEdition';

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
