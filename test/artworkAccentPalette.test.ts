import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artworkAccentFromSample } from '@/lib/artworkAccentPalette';

type Pixel = readonly [red: number, green: number, blue: number, alpha: number];
type Patch = readonly [color: Pixel, count: number];
const WHITE: Pixel = [255, 255, 255, 255];
const RED: Pixel = [255, 0, 0, 255];
const PALE_GREEN: Pixel = [225, 240, 222, 255];

function cover(patches: readonly Patch[], total = 1600, background = WHITE): string {
  const rgba = Buffer.alloc(total * 4);
  let i = 0;
  for (const [color, count] of patches) {
    for (let n = 0; n < count; n++) {
      rgba.set(color, i);
      i += 4;
    }
  }
  for (; i < rgba.length; i += 4) rgba.set(background, i);
  return rgba.toString('base64');
}

test('white albums keep full-brightness red and yellow artwork instead of averaging to white', () => {
  assert.equal(artworkAccentFromSample(cover([[RED, 70]])), '#ff0000');
  assert.equal(artworkAccentFromSample(cover([[[255, 255, 0, 255], 70]])), '#ffff00');
});

test('red pixels join across the hue boundary and the smallest distinct mark still needs four pixels', () => {
  assert.equal(artworkAccentFromSample(cover([[[255, 15, 0, 255], 4], [[255, 0, 15, 255], 4]])), '#ff0000');
  assert.equal(artworkAccentFromSample(cover([[RED, 4]])), '#ff0000');
  assert.equal(artworkAccentFromSample(cover([[RED, 3]])), null);
});

test('coherent pastel color wins only when it covers a fifth of the visible image', () => {
  assert.equal(artworkAccentFromSample(cover([[PALE_GREEN, 320]])), '#e1f0de');
  assert.equal(artworkAccentFromSample(cover([[PALE_GREEN, 319]])), null);
  assert.equal(artworkAccentFromSample(cover([[PALE_GREEN, 220], [[220, 225, 240, 255], 220]])), null);
});

test('a vivid area beats a tiny mark and pastel background, and saturation can beat a larger muted hue', () => {
  const teal: Pixel = [80, 110, 110, 255];
  const blue: Pixel = [20, 90, 220, 255];
  const beige: Pixel = [240, 190, 170, 255];
  assert.equal(artworkAccentFromSample(cover([[teal, 12], [RED, 4], [PALE_GREEN, 1200]])), '#506e6e');
  assert.equal(artworkAccentFromSample(cover([[beige, 300], [blue, 40]])), '#145adc');
});

test('monochrome, near-gray variation and isolated dim color noise have no accent', () => {
  assert.equal(artworkAccentFromSample(cover([[[0, 0, 0, 255], 700], [[145, 145, 145, 255], 700]])), null);
  assert.equal(artworkAccentFromSample(cover([[[31, 13, 12, 255], 7], [[100, 101, 98, 255], 600]], 1600, [193, 196, 195, 255])), null);
});

test('ignores alpha below 192 both as a candidate and as an area contribution', () => {
  const transparentRed: Pixel = [255, 0, 0, 191];
  assert.equal(artworkAccentFromSample(cover([], 1600, transparentRed)), null);
  const cyanAtBoundary: Pixel = [12, 204, 210, 192];
  assert.equal(artworkAccentFromSample(cover([[cyanAtBoundary, 8]], 1600, transparentRed)), '#0cccd2');
  assert.equal(artworkAccentFromSample(cover([[PALE_GREEN, 60], [WHITE, 40]], 1600, transparentRed)), '#e1f0de');
});

test('rejects noncanonical, partial and oversized RGBA samples', () => {
  const valid = cover([[RED, 8]], 8);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const tail = valid.length - 2;
  const withNonzeroPadBits = valid.slice(0, tail) + alphabet[alphabet.indexOf(valid[tail]) | 1] + '=';
  assert.equal(artworkAccentFromSample(valid), '#ff0000');
  for (const invalid of [
    '', '!!!!', 'A===', '=AAAAAAA', valid.slice(0, -1), valid.slice(0, -1) + '\n',
    withNonzeroPadBits, Buffer.alloc(5).toString('base64'), cover([[RED, 1601]], 1601),
  ]) assert.equal(artworkAccentFromSample(invalid), null, invalid.slice(0, 32));
});
