import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as geometry from '../src/lib/amllPlayerControls';

type Element = { type: any; props: Record<string, any> };
type Animation = { kind: string; target?: number; duration?: number };
const jsx = (type: unknown, props: Record<string, unknown>) => ({ type, props });

function harness() {
  const scopes = new Map<string, { slots: any[]; values: any[]; cursor: number; pending: (() => void)[]; cleanups: Set<() => void> }>();
  let current!: ReturnType<typeof scope>;
  function scope(key: string) {
    if (!scopes.has(key)) scopes.set(key, { slots: [], values: [], cursor: 0, pending: [], cleanups: new Set() });
    return scopes.get(key)!;
  }
  const slot = <T,>(create: () => T): T => current.slots[current.cursor++] ??= create();
  function effect(create: () => void | (() => void), deps?: unknown[]) {
    const owner = current;
    const saved = slot(() => ({ deps: undefined as unknown[] | undefined, cleanup: undefined as (() => void) | undefined }));
    if (saved.deps && deps && saved.deps.length === deps.length && saved.deps.every((v, i) => Object.is(v, deps[i]))) return;
    saved.deps = deps;
    owner.pending.push(() => {
      if (saved.cleanup) { owner.cleanups.delete(saved.cleanup); saved.cleanup(); }
      saved.cleanup = create() || undefined;
      if (saved.cleanup) owner.cleanups.add(saved.cleanup);
    });
  }
  const calls: string[] = [];
  let favoriteIds: Set<string> | undefined;
  const favoriteReads: boolean[] = [];
  const dependencies: Record<string, any> = {
    react: { useRef: (value: unknown) => slot(() => ({ current: value })), useEffect: effect, useLayoutEffect: effect },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'expo-image': { Image: 'SvgImage' },
    'react-native': { Pressable: 'Button', View: 'View', ScrollView: 'ScrollView', ActivityIndicator: 'Spinner',
      StyleSheet: { create: (s: unknown) => s, absoluteFill: {} } },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' },
      useSharedValue: (initial: number) => slot(() => {
        const value = { value: initial, animation: undefined as Animation | undefined,
          get() { return this.value; }, set(next: number | Animation) {
            if (typeof next === 'number') { this.value = next; this.animation = undefined; } else this.animation = next;
          } };
        current.values.push(value); return value;
      }),
      useAnimatedStyle: (read: () => unknown) => ({ read }),
      cancelAnimation: (value: any) => { value.animation = undefined; },
      withTiming: (target: number, config: object) => ({ kind: 'timing', target, ...config }),
      Easing: { bezier: (...points: number[]) => points },
    },
    '@/i18n': { useT: () => (value: string) => value },
    '@/components/FavoriteButton': { FavoriteButton: 'FavoriteButton' },
    '@/hooks/useFavoriteIds': { useFavoriteIds: (enabled: boolean) => { favoriteReads.push(enabled); return favoriteIds; } },
    '@/lib/amllPlayerControls': geometry,
    '@/theme/motion': { motion: { reduceMotion: { decorative: 'system' } } },
  };
  const source = ts.transpileModule(readFileSync(new URL('../src/components/AmllPlayerControls.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(source, { exports, require(name: string) {
    if (name.endsWith('.svg')) return name;
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected controls dependency ${name}`);
    return dependencies[name];
  } });
  function render(component: (props: any) => Element, props: object, key: string) {
    current = scope(key); current.cursor = 0;
    const tree = component(props);
    while (current.pending.length) current.pending.shift()!();
    return tree;
  }
  let props: Record<string, any> = { width: 348, viewportWidth: 384, viewportHeight: 840, horizontal: false,
    playing: false, shuffle: false, repeat: 'off', showLyrics: false, progress: jsx('Progress', {}), volume: jsx('Volume', {}),
    onPrevious: () => calls.push('previous'), onToggle: () => calls.push('toggle'), onNext: () => calls.push('next'),
    onShuffle: () => calls.push('shuffle'), onRepeat: () => calls.push('repeat'), onLongPressPlay: () => calls.push('stop'),
    onLyrics: () => calls.push('lyrics'), onOutput: () => calls.push('output'), onQueue: () => calls.push('queue') };
  function controls(next: object = {}) { props = { ...props, ...next }; return render(exports.AmllPlayerControls, props, 'controls'); }
  function buttons(tree: Element) { return findAll(tree, (node) => typeof node.type === 'function' && !!node.props.label); }
  function button(node: Element) { return render(node.type, node.props, `button:${node.props.label}`); }
  function glyph(node: Element) { return render(node.type, node.props, `glyph:${node.props.name}`); }
  return { controls, buttons, button, glyph, calls,
    favoriteReads, setFavoriteIds(ids: Set<string> | undefined) { favoriteIds = ids; },
    favorite(next: object = {}) { return render(exports.AmllPlayerFavoriteButton, { id: 'song', starred: true, ...next }, 'favorite'); },
    utilities(next: object = {}) { props = { ...props, ...next }; return render(exports.AmllPlayerBottomActions, props, 'utilities'); },
    more(next: object = {}) { return render(exports.AmllPlayerMoreButton, { viewportWidth: 384, viewportHeight: 840,
      onPress: () => calls.push('more'), ...next }, 'more'); },
    values(label: string) { return scope(`button:${label}`).values; },
    renderElement(node: Element, key: string) { return render(node.type, node.props, key); },
    scopeValues(key: string) { return scope(key).values; },
    unmount(label: string) { for (const cleanup of scope(`button:${label}`).cleanups) cleanup(); },
  };
}

function findAll(node: unknown, predicate: (element: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, predicate));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [...(predicate(element) ? [element] : []), ...findAll(element.props.children, predicate)];
}

test('the actual transport mounts only previous/play/next with no hidden mode touch or accessibility targets', () => {
  const h = harness();
  const first = h.buttons(h.controls());
  assert.deepEqual(first.map((node) => node.props.label), ['Previous', 'Play', 'Next']);
  for (const node of first) h.button(node).props.onPress();
  h.button(first[1]).props.onLongPress();
  assert.deepEqual(h.calls, ['previous', 'toggle', 'next', 'stop']);
  for (const horizontal of [false, true]) {
    const active = h.buttons(h.controls({ horizontal, playing: true, shuffle: true, repeat: 'one' }));
    assert.deepEqual(active.map((node) => node.props.label), ['Previous', 'Pause', 'Next']);
    assert.deepEqual(active.map((node) => node.props.children.props.name), ['previous', 'pause', 'next']);
    for (const node of active) assert.equal(h.button(node).props.accessibilityState.selected, undefined);
  }
  const loading = h.buttons(h.controls({ buffering: true }));
  assert.equal(loading[1].props.children.type, 'Spinner');
});

test('lyrics, queue, output and More keep callbacks and use checked artwork rather than text or icon fonts', () => {
  const h = harness();
  const utilities = h.buttons(h.utilities({ showLyrics: true, queueOpen: true, outputLabel: 'Living room' }));
  assert.deepEqual(utilities.map((node) => node.props.children.props.name), ['lyrics-on', 'output', 'queue-on']);
  assert.equal(utilities[1].props.label, 'Living room');
  for (const node of utilities) h.button(node).props.onPress();
  const more = h.more(); h.button(more).props.onPress();
  assert.equal(more.props.size, 44);
  assert.equal(more.props.visualSize, 28);
  assert.deepEqual(JSON.parse(JSON.stringify(h.glyph(more.props.children).props.style.transform)), [{ rotate: '90deg' }]);
  assert.deepEqual(h.calls, ['lyrics', 'output', 'queue', 'more']);
  assert.equal(h.glyph(utilities[0].props.children).props.source.endsWith('/lyrics-on.svg'), true);
  assert.equal(h.values('Show cover')[0].animation, undefined, 'confirmed action never starts a delayed click bounce');
});

test('More keeps cancellation feedback and retires only the press acknowledged by its native card', () => {
  const h = harness();
  const starts: (() => void)[] = [];
  const node = h.more({ onPress: (ack: () => void) => starts.push(ack) });
  const button = h.button(node).props;
  const [scale, highlight] = h.values(node.props.label);

  button.onPressIn(); button.onPressOut(); // Drag off or cancel, without activation.
  assert.equal(starts.length, 0);
  assert.equal(scale.animation.duration, 140);
  assert.equal(highlight.animation.target, 0);

  button.onPressIn(); button.onPress(); button.onPressOut();
  assert.equal(scale.animation.duration, 140, 'no takeover in a fallback or failed open');
  button.onPressIn(); button.onPress();
  starts[0]();
  assert.equal(scale.animation.target, .9, 'a previous menu cannot end the new press');
  assert.equal(highlight.animation.duration, 80);
  starts[1]();
  button.onPressOut(); button.onHoverOut(); // RN short tap's deferred release.
  assert.equal(scale.animation, undefined);
  assert.equal(highlight.animation, undefined);
  assert.equal(scale.value, 1);
  assert.equal(highlight.value, 0);

  button.onPressIn(); button.onPressOut(); button.onPress(); // Longer press released first.
  assert.equal(scale.animation.duration, 140);
  starts[2]();
  assert.equal(scale.animation, undefined);
  assert.equal(highlight.animation, undefined);
  button.onPressIn(); button.onPressOut();
  assert.equal(scale.animation.duration, 140, 'a subsequent cancellation still springs back');
});

test('the player favorite keeps the shared transaction, follows central favorite state and disables hidden entry controls', () => {
  const h = harness();
  const song = { id: 'song', title: 'Song' };
  let tree = h.favorite({ playlistSong: song });
  const shared = () => findAll(tree, (node) => node.type === 'FavoriteButton')[0];
  assert.equal(shared().props.glyph, 'star');
  assert.equal(shared().props.starred, true, 'song.starred remains the pre-query fallback');
  assert.equal(shared().props.selectedColor, '#FFFFFF');
  assert.equal(shared().props.unselectedColor, '#FFFFFF');
  assert.equal(shared().props.hitSlop, 0);
  assert.equal(shared().props.style.width, 44);
  assert.equal(shared().props.resetKey, 'amll:song', 'existing physical touch ownership stays enabled');
  assert.equal(shared().props.playlistSong, song, 'the player explicitly opts into holding its current song');
  h.setFavoriteIds(new Set()); tree = h.favorite();
  assert.equal(shared().props.starred, false, 'an empty loaded set overrides stale song metadata');
  h.setFavoriteIds(new Set(['song'])); tree = h.favorite();
  assert.equal(shared().props.starred, true);
  tree = h.favorite({ active: false });
  assert.equal(tree.props.pointerEvents, 'none');
  assert.equal(tree.props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(h.favoriteReads.at(-1), false);
  assert.equal(shared().props.playlistSong, undefined, 'covered or entering controls cannot retain a long-press playlist action');
});

test('the actual native button gives short press/release feedback, acts immediately and rejects stale callbacks', () => {
  const h = harness();
  const node = h.buttons(h.controls())[1];
  const play = h.button(node);
  play.props.onPressIn();
  const press = h.values('Play')[0].animation! as Animation;
  assert.equal(press.target, .9);
  assert.equal(press.duration, 80);
  play.props.onPressOut();
  const release = h.values('Play')[0].animation! as Animation;
  assert.equal(release.target, 1);
  assert.equal(release.duration, 140);
  play.props.onPress();
  assert.deepEqual(h.calls, ['toggle'], 'action runs before any animation completion');
  assert.equal(h.values('Play')[0].animation, release, 'press does not start a second bounce');
  const disabled = h.buttons(h.controls({ active: false }))[1];
  assert.equal(h.button(disabled).props.accessibilityState.disabled, true);
  assert.equal(h.values('Play')[0].animation, undefined);
  play.props.onPress(); play.props.onLongPress(); play.props.onPressOut();
  assert.equal(h.values('Play')[0].animation, undefined);
  assert.deepEqual(h.calls, ['toggle']);
  h.button(h.buttons(h.controls({ active: true }))[1]); h.unmount('Play');
  play.props.onPress();
  assert.deepEqual(h.calls, ['toggle']);
});

test('skip arrows render the white upstream SVG immediately without a separate entrance animation', () => {
  const h = harness();
  for (const index of [0, 2]) {
    const node = h.buttons(h.controls())[index].props.children;
    const image = h.glyph(node);
    assert.equal(image.type, 'SvgImage');
    assert.equal(image.props.source.endsWith(`/${node.props.name}.svg`), true);
    assert.equal(image.props.tintColor, undefined);
    assert.equal(image.props.transition, 0);
  }
  assert.deepEqual(h.calls, [], 'decorative SVG entrance never starts playback');
});

test('bundled control SVGs retain pinned upstream provenance and contain no external image/font dependencies', () => {
  const base = new URL('../assets/amll-controls/', import.meta.url);
  const provenance = JSON.parse(readFileSync(new URL('PROVENANCE.json', base), 'utf8'));
  assert.equal(provenance.commit, '5fee356362353dbb24ce9bea3a62536478040de7');
  assert.equal(provenance.declaredLicense, 'AGPL-3.0-only');
  for (const file of provenance.files) {
    const source = readFileSync(new URL(file.asset, base), 'utf8');
    assert.equal(createHash('sha256').update(source).digest('hex'), file.adaptedSha256, file.asset);
    assert.match(file.originalSha256, /^[a-f0-9]{64}$/);
    assert.match(source, /viewBox=/);
    assert.match(source, /<path\b/);
    assert.doesNotMatch(source, /<image|<text|href=|<script/i);
  }
});

test('every bundled SVG has explicit native white paint while all non-color bytes retain their original hash', () => {
  const base = new URL('../assets/amll-controls/', import.meta.url);
  const provenance = JSON.parse(readFileSync(new URL('PROVENANCE.json', base), 'utf8'));
  let changedFiles = 0, replacements = 0;
  assert.equal(provenance.files.length, 15);
  for (const file of provenance.files) {
    const source = readFileSync(new URL(file.asset, base), 'utf8');
    assert.doesNotMatch(source, /currentColor/i, file.asset);
    const fills = [...source.matchAll(/\bfill="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(fills.some((fill) => fill === 'white' || fill === '#FFFFFF'), `${file.asset}: explicit white paint`);
    assert.ok(fills.every((fill) => ['none', 'white', '#FFFFFF'].includes(fill)), `${file.asset}: transparent cutouts stay unpainted`);
    assert.equal(source.match(/#FFFFFF/g)?.length ?? 0, file.currentColorReplacements, file.asset);
    // Reversing only the paint spelling must restore the entire pinned original,
    // including every path, viewBox and evenodd rule.
    const original = source.replaceAll('#FFFFFF', 'currentColor');
    assert.equal(createHash('sha256').update(original).digest('hex'), file.originalSha256, `${file.asset}: non-color bytes changed`);
    if (file.currentColorReplacements > 0) changedFiles++;
    replacements += file.currentColorReplacements;
  }
  assert.equal(changedFiles, 10);
  assert.equal(replacements, 11);
});

test('custom edges and footer render the selected utilities, keeping core controls and SVG callbacks', () => {
  const h = harness();
  const buttonLayout = { header: null, leading: 'shuffle', trailing: 'repeat', bar: ['queue', 'comments', 'lyrics', 'output'] };
  const placements: string[] = [];
  const renderShortcut = (action: string, location: string) => {
    placements.push(location + '-' + action);
    return jsx('Custom', { action });
  };
  const transport = h.buttons(h.controls({ buttonLayout, renderShortcut }));
  assert.deepEqual(transport.map(node => node.props.label), ['Previous', 'Play', 'Next']);
  const utilities = h.buttons(h.utilities());
  assert.deepEqual(placements, ['edge-shuffle', 'edge-repeat', 'bar-comments']);
  for (const node of utilities) h.button(node).props.onPress();
  assert.deepEqual(h.calls, ['queue', 'lyrics', 'output']);
  assert.equal(h.utilities({ buttonLayout: { ...buttonLayout, bar: [] } }), null);
});

test('spoken intervals keep the transport targets, long hold actions and compact layout on both orientations', () => {
  for (const horizontal of [false, true]) {
    const h = harness();
    const nodes = h.buttons(h.controls({
      horizontal, compactLyrics: true, spokenButton: (action: string) => action === 'previous'
        ? { label: 'Back 15 seconds', glyph: jsx('Arrow', { seconds: 15 }), onPress: () => h.calls.push('back') } : undefined,
      bindSkip: (action: string) => ({ onLongPress: () => h.calls.push('peek-' + action), delayLongPress: 260 }),
    }));
    assert.deepEqual(nodes.map(n => n.props.label), ['Back 15 seconds', 'Play', 'Next']);
    assert.equal(nodes[0].props.children.props.seconds, 15);
    assert.equal(nodes[0].props.size, nodes[2].props.size);
    const [back, play, next] = nodes.map(node => h.button(node).props);
    back.onPress(); back.onLongPress(); play.onLongPress(); next.onPress();
    assert.deepEqual(h.calls, ['back', 'peek-previous', 'stop', 'next']);
    assert.equal(back.delayLongPress, 260);
  }
});
