import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useQueueOpeningPosition, wholeQueueRow } from '../src/hooks/useQueueOpeningPosition';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mountQueue(context: TestContext, target: number, rowCount: number,
  cells = Array.from({ length: rowCount }, (_, i) => ({ offset: i * 64 })), centered = false) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let current!: ReturnType<typeof useQueueOpeningPosition<number>>;
  let root!: ReactTestRenderer;
  const offsets: number[] = [];
  const content = {};
  const list = { scrollToOffset({ offset }: { offset: number }) { offsets.push(offset); } };
  function Queue({ focused, target, count }: { focused: boolean; target: number; count: number }) {
    current = useQueueOpeningPosition<number>(focused, target, count, cells, centered);
    return null;
  }
  act(() => { root = create(createElement(Queue, { focused: true, target, count: rowCount })); });
  const bindList = () => {
    current.ref.current = list as unknown as typeof current.ref.current;
    current.innerViewRef.current = content as typeof current.innerViewRef.current;
  };
  bindList();
  context.after(() => act(() => root.unmount()));
  return {
    get props() { return current; },
    offsets,
    size: (height = rowCount * 64 + 8) => current.onContentSizeChange(400, height),
    viewport: (height = 345) => current.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } } as Parameters<typeof current.onLayout>[0]),
    row(index: number, offset: number, defer?: (report: () => void) => void) {
      current.registerRow(index, { measureLayout(relative: unknown, success: (x: number, y: number) => void) {
        assert.equal(relative, content);
        if (defer) defer(() => success(0, offset)); else success(0, offset);
      } } as Parameters<typeof current.registerRow>[1]);
    },
    tick: (ms: number) => act(() => context.mock.timers.tick(ms)),
    render(focused: boolean, target: number, count = rowCount, center = centered) {
      centered = center;
      act(() => root.update(createElement(Queue, { focused, target, count })));
      bindList();
    },
  };
}

test('queue opens at Now playing and does not snap back after the user scrolls or the cursor advances', (context) => {
  const queue = mountQueue(context, 1, 7);
  assert.equal('initialScrollIndex' in queue.props, false);
  assert.equal(queue.props.positioning, true);
  queue.viewport();
  queue.size();
  queue.tick(32);
  queue.tick(32);
  assert.deepEqual(queue.offsets, [64]);
  assert.equal(queue.props.positioning, false);
  queue.render(true, 2);
  queue.size();
  queue.tick(260);
  assert.deepEqual(queue.offsets, [64]);
});

test('the opening scrolls to a distant row once after content is ready', (context) => {
  const queue = mountQueue(context, 7777, 8000);
  assert.equal('initialScrollIndex' in queue.props, false);
  queue.viewport();
  queue.size();
  queue.size();
  for (let attempt = 0; attempt < 4; attempt++) queue.tick(32);
  assert.deepEqual(queue.offsets, [7777 * 64]);
  assert.equal(queue.props.positioning, false);
});

test('a list that never reports content size still becomes visible without a native scroll', (context) => {
  const queue = mountQueue(context, 600, 1500);
  queue.tick(260);
  assert.deepEqual(queue.offsets, []);
  assert.equal(queue.props.positioning, false);
});

test('refocus cancels the previous opening and uses the fresh cursor; clearing and restoring the queue also reopens', (context) => {
  const queue = mountQueue(context, 40, 70);
  const old = queue.props;
  queue.viewport();
  queue.size();
  queue.render(false, 42);
  queue.render(true, 43);
  assert.notEqual(queue.props.listKey, old.listKey);
  old.onContentSizeChange(400, 1000);
  queue.tick(32);
  assert.deepEqual(queue.offsets, []);
  queue.viewport();
  queue.size();
  queue.render(true, 45);
  queue.tick(32);
  assert.deepEqual(queue.offsets, [45 * 64]);
  queue.render(true, 0, 0);
  assert.equal(queue.props.positioning, false);
  queue.render(true, 49);
  assert.equal(queue.props.positioning, true);
  queue.viewport();
  queue.size();
  queue.tick(32);
  assert.deepEqual(queue.offsets, [45 * 64, 49 * 64]);
});

