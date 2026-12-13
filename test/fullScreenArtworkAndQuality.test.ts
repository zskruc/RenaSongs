import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audioQualityDetails, qualityLabel } from '../src/lib/audioQuality';
import { playerArtworkCrop } from '../src/lib/fullScreenArtworkCrop';

test('audio badge tier follows known formats and does not inherit transcodes from the original', () => {
  const flac = { id: 'flac', title: 'Hi-res', suffix: 'flac', bitRate: 2500, bitDepth: 24, samplingRate: 96000 };
  const opus = { ...flac, suffix: 'opus' };
  assert.equal(audioQualityDetails(flac, 0, undefined, undefined).tier, 'hiRes');
  assert.equal(audioQualityDetails({ ...flac, samplingRate: 44100 }, 0, undefined, undefined).tier, 'lossless');
  assert.equal(audioQualityDetails(opus, 0, undefined, undefined).tier, 'standard');
  assert.equal(audioQualityDetails(flac, 128, undefined, undefined, 'opus').tier, 'standard');
  assert.equal(audioQualityDetails(flac, 0, 'file:///cache.opus', 128).tier, 'standard');
  assert.equal(qualityLabel(flac, 0, 'file:///cache.opus', 128), 'FLAC → OPUS 128 kbps');
  assert.equal(qualityLabel(opus, 0, 'file:///cache.opus', 128), 'OPUS → 128 kbps');
});

test('full-screen crop follows the face along the cropped axis and centers if it cannot analyse the picture', () => {
  assert.deepEqual(playerArtworkCrop({ x: .75, y: .3, aspect: 1 }, .5), { left: '100%', top: '50%' });
  assert.deepEqual(playerArtworkCrop({ x: .3, y: .37, aspect: .5 }, 1), { left: '50%', top: '37%' });
  assert.deepEqual(playerArtworkCrop({ x: .1, y: .9, aspect: .5 }, 1), { left: '50%', top: '100%' });
  assert.deepEqual(playerArtworkCrop(null, .5), { left: '50%', top: '50%' });
});
