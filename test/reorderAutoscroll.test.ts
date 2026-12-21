import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { listPerf, reorderAutoscroll, reorderListPerf } from '../src/lib/listPerf';

test('Android Fabric edge drag uses short direct steps every 16 ms', () => {
  const dependency = readFileSync(
    new URL('../node_modules/react-native-reorderable-list/src/components/constants.ts', import.meta.url),
    'utf8',
  );
  const baseline = /ANDROID_FABRIC_AUTOSCROLL_CONFIG = \{\s*delay: (\d+),\s*increment: (\d+)/.exec(dependency);
  assert.ok(baseline, 'review the calibration if the dependency changes its Fabric engine');
  const [, , increment] = baseline.map(Number);
  const tuned = reorderAutoscroll('android', true);
  assert.ok(tuned);
  assert.equal(tuned.autoscrollDelay, 16);
  assert.equal(tuned.animatedAutoscroll, false);
  const step = increment * tuned.autoscrollSpeedScale;
  assert.ok(step >= 8 && step <= 12, 'the step stays short enough for a precise release');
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

test('an edge drop survives a missing destination layout or an interrupted release animation', () => {
  const source = ts.createSourceFile('ReorderableListCore.tsx', readFileSync(
    new URL('../node_modules/react-native-reorderable-list/src/components/ReorderableListCore.tsx', import.meta.url),
    'utf8',
  ), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let commit: ts.Expression | undefined, release: ts.Expression | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'reorder') commit = node.initializer;
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useAnimatedReaction'
      && node.arguments[0]?.getText(source) === '() => gestureState.value') release = node.arguments[1];
    node.forEachChild(visit);
  }
  visit(source);
  assert.ok(commit && release);
  const js = ts.transpileModule(`const reorder = ${commit.getText(source)}; (${release.getText(source)})()`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;

  for (const measured of [true, false]) {
    const state = { value: 1 }, currentIndex = { value: 4 }, draggedIndex = { value: 18 };
    const results: number[][] = [], timers: (() => void)[] = [];
    const releases: { from: number; to: number; cancelled: boolean }[] = [];
    let reset = 0;
    runInNewContext(js, {
      state, currentIndex, draggedIndex, gestureState: { value: 5 },
      State: { ACTIVE: 4, BEGAN: 2, END: 5 },
      ReorderableListState: { DRAGGED: 0, AUTOSCROLL: 1, RELEASED: 2 },
      runOnJS: (callback: unknown) => callback, runOnUI: (callback: unknown) => callback,
      setScrollEnabled() {}, shouldUpdateActiveItem: false,
      onDragEnd: (event: typeof releases[number]) => releases.push({ ...event }),
      dragEndHandlers: { value: {} },
      itemOffset: { value: { 18: 1800, ...(measured ? { 4: 400 } : {}) } },
      itemSize: { value: { 18: 100, ...(measured ? { 4: 100 } : {}) } },
      runDefaultDragAnimations() {}, dragXY: { value: -900 }, animationDurationProp: { value: 200 },
      // A virtualized cell can lose its animation before the completion worklet.
      withTiming: (next: number) => next, Easing: { out: () => {} },
      data: Array(120).fill(undefined), markCells() {},
      onReorder: ({ from, to }: { from: number; to: number }) => results.push([from, to]),
      setTimeout: (callback: () => void) => timers.push(callback), clearTimeout() {},
      resetSharedValues: () => reset++, mounted: { current: true }, dropTimer: {},
    });
    assert.deepEqual(releases, [{ from: 18, to: 4, cancelled: false }]);
    currentIndex.value = 9;
    draggedIndex.value = -1;
    timers.forEach((callback) => callback());
    assert.deepEqual(results, [[18, 4]]);
    assert.equal(reset, 1);
  }
});
