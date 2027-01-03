import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const file = readFileSync(new URL('../src/app/queue.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('queue.tsx', file, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const row = ast.statements.flatMap((statement) =>
  ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : [],
).find(({ name }) => name.getText(ast) === 'QueueRow');
assert.ok(row?.initializer);
const code = ts.transpileModule(`(${row.initializer.getText(ast)})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

const first = { id: 'same', title: 'Repeated song' };
const last = { id: 'last', title: 'Last song' };

function harness(keepOrder = false) {
  const removed: number[] = [];
  const notices: (() => void)[] = [];
  const queued: { action: string; song: typeof first }[] = [];
  let undoCount = 0, scope = 'A', dragging = false, showPlayedInQueue = true;
  let requeue: ((action: 'next' | 'end') => void) | undefined;
  const queue = [first, first, last];
  const player = {
    queue,
    savedQueueId: 'playback-1',
    index: 0,
    removeAt: async (at: number) => {
      removed.push(at);
      return () => { undoCount++; };
    },
    playNext: (song: typeof first) => queued.push({ action: 'next', song }),
    addToQueue: (song: typeof first) => queued.push({ action: 'end', song }),
  };
  const render = runInNewContext(code, {
    exports: {},
    require: () => ({
      jsx: (type: string, props: unknown) => ({ type, props }),
      jsxs: (type: string, props: unknown) => ({ type, props }),
    }),
    memo: (component: unknown) => component,
    useMemo: (calculate: () => unknown) => calculate(),
    usePlayerStore: { getState: () => player },
    useSettings: Object.assign(
      (select: (settings: { showListArtwork: boolean }) => unknown) => select({ showListArtwork: false }),
      { getState: () => ({ showPlayedInQueue, queueKeepsOrder: keepOrder }) },
    ),
    useToast: (select: (s: { show: (message: string, action?: { run: () => void }) => void }) => unknown) =>
      select({ show: (_message, action) => { if (action) notices.push(action.run); } }),
    useT: () => (message: string) => message,
    useReorderableDrag: () => () => {},
    useIsActive: () => dragging,
    useTheme: () => {},
    savedQueueScope: () => scope,
    styles: { previous: 'dim' }, colors: {}, spacing: { lg: 16 },
    Animated: { View: 'animated' }, View: 'view', Pressable: 'button', Text: 'text',
    PlayingBars: 'playing', ArtistLine: 'artist', Icon: 'icon', TrackSwipeable: 'swipeable',
  });
  return {
    queue, player, removed, notices, queued,
    moveProfile: () => { scope = 'B'; },
    startReordering: () => { dragging = true; },
    hidePrevious: () => { showPlayedInQueue = false; },
    chooseRequeue: (action: 'next' | 'end') => requeue?.(action),
    undoCount: () => undoCount,
    render: (at: number) => render({
      item: queue[at], absIndex: at, queue, keepOrder, queueId: player.savedQueueId, scope: 'A',
      state: at === player.index ? 'current' : at < player.index ? 'previous' : 'upcoming',
      openRequeue: (run: typeof requeue) => { requeue = run; },
    }),
  };
}

test('left swipe removes the selected occurrence of a duplicate and offers undo', async () => {
  const h = harness();
  const element = h.render(1);
  assert.equal(element.type, 'swipeable');
  assert.equal(element.props.allowRight, false);
  assert.equal(element.props.allowLeft, true);
  element.props.onSwipe(-1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(h.removed, [1]);
  assert.equal(h.notices.length, 1);
  h.notices[0]();
  assert.equal(h.undoCount(), 1);
});

test('late swipes cannot remove a newly playing item, a rebound duplicate or another profile’s row', () => {
  for (const change of [
    (h: ReturnType<typeof harness>) => { h.player.index = 1; },
    (h: ReturnType<typeof harness>) => { h.player.queue = [last, first, first]; },
    (h: ReturnType<typeof harness>) => { h.player.savedQueueId = 'playback-2'; },
    (h: ReturnType<typeof harness>) => h.moveProfile(),
  ]) {
    const h = harness();
    const swipe = h.render(1).props.onSwipe;
    change(h);
    swipe(-1);
    assert.deepEqual(h.removed, []);
  }
});

test('the current track retains an accessible explicit remove button, and an active reorder suppresses swipes', () => {
  const h = harness();
  const current = h.render(0);
  assert.equal(current.type, 'animated');
  const button = current.props.children[1].props.children[1];
  assert.equal(button.props.accessibilityLabel, 'Remove from queue');
  button.props.onPress();
  assert.deepEqual(h.removed, [0]);

  h.startReordering();
  const dragged = h.render(1);
  assert.equal(dragged.props.allowLeft, false);
  dragged.props.onSwipe(-1);
  assert.deepEqual(h.removed, [0]);
});

test('a previous row exposes both right-swipe actions without moving the cursor or removing the row', () => {
  for (const action of ['next', 'end'] as const) {
    const h = harness();
    h.player.index = 2;
    const previous = h.render(1);
    assert.equal(previous.props.allowRight, true);
    assert.equal(previous.props.allowLeft, true);
    const main = previous.props.children.props.children[0];
    assert.deepEqual(Array.from(main.props.accessibilityActions, ({ label }: { label: string }) => label), ['Play next', 'Add to queue']);
    previous.props.onSwipe(1);
    assert.deepEqual(h.queued, []);
    h.chooseRequeue(action);
    assert.deepEqual(h.queued, [{ action, song: first }]);
    assert.deepEqual(h.removed, []);
    assert.equal(h.player.index, 2);
  }
});

test('a requeue action is rejected if its occurrence stops being previous or loses its owner', () => {
  for (const change of [
    (h: ReturnType<typeof harness>) => { h.player.index = 1; },
    (h: ReturnType<typeof harness>) => { h.player.index = 0; },
    (h: ReturnType<typeof harness>) => { h.player.queue = [last, first, first]; },
    (h: ReturnType<typeof harness>) => { h.player.savedQueueId = 'playback-2'; },
    (h: ReturnType<typeof harness>) => h.moveProfile(),
    (h: ReturnType<typeof harness>) => h.hidePrevious(),
  ]) {
    const h = harness();
    h.player.index = 2;
    h.render(1).props.onSwipe(1);
    change(h);
    h.chooseRequeue('next');
    assert.deepEqual(h.queued, []);
  }
});

test('kept queue highlights only the current row and preserves previous-track actions even if previous sections are hidden', () => {
  const h = harness(true);
  h.hidePrevious(); h.player.index = 1;
  const previous = h.render(0);
  assert.equal(previous.props.children.props.style.includes('dim'), false);
  assert.equal(previous.props.children.props.children[0].props.accessibilityState.selected, false);
  assert.equal(h.render(1).props.children[0].props.accessibilityState.selected, true);
  previous.props.onSwipe(1); h.chooseRequeue('next');
  assert.deepEqual(h.queued, [{ action: 'next', song: first }]);
  const ordinary = harness();
  ordinary.player.index = 1;
  assert.equal(ordinary.render(0).props.children.props.style.includes('dim'), true);
});
