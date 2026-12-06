import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { listPerf, reorderAutoscroll, reorderListPerf } from '../src/lib/listPerf';

test('Android Fabric edge drag uses smaller steps at the same configured rate', () => {
  const dependency = readFileSync(
    new URL('../node_modules/react-native-reorderable-list/src/components/constants.ts', import.meta.url),
    'utf8',
  );
  const baseline = /ANDROID_FABRIC_AUTOSCROLL_CONFIG = \{\s*delay: (\d+),\s*increment: (\d+)/.exec(dependency);
  assert.ok(baseline, 'review the calibration if the dependency changes its Fabric engine');
  const [, delay, increment] = baseline.map(Number);
  const tuned = reorderAutoscroll('android', true);
  assert.ok(tuned);
  assert.equal(tuned.autoscrollDelay, 16);
  assert.ok(tuned.autoscrollSpeedScale > 0 && tuned.autoscrollSpeedScale < 0.5);
  const step = increment * tuned.autoscrollSpeedScale;
  assert.ok(step > 0 && step < increment / 2);
  assert.ok(Math.abs(step / tuned.autoscrollDelay - increment / delay) < 0.000001);
});

test('other engines keep default edge drag and reorder rows keep existing virtualization limits', () => {
  assert.equal(reorderAutoscroll('android', false), undefined);
  assert.equal(reorderAutoscroll('ios', true), undefined);
  assert.equal(reorderAutoscroll('web', true), undefined);
  assert.deepEqual(reorderListPerf, {
    initialNumToRender: listPerf.initialNumToRender,
    maxToRenderPerBatch: listPerf.maxToRenderPerBatch,
    windowSize: listPerf.windowSize,
  });
});
