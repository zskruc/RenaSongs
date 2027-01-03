import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carouselDestination, DEFAULT_PLAYER_CAROUSEL, normalizePlayerCarousel, placeCarouselPage } from '../src/lib/playerCarousel';

test('panel sets keep the player, remove duplicates and cannot expose a blank card', () => {
  assert.equal(normalizePlayerCarousel({ enabled: true, pages: ['lyrics'] }), DEFAULT_PLAYER_CAROUSEL);
  assert.equal(normalizePlayerCarousel({ enabled: true, pages: ['player'] }).enabled, false);
  assert.deepEqual(normalizePlayerCarousel({ pages: ['sound', 'player', '__proto__', 'injected', 'sound', 'lyrics', 'player'],
    strip: false, enabled: true, hidden: ['lyrics', 'speed', 'speed', 'unknown'] }), {
    enabled: true, strip: false, pages: ['sound', 'player', 'lyrics'], hidden: ['speed'],
  });
});

test('faces move across the center and rejoin at either edge without mutating the scheme', () => {
  const order = DEFAULT_PLAYER_CAROUSEL.pages;
  const right = placeCarouselPage(order, 'sound', 1);
  assert.deepEqual(right, ['explore', 'player', 'sound', 'upNext', 'stage']);
  assert.deepEqual(placeCarouselPage(right, 'sound', -1), order);
  const removed = placeCarouselPage(right, 'sound', 0);
  assert.equal(removed.includes('sound'), false);
  assert.equal(placeCarouselPage(removed, 'sound', -1)[0], 'sound');
  assert.equal(placeCarouselPage(removed, 'comments', 1).at(-1), 'comments');
  assert.equal(order[1], 'sound');
});

test('short swipes return, deliberate drags move one face, and fast swipes stop at either edge', () => {
  assert.equal(carouselDestination(2, 5, 21, 20, 300), 2);
  assert.equal(carouselDestination(2, 5, -81, 0, 300), 3);
  assert.equal(carouselDestination(2, 5, 30, 1410, 300), 1);
  assert.equal(carouselDestination(0, 5, 200, 3000, 300), 0);
  assert.equal(carouselDestination(4, 5, -200, -3000, 300), 4);
});
