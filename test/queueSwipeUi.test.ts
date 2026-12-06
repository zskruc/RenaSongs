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

function harness() {
  const removed: number[] = [];
  const notices: (() => void)[] = [];
  let undoCount = 0, scope = 'A', dragging = false;
  const queue = [first, first, last];
  const player = {
    queue,
    index: 0,
    removeAt: async (at: number) => {
      removed.push(at);
      return () => { undoCount++; };
    },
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
    useSettings: (select: (settings: { showListArtwork: boolean }) => unknown) => select({ showListArtwork: false }),
    useToast: (select: (s: { show: (message: string, action: { run: () => void }) => void }) => unknown) =>
      select({ show: (_message, action) => notices.push(action.run) }),
    useT: () => (message: string) => message,
    useReorderableDrag: () => () => {},
    useIsActive: () => dragging,
    useTheme: () => {},
    savedQueueScope: () => scope,
    styles: {}, colors: {}, spacing: { lg: 16 },
    Animated: { View: 'animated' }, View: 'view', Pressable: 'button', Text: 'text',
    PlayingBars: 'playing', ArtistLine: 'artist', Icon: 'icon', TrackSwipeable: 'swipeable',
  });
  return {
    queue, player, removed, notices,
    moveProfile: () => { scope = 'B'; },
    startReordering: () => { dragging = true; },
    undoCount: () => undoCount,
    render: (at: number, current = false) =>
      render({ item: queue[at], absIndex: at, queue, scope: 'A', state: current ? 'current' : 'upcoming' }),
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
  const current = h.render(0, true);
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
