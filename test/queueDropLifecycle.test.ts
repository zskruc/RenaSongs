import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Song } from '../src/api/subsonic';
import { moveIn, sameQueueOrder } from '../src/lib/queue';
import { queueDrop, queueItems } from '../src/lib/queueItems';

// Run QueueScreen's actual worklets, close cleanup and reorder callback.
// The harness controls when the UI runtime delivers its events to JS.
const source = ts.createSourceFile('queue.tsx', readFileSync(
  new URL('../src/app/queue.tsx', import.meta.url), 'utf8',
), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const screen = source.statements.find((node): node is ts.FunctionDeclaration =>
  ts.isFunctionDeclaration(node) && node.name?.text === 'QueueScreen');
assert.ok(screen?.body);
const variables = new Set(['start', 'scope', 'drag', 'commitDrop', 'captureDrag', 'releaseDrag']);
const statements = screen.body.statements.filter((node) =>
  ts.isVariableStatement(node) && node.declarationList.declarations.some(({ name }) => variables.has(name.getText(source)))
  || ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
  && node.expression.expression.getText(source) === 'useLayoutEffect');
assert.equal(statements.length, variables.size + 1);
const callbacks = new Map<string, string>();
const eventNames = new Set(['onDragStart', 'onDragEnd', 'onReorder']);
function visit(node: ts.Node) {
  if (ts.isJsxAttribute(node) && eventNames.has(node.name.getText(source))
    && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
    callbacks.set(node.name.getText(source), node.initializer.expression.getText(source));
  }
  node.forEachChild(visit);
}
visit(screen.body);
assert.equal(callbacks.size, eventNames.size);
const layout = [...source.statements, ...screen.body.statements].filter((node) =>
  ts.isVariableStatement(node) && node.declarationList.declarations.some(({ name }) =>
    ['noSectionHeader', 'keepOrder', 'showPrevious', 'heading'].includes(name.getText(source))));
const code = ts.transpileModule(`(function bind({ focused, queue, queueId, index, listKey }) {
  const headerFor = (n) => n === index || n === index + 1 ? String(n) : null;
  ${layout.map((node) => node.getText(source)).join('\n')}
  const items = queueItems(queue, showPrevious ? 0 : index, [], heading);
  ${statements.map((node) => node.getText(source)).join('\n')}
  return { ${[...callbacks].map(([name, callback]) => `${name}: ${callback}`).join(',\n')} };
});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

type Drop = { from: number; to: number };
type Callbacks = {
  onDragStart(event: { index: number }): void;
  onDragEnd(event: Drop & { cancelled: boolean }): void;
  onReorder(event: Drop): void;
};
const moving = { from: 38, to: 4 };
const playing = 7;

function harness(initialFrom = moving.from, queueKeepsOrder = false) {
  const scheduled: (() => void)[] = [];
  const cleanups: (() => void)[] = [];
  const moves: [number, number][] = [];
  const queue: Song[] = Array.from({ length: 120 }, (_, position) => ({
    id: `track-${position}`, title: `Track ${position}`,
  }));
  const active = { queue, savedQueueId: 'queue-a', index: playing, queuedCount: 0 };
  let scope = 'profile-a', listKey = 0;
  const redraws: unknown[] = [];
  const settings = { showPlayedInQueue: false, queueKeepsOrder };
  const bind = runInNewContext(code, {
    sameQueueOrder,
    queueItems, queueDrop,
    redraw: (fn: unknown) => redraws.push(fn),
    savedQueueScope: () => scope,
    usePlayerStore: { getState: () => active },
    useSettings: Object.assign((select: (state: typeof settings) => boolean) => select(settings),
      { getState: () => settings }),
    useCallback: (callback: unknown) => callback,
    useMemo: (create: () => unknown) => create(),
    useLayoutEffect: (setup: () => () => void) => { cleanups.push(setup()); },
    requeueTarget: { current: null },
    scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) => {
      scheduled.push(() => callback(...args));
    },
    moveTrack: (from: number, to: number) => {
      moves.push([from, to]);
      Object.assign(active, moveIn(active, from, to));
    },
  }) as (snapshot: {
    focused: boolean; queue: Song[]; queueId: string; index: number; listKey: number;
  }) => Callbacks;

  function open() {
    const events = bind({ focused: true, queue: active.queue, queueId: active.savedQueueId,
      index: active.index, listKey: listKey++ });
    const close = cleanups.pop();
    assert.ok(close);
    return { ...events, close };
  }

  function flushWorklets() {
    for (const handle of scheduled.splice(0)) handle();
  }

  const list = open();
  list.onDragStart({ index: initialFrom });
  flushWorklets();
  return { open, list, moves, active, flushWorklets, redraws, switchProfile: () => { scope = 'profile-b'; } };
}

function assertMoved(h: ReturnType<typeof harness>) {
  assert.deepEqual(h.moves, [[playing + moving.from - 2, playing + moving.to - 2]]);
  assert.equal(h.active.queue[playing + moving.to - 2].id, `track-${playing + moving.from - 2}`);
  assert.equal(h.active.queue[h.active.index].id, `track-${playing}`);
  assert.equal(new Set(h.active.queue.map(({ id }) => id)).size, 120);
}

test('closing before the reorder animation completes preserves the upward drop', () => {
  const h = harness();
  h.list.onDragEnd({ ...moving, cancelled: false });
  h.flushWorklets();
  assert.deepEqual(h.moves, []);
  h.list.close();
  h.open();
  h.list.onReorder(moving);
  assertMoved(h);
});

test('a drop delivered after closing and reopening still commits exactly once', () => {
  const h = harness();
  h.list.onDragEnd({ ...moving, cancelled: false });
  h.list.close();
  h.open();
  assert.deepEqual(h.moves, []);
  h.flushWorklets();
  h.list.onDragEnd({ ...moving, cancelled: false });
  h.flushWorklets();
  assertMoved(h);
});

test('while the queue is open, wait for the matching animation and only reorder once', () => {
  const h = harness();
  h.list.onDragEnd({ ...moving, cancelled: false });
  h.flushWorklets();
  h.list.onReorder({ ...moving, to: 6 });
  assert.deepEqual(h.moves, []);
  h.list.onReorder(moving);
  h.list.close();
  h.list.onReorder(moving);
  assertMoved(h);
});

test('closing during a hold, after a cancel, or after an unchanged or invalid drop does not reorder', () => {
  for (const event of [undefined, { ...moving, cancelled: true },
    { ...moving, to: moving.from, cancelled: false }, { ...moving, to: 120, cancelled: false }]) {
    const h = harness();
    if (event) h.list.onDragEnd(event);
    h.list.close();
    h.flushWorklets();
    h.list.onReorder(moving);
    assert.deepEqual(h.moves, [], JSON.stringify(event));
  }
});

test('a released drag cannot follow a different profile, queue, order or visible slice', () => {
  for (const change of [
    (h: ReturnType<typeof harness>) => h.switchProfile(),
    (h: ReturnType<typeof harness>) => { h.active.savedQueueId = 'queue-b'; },
    (h: ReturnType<typeof harness>) => { h.active.queue = h.active.queue.slice().reverse(); },
    (h: ReturnType<typeof harness>) => { h.active.index++; },
  ]) {
    const h = harness();
    h.list.onDragEnd({ ...moving, cancelled: false });
    h.flushWorklets();
    change(h);
    h.list.close();
    assert.deepEqual(h.moves, []);
  }
});

test('an updated title does not invalidate the original drop positions', () => {
  const h = harness();
  h.list.onDragEnd({ ...moving, cancelled: false });
  h.active.queue = h.active.queue.map((song) => ({ ...song, title: `${song.title} (restored)` }));
  h.list.close();
  h.flushWorklets();
  assertMoved(h);
  assert.match(h.active.queue[playing + moving.to - 2].title, /\(restored\)$/);
});

test('drops before Now playing move the song next without dragging a heading or the fixed song', () => {
  const h = harness();
  const dropped = { ...moving, to: 0 };
  h.list.onDragEnd({ ...dropped, cancelled: false }); h.flushWorklets();
  h.list.onReorder(dropped);
  assert.deepEqual(h.moves, [[playing + moving.from - 2, playing + 1]]);
  assert.equal(h.active.queue[h.active.index].id, `track-${playing}`);

  for (const from of [0, 1, 2]) {
    const fixed = harness(from);
    const event = { from, to: 7 };
    fixed.list.onDragEnd({ ...event, cancelled: false }); fixed.flushWorklets();
    fixed.list.onReorder(event);
    assert.deepEqual(fixed.moves, []);
  }

  const alreadyNext = harness(3);
  const blocked = { from: 3, to: 0 };
  alreadyNext.list.onDragEnd({ ...blocked, cancelled: false }); alreadyNext.flushWorklets();
  alreadyNext.list.onReorder(blocked);
  assert.deepEqual(alreadyNext.moves, []);
  assert.equal(alreadyNext.redraws.length, 1);
});

test('kept queue has no header offsets and retains the same drag and close guarantees across the current row', () => {
  for (const [from, to] of [[0, 99], [playing, 114], [119, 3]]) {
    const h = harness(from, true);
    h.list.onDragEnd({ from, to, cancelled: false });
    h.list.close(); h.flushWorklets(); h.list.onReorder({ from, to });
    assert.deepEqual(h.moves, [[from, to]]);
    assert.equal(h.active.queue[to].id, 'track-' + from);
    assert.equal(h.active.queue[h.active.index].id, 'track-' + playing);
  }
});