test('tail clamping works with variable row heights, a fully fitting list and a very long virtual list', () => {
  const cells = [0, 62, 140, 215, 305, 365].map((offset) => ({ offset }));
  assert.equal(wholeQueueRow(cells, 4, 173, 464), 3);
  assert.equal(wholeQueueRow(cells, 4, 159, 464), 4);
  assert.equal(wholeQueueRow(cells, 4, 600, 464), 0);
  assert.equal(wholeQueueRow(Array.from({ length: 8_000 }, (_, i) => ({ offset: i * 64 })), 7998, 547, 512008), 7991);
});

test('uses measured whole rows at the queue tail when a wrapping heading changes the estimate', (context) => {
  const cells = [0, 64, 128, 188, 240, 308].map((offset) => ({ offset }));
  const queue = mountQueue(context, 5, 6, cells);
  queue.size(440); queue.tick(32);
  assert.deepEqual(queue.offsets, [], 'content before native viewport does not trigger a clamped scroll');
  queue.viewport(180);
  queue.row(2, 147); queue.row(3, 208); queue.row(4, 272); queue.row(5, 337);
  queue.tick(32);
  assert.deepEqual(queue.offsets, [240], 'the first offset brings the tail into the virtualized window');
  queue.tick(32);
  assert.deepEqual(queue.offsets, [240, 208], 'the row that actually fits becomes the top row');
  assert.equal(queue.props.positioning, true, 'keep the list in opening placement until the correction has applied');
  queue.tick(32);
  assert.equal(queue.props.positioning, false);
  queue.render(true, 4);
  queue.size(490); queue.viewport(170); queue.tick(260);
  assert.deepEqual(queue.offsets, [240, 208], 'later layout and track changes do not pull the visible list back');
});

test('late native measurements from a closed queue cannot move its new opening', (context) => {
  const cells = [0, 100, 200, 300].map((offset) => ({ offset }));
  const queue = mountQueue(context, 3, 4, cells);
  const deferred: (() => void)[] = [];
  queue.viewport(200); queue.size(410); queue.row(2, 195, (report) => deferred.push(report));
  queue.tick(32); queue.tick(32);
  assert.equal(deferred.length, 1);
  queue.render(false, 3); queue.render(true, 3);
  deferred[0]();
  assert.deepEqual(queue.offsets, [200]);
  queue.viewport(200); queue.size(410); queue.tick(32); queue.tick(32);
  assert.deepEqual(queue.offsets, [200, 200]);
  assert.equal(queue.props.positioning, false);
});

test('when there is no Previous section, the first row draws immediately without a positioning request', (context) => {
  const queue = mountQueue(context, 0, 205);
  queue.size();
  queue.tick(260);
  assert.equal(queue.props.positioning, false);
  assert.deepEqual(queue.offsets, []);
});

test('kept queue centers the playing row once and changes modes without following subsequent track changes', (context) => {
  const queue = mountQueue(context, 7777, 8000, undefined, true);
  queue.viewport(320); queue.size(); queue.tick(32); queue.tick(32);
  assert.deepEqual(queue.offsets, [7775 * 64]);
  const original = queue.props.listKey;
  queue.render(true, 7778); queue.tick(260);
  assert.equal(queue.props.listKey, original);
  assert.deepEqual(queue.offsets, [7775 * 64]);
  queue.render(true, 7778, 8000, false);
  assert.notEqual(queue.props.listKey, original);
  queue.viewport(320); queue.size(); queue.tick(32); queue.tick(32);
  assert.deepEqual(queue.offsets, [7775 * 64, 7778 * 64]);
});

test('kept queue clamps centering at the first and last screenfuls', (context) => {
  const queue = mountQueue(context, 1, 20, undefined, true);
  queue.viewport(320); queue.size(); queue.tick(32); queue.tick(32);
  queue.render(false, 19); queue.render(true, 19);
  queue.viewport(320); queue.size(); queue.tick(32); queue.tick(32);
  assert.deepEqual(queue.offsets, [0, 20 * 64 + 8 - 320]);
  assert.equal(queue.props.positioning, false);
});
