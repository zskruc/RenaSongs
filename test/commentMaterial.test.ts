import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentMaterial, commentPalette } from '../src/lib/commentPresentation';
import { paletteContrast } from '../src/lib/playerPalette';
import { buildPrimuseAlbumPalette } from '../src/lib/primuseAlbumPalette';

function channels(hex: string) {
  return hex.slice(1).match(/../g)!.map(byte => Number.parseInt(byte, 16));
}

function over(base: number[], color: string, alpha = channels(color)[3] / 255) {
  return base.map((v, i) => Math.round(v * (1 - alpha) + channels(color)[i] * alpha));
}

test('comment tint, blurred artwork and veil together still reveal the underlay', () => {
  for (const dark of [true, false]) for (const softened of [true, false]) {
    const layers = commentMaterial(dark, softened, '#303948', '#121920');
    for (const tint of layers.tint) for (const veil of layers.veil) {
      const through = (1 - channels(tint)[3] / 255) * (1 - layers.textureOpacity) * (1 - channels(veil)[3] / 255);
      assert.ok(softened ? through >= .14 && through < .25 : through > 0 && through < .09);
    }
  }
});

test('comment body stays legible across neutral, bright and saturated covers with the Android sheet dimmer', () => {
  for (const dark of [true, false]) for (const softened of [true, false]) {
    const ink = commentPalette(dark, '#2096EC').primary;
    const text = ink === '#fff' ? '#ffffff' : ink;
    for (const color of ['#ffffff', '#000000', '#f6d651', '#ff4040', '#36e7a8', '#3948e8', undefined]) {
      const palette = buildPrimuseAlbumPalette(color, dark);
      const layers = commentMaterial(dark, softened, palette.backgroundTop, palette.background);
      for (const tint of layers.tint) for (const veil of layers.veil) {
        // The native sheet dims its page by 30%. Test both extremes, with
        // and without a decoded cover, including its brightest local patch.
        const page = dark ? [179, 179, 179] : [0, 0, 0];
        for (const alpha of [0, layers.textureOpacity]) {
          const bg = over(over(over(page, tint), dark ? '#ffffff' : '#000000', alpha), veil);
          const rgb = '#' + bg.map(v => v.toString(16).padStart(2, '0')).join('');
          assert.ok(paletteContrast(text, rgb) >= 4.5, text + ' against ' + rgb);
        }
      }
    }
  }
});
