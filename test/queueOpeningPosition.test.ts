import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useQueueOpeningPosition } from '../src/hooks/useQueueOpeningPosition';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountQueue(context: TestContext, target: number, rowCount: number) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let current!: ReturnType<typeof useQueueOpeningPosition<number>>;
  let root!: ReactTestRenderer;
  const indices: number[] = [], offsets: number[] = [];
  let rejectIndex: () => boolean = () => false;
  const list = {
    scrollToIndex({ index }: { index: number }) {
      indices.push(index);
      if (rejectIndex()) current.onScrollToIndexFailed({ index, averageItemLength: 64 });
    },
    scrollToOffset({ offset }: { offset: number }) { offsets.push(offset); },
  };
  function Queue({ focused, target, count }: { focused: boolean; target: number; count: number }) {
    current = useQueueOpeningPosition<number>(focused, target, count);
    return null;
  }
  act(() => { root = create(createElement(Queue, { focused: true, target, count: rowCount })); });
  const bindList = () => { current.ref.current = list as typeof current.ref.current; };
  bindList();
  context.after(() => act(() => root.unmount()));
  return {
    get props() { return current; },
    indices,
    offsets,
    failWhen: (reject: () => boolean) => { rejectIndex = reject; },
    size: () => current.onContentSizeChange(400, 640),
    tick: (ms: number) => act(() => context.mock.timers.tick(ms)),
    render(focused: boolean, target: number, count = rowCount) {
      act(() => root.update(createElement(Queue, { focused, target, count })));
      bindList();
    },
  };
}

test('queue opens at Now playing and does not snap back after the user scrolls or the cursor advances', (context) => {
  const queue = mountQueue(context, 1, 7);
  assert.equal(queue.props.initialScrollIndex, 1);
  assert.equal(queue.props.positioning, true);
  queue.size();
  queue.tick(32);
  queue.tick(32);
  assert.deepEqual(queue.indices, [1]);
  assert.equal(queue.props.positioning, false);
  queue.render(true, 2);
  queue.size();
  queue.tick(260);
  assert.deepEqual(queue.indices, [1]);
});

test('a far, unmeasured current row can use estimated offsets before final native placement', (context) => {
  const queue = mountQueue(context, 7777, 8000);
  queue.failWhen(() => queue.indices.length < 3);
  queue.size();
  for (let attempt = 0; attempt < 4; attempt++) queue.tick(32);
  assert.deepEqual(queue.indices, [7777, 7777, 7777]);
  assert.deepEqual(queue.offsets, [7777 * 64, 7777 * 64]);
  assert.equal(queue.props.positioning, false);
});

test('an opening that never measures its target has a finite retry budget and reveals the list', (context) => {
  const queue = mountQueue(context, 600, 1500);
  queue.failWhen(() => true);
  queue.size();
  for (let attempt = 0; attempt < 10; attempt++) queue.tick(32);
  assert.equal(queue.indices.length, 5);
  assert.equal(queue.props.positioning, false);
});

test('refocus cancels the previous opening and uses the fresh cursor; clearing and restoring the queue also reopens', (context) => {
  const queue = mountQueue(context, 40, 70);
  const old = queue.props;
  queue.size();
  queue.render(false, 42);
  queue.render(true, 43);
  assert.notEqual(queue.props.listKey, old.listKey);
  assert.equal(queue.props.initialScrollIndex, 43);
  old.onContentSizeChange(400, 1000);
  old.onScrollToIndexFailed({ index: 40, averageItemLength: 64 });
  queue.tick(32);
  assert.deepEqual(queue.indices, []);
  assert.deepEqual(queue.offsets, []);
  queue.size();
  queue.render(true, 45);
  queue.tick(32);
  assert.deepEqual(queue.indices, [45]);
  queue.render(true, 46);
  queue.tick(32);
  queue.tick(32);
  queue.tick(32);
  assert.deepEqual(queue.indices, [45, 46]);
  queue.render(true, 0, 0);
  assert.equal(queue.props.positioning, false);
  queue.render(true, 49);
  assert.equal(queue.props.initialScrollIndex, 49);
  assert.equal(queue.props.positioning, true);
});

test('when there is no Previous section, the first row draws immediately without a positioning request', (context) => {
  const queue = mountQueue(context, 0, 205);
  queue.size();
  queue.tick(260);
  assert.equal(queue.props.initialScrollIndex, undefined);
  assert.equal(queue.props.positioning, false);
  assert.deepEqual(queue.indices, []);
});
