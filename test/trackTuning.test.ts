import assert from 'node:assert/strict';
import { it } from 'node:test';
import { pitchRatio, trackTuningFor } from '@/lib/trackTuning';

it('keeps temporary tuning owned by the current song and playback scope', () => {
  const tuning = { songId: 'original', scope: 'device-library', rate: 0.75, semitones: 2 };
  assert.equal(trackTuningFor(tuning, 'original', 'device-library'), tuning);
  assert.equal(trackTuningFor(tuning, 'next', 'device-library'), null);
  assert.equal(trackTuningFor(tuning, 'original', 'nas-library'), null);
  assert.equal(trackTuningFor(tuning, undefined, 'device-library'), null);
});

it('converts pitch independently of the playback rate', () => {
  assert.equal(pitchRatio(-12), 0.5);
  assert.equal(pitchRatio(0), 1);
  assert.equal(pitchRatio(12), 2);
});
