import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { avatarUri } from '../src/lib/commentAvatar';
import * as presentation from '../src/lib/commentPresentation';
import { parseCommentPage, type SongComment, type SongCommentsPage } from '../src/lib/songComments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const compile = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const screenScript = compile('../src/app/song-comments.tsx');
const rowScript = compile('../src/components/primuse/CommentRow.tsx');
const row = (id: string, avatarURL?: string): SongComment => ({
  id, authorName: 'Ella', content: 'Nice tune', avatarURL, location: 'Toronto', timestamp: 1715624531000,
  isPinned: true, isHot: true, likedCount: 37, replies: [
    { id: 'one', authorName: 'Jo', content: 'Indeed!', likedCount: 4, timeText: '2d' },
    { id: 'two', authorName: 'Kim', content: 'Thanks', replyToAuthorName: 'Jo' },
  ],
});

async function harness(data?: SongCommentsPage, language = 'en', platform = 'android') {
  const window = { width: 384, height: 832, scale: 3.75, fontScale: 1 };
  const events: string[] = [];
  type SheetListener = (event: { data: { index: number; stable: boolean } }) => void;
  const listeners = new Set<SheetListener>();
  const navigation = {
    addListener(name: string, listener: SheetListener) {
      assert.equal(name, 'sheetDetentChange');
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  const services = [{ id: 'first', name: 'A', enabled: true }, { id: 'second', name: 'B', enabled: true },
    { id: 'disabled', name: 'Private', enabled: false }];
  const store = { servers: services, hydrated: true, error: false };
  const feed = { fromPlayer: false, song: { id: 'sample', title: 'Echo', artist: 'Rain' }, data, sort: 'hot', offline: false,
    server: services[0], loading: false, refreshing: false, paging: false, error: '', stoppedAtLimit: false,
    setSort: (s: string) => events.push(s), selectServer: (id?: string) => events.push(id ?? 'auto'),
    refresh: () => events.push('refresh'), loadMore: () => events.push('next'),
    hide: async (target: SongComment) => events.push('hide:' + target.id),
    block: async (target: SongComment) => events.push('block:' + target.id) };
  const List = (props: any) => React.createElement('List', props,
    props.data.length ? props.data.map((item: SongComment, index: number) =>
      React.createElement(React.Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item, index }))) : props.ListEmptyComponent,
    props.ListFooterComponent);
  function Sheet({ children, openRef }: any) {
    const [visible, setVisible] = React.useState(false);
    React.useEffect(() => { openRef.current = () => setVisible(true); }, [openRef]);
    const close = (after?: () => void) => { setVisible(false); after?.(); };
    close.select = close;
    return visible ? children(close) : null;
  }
  const t = (key: string, vars: Record<string, string> = {}) =>
    Object.entries(vars).reduce((s, [k, v]) => s.replace('{' + k + '}', v), key);
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': JSX, 'expo-image': { Image: 'Image' },
    'expo-linear-gradient': { LinearGradient: 'Gradient' },
    'expo-router': { useNavigation: () => navigation,
      useRouter: () => ({ replace: (s: string) => events.push('replace:' + s), back: () => events.push('back') }) },
    '../../modules/liquid-glass': { CommentSheetGrip: 'Grabber' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 30, bottom: 16, left: 0, right: 0 }) },
    'react-native': { ActivityIndicator: 'Spinner', Pressable: 'Pressable', Text: 'Text', View: 'View',
      FlatList: List, useWindowDimensions: () => window, StyleSheet: { create: (s: unknown) => s, hairlineWidth: 0.25 },
      RefreshControl: 'RefreshControl', Platform: { OS: platform }, Clipboard: { setString: (text: string) => events.push('copy:' + text) } },
    'react-native-reanimated': { __esModule: true, default: { View: 'AnimatedView' },
      useAnimatedStyle: (style: () => object) => style(), withSpring: (value: number) => value,
      useSharedValue: (value: number) => React.useRef({
        get: () => value, set: (next: number) => { value = next; },
      }).current },
    '@/api/data': { songCoverUrl: () => 'file:///thumbnail', COVER: { thumb: 100 } },
    '@/components/Cover': { Cover: 'Cover' }, '@/components/Dialog': { Dialog: 'Dialog' },
    '@/components/EmptyState': { EmptyState: 'EmptyState' }, '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/MenuMorphItem': { MenuMorphItem: 'Action' }, '@/components/MenuTriggerPressable': { MenuTriggerPressable: 'Trigger' },
    '@/components/SheetModal': { SheetModal: Sheet }, '@/lib/commentAvatar': { avatarUri }, '@/lib/commentPresentation': presentation,
    '@/components/primuse/CommentMaterial': { CommentMaterial: 'Material', CommentSkeleton: 'Skeleton' },
    '@/hooks/usePrimuseAlbumPalette': { usePrimuseAlbumPalette: () => ({}) },
    '@/hooks/useSongCommentFeed': { useSongCommentFeed: () => feed }, '@/i18n': { useT: () => t },
    '@/store/settings': { useSettings: (select: any) => select({ language, playerPresentation: 'amll' }) }, '@/store/songComments': { useSongComments: (select: any) => select(store) },
    '@/store/toast': { useToast: () => (message: string) => events.push(message) },
    '@/theme': { fontSize: {}, spacing: {}, themed: (fn: any) => fn({}), useTheme: () => ({ accent: '#fd3' }), useThemeMode: () => 'light' },
  };
  function load(script: string) {
    const exports: Record<string, any> = {};
    runInNewContext(script, { exports, require: (id: string) => { assert.ok(Object.hasOwn(mocks, id), id); return mocks[id]; } });
    return exports;
  }
  mocks['@/components/primuse/CommentRow'] = load(rowScript);
  const exported = load(screenScript);
  let root!: ReactTestRenderer;
  const draw = () => React.createElement(exported.default);
  await act(async () => { root = create(draw()); });
  const nodes = (name: string) => root.root.findAll((node) => String(node.type) === name);
  return { feed, store, events, nodes, rerender: () => act(async () => root.update(draw())),
    listeners,
    detent: (index: number, stable = true) => act(async () => {
      for (const notify of listeners) notify({ data: { index, stable } });
    }),
    text: () => nodes('Text').map((node) => node.props.children),
    press: (type: string, index: number) => act(async () => nodes(type)[index].props.onPress()),
    dispose: () => act(async () => root.unmount()) };
}

test('Android gives the native comment sheet sole ownership of corner clipping at both detents', async () => {
  for (const platform of ['android', 'ios']) {
    const h = await harness(undefined, 'en', platform);
    try {
      for (const index of [0, 1]) {
        await h.detent(index);
        const surface = h.nodes('Material')[0].parent!.props.style;
        assert.equal(surface.flex, 1);
        assert.equal(surface.overflow, platform === 'android' ? undefined : 'hidden');
        assert.equal(surface.borderTopLeftRadius, platform === 'android' ? undefined : 28);
        assert.equal(surface.borderTopRightRadius, platform === 'android' ? undefined : 28);
      }
    } finally { await h.dispose(); }
  }
});

test('no configuration always has a setup action, and offline, settings read errors and empty catalog stay distinct', async () => {
  const h = await harness();
  try {
    assert.equal(h.nodes('Cover')[0].props.uri, 'file:///thumbnail');
    assert.equal(h.nodes('Cover')[0].props.size, 40);
    assert.ok(h.text().includes('Song comments') && h.text().includes('Echo · Rain'));
    assert.equal(h.nodes('EmptyState')[0].props.title, 'No comments to show');
    h.feed.offline = true; await h.rerender();
    assert.equal(h.nodes('EmptyState')[0].props.title, "You're offline");
    assert.equal(h.nodes('List')[0].props.onRefresh, undefined);
    h.store.servers = []; await h.rerender();
    assert.equal(h.nodes('EmptyState')[0].props.action.label, 'Set up comments');
    h.nodes('EmptyState')[0].props.action.onPress();
    assert.equal(h.events.at(-1), 'replace:/settings/comments');
    h.store.error = true; await h.rerender();
    assert.equal(h.nodes('EmptyState')[0].props.title, "Couldn't read comment settings");
  } finally { await h.dispose(); }
});

test('loading keeps the album material, compact song header and sorting controls above the skeleton', async () => {
  const h = await harness();
  try {
    h.feed.loading = true; await h.rerender();
    assert.equal(h.nodes('Material').length, 1);
    assert.equal(h.nodes('Skeleton').length, 1);
    assert.ok(h.text().includes('Echo · Rain'));
    assert.equal(h.nodes('Pressable').filter(n => n.props.accessibilityRole === 'tab').length, 2);
    h.feed.loading = false;
    h.feed.data = { hotComments: [], comments: [row('abc')], hasMore: false };
    await h.rerender();
    assert.equal(h.nodes('Skeleton').length, 0);
    assert.ok(h.text().includes('Nice tune'));
  } finally { await h.dispose(); }
});

test('a single service shows a settings control, compact localized counts and a direct close action', async () => {
  const h = await harness({ total: 30_909, hotComments: [], comments: [{ ...row('c'), likedCount: 12_321 }], hasMore: false }, 'zh-CN');
  try {
    h.store.servers[1].enabled = false; await h.rerender();
    assert.ok(h.text().includes('3.1万') && h.text().includes('1.2万'));
    assert.ok(h.nodes('Text').some(n => n.props.accessibilityLabel === 'Song comments 30909'));
    assert.ok(!h.text().includes('Top comments') && !h.text().includes('All comments'));
    const buttons = [...h.nodes('Trigger'), ...h.nodes('Pressable')];
    assert.ok(!buttons.some(b => b.props.accessibilityLabel === 'Comment services'));
    for (const label of ['Comment settings', 'Close']) {
      const button = buttons.find(b => b.props.accessibilityLabel === label);
      assert.ok(button, label);
      await act(async () => button.props.onPress());
    }
    assert.deepEqual(h.events, ['replace:/settings/comments', 'back']);
  } finally { await h.dispose(); }
});

test('half sheet owns upward drags before and after data arrival, including cancelled and repeated expands', async () => {
  const h = await harness();
  const list = () => h.nodes('List')[0].props;
  const half = () => {
    assert.equal(list().scrollEnabled, false);
    assert.equal(list().nestedScrollEnabled, false);
    assert.equal(list().onRefresh, undefined);
    assert.equal(list().refreshControl.props.enabled, false);
    assert.equal(list().refreshControl.props.onRefresh, undefined);
    assert.equal(h.nodes('Grabber')[0].props.collapsed, true);
  };
  try {
    assert.equal(h.listeners.size, 1);
    half();
    h.feed.loading = true; await h.rerender();
    half();
    await h.detent(0, false);
    h.feed.data = { hotComments: [], comments: [row('single')], hasMore: true };
    h.feed.loading = false; await h.rerender();
    await h.detent(1, false);
    half();
    list().onScrollBeginDrag(); list().onEndReached();
    await h.detent(0);
    half();
    await h.detent(1);
    assert.equal(list().scrollEnabled, true);
    assert.equal(list().nestedScrollEnabled, false, 'only the refresh wrapper should participate in Android nested scrolling');
    assert.equal(h.nodes('Grabber')[0].props.collapsed, false);
    assert.equal(list().refreshControl.props.enabled, true);
    list().onScrollBeginDrag();
    await h.detent(0, false);
    assert.equal(list().scrollEnabled, true);
    await h.detent(0);
    half();
    await h.detent(1);
    list().onEndReached();
    assert.deepEqual(h.events, [], 'an old drag cannot page when the sheet reopens');
    list().onScrollBeginDrag(); list().onEndReached();
    assert.deepEqual(h.events, ['next']);
    h.feed.paging = true; await h.rerender();
    assert.equal(list().refreshControl.props.enabled, false);
    assert.equal(list().refreshControl.props.onRefresh, undefined);
    assert.equal(list().scrollEnabled, true);
    h.feed.paging = false; await h.rerender();
    list().refreshControl.props.onRefresh();
    assert.deepEqual(h.events, ['next', 'refresh']);
  } finally { await h.dispose(); }
  assert.equal(h.listeners.size, 0);
});

test('iOS sheets keep native scroll and refresh coordination without waiting for Android detents', async () => {
  const h = await harness(undefined, 'en', 'ios');
  try {
    assert.equal(h.listeners.size, 0);
    const list = h.nodes('List')[0].props;
    assert.equal(list.scrollEnabled, true);
    assert.equal(list.refreshControl, undefined);
    assert.equal(list.nestedScrollEnabled, true);
    list.onRefresh();
    assert.deepEqual(h.events, ['refresh']);
  } finally { await h.dispose(); }
});

test('visible sections, service choice, sort, refresh and one append per drag, including retry and the cap', async () => {
  const h = await harness({ total: 1024, hotComments: [row('a')], comments: [row('b')], hasMore: true });
  try {
    for (const text of ['Top comments', 'All comments', '1K', '37']) assert.ok(h.text().includes(text));
    assert.ok(h.text().some((text) => typeof text === 'string' && text.includes('Toronto')));
    await h.detent(1);
    const { onRefresh, onScrollBeginDrag, onEndReached } = h.nodes('List')[0].props;
    onEndReached(); assert.deepEqual(h.events, []);
    onRefresh(); onScrollBeginDrag(); onEndReached(); onEndReached();
    assert.deepEqual(h.events, ['refresh', 'next']);
    await h.press('Trigger', 0);
    assert.ok(!h.text().includes('Private'));
    await h.press('Action', 2); assert.equal(h.events.at(-1), 'second');
    await h.press('Trigger', 0); await h.press('Action', 0); assert.equal(h.events.at(-1), 'auto');
    const tabs = h.nodes('Pressable').filter(n => n.props.accessibilityRole === 'tab');
    assert.deepEqual(tabs.map(tab => tab.props.accessibilityState.selected), [true, false]);
    await act(async () => tabs[1].props.onPress());
    assert.equal(h.events.at(-1), 'latest');
    h.feed.error = 'next'; await h.rerender(); assert.ok(h.text().includes('Retry'));
    h.feed.error = ''; h.feed.stoppedAtLimit = true; await h.rerender();
    assert.ok(h.text().includes('Showing the first 500 comments'));
  } finally { await h.dispose(); }
});

test('wide sheets separate hot and regular lists, with a single close button and paging only on the regular side', async () => {
  const h = await harness({ hotComments: [row('hot')], comments: [row('recent')], hasMore: true });
  try {
    const resize = (width: number) => act(async () => h.nodes('View')[0].props.onLayout({ nativeEvent: { layout: { width } } }));
    await resize(800);
    assert.ok(h.nodes('List').every(node => !node.props.scrollEnabled && !node.props.nestedScrollEnabled));
    await h.detent(1);
    const [hot, regular] = h.nodes('List');
    assert.ok(hot.props.scrollEnabled && regular.props.scrollEnabled);
    assert.equal(hot.props.nestedScrollEnabled, true);
    assert.equal(regular.props.nestedScrollEnabled, false);
    assert.equal(hot.props.data[0].id, 'hot');
    assert.equal(regular.props.data[0].id, 'recent');
    assert.equal(h.nodes('Pressable').filter(n => n.props.accessibilityLabel === 'Close').length, 1);
    assert.equal(hot.props.onRefresh, undefined);
    hot.props.onScrollBeginDrag(); hot.props.onEndReached();
    regular.props.onEndReached();
    assert.deepEqual(h.events, []);
    regular.props.onScrollBeginDrag(); regular.props.onEndReached();
    assert.deepEqual(h.events, ['next']);
    await resize(384);
    assert.equal(h.nodes('List').length, 1);
    assert.equal(h.nodes('List')[0].props.data.length, 2);
  } finally { await h.dispose(); }
});

test('comment and reply actions support copy, local hiding and confirmed blocking, with no reply-posting controls', async () => {
  const comment = row('main');
  comment.replies.push({ id: 'three', authorName: 'Sam', content: 'One more!' });
  const h = await harness({ hotComments: [], comments: [comment], hasMore: false });
  try {
    assert.ok(h.text().includes('Jo') && h.text().includes('Kim'));
    assert.ok(!h.text().includes('Sam'));
    const expand = h.nodes('Pressable').find((node) => node.props.accessibilityState?.expanded === false);
    await act(async () => expand!.props.onPress());
    assert.ok(h.text().includes('Sam'));
    await h.press('Trigger', 1); await h.press('Action', 0);
    assert.deepEqual(h.events, ['copy:Nice tune', 'Copied']);
    await h.press('Trigger', 1); await h.press('Action', 1); assert.ok(h.events.includes('hide:main'));
    const reply = h.nodes('Pressable').find(n => n.props.accessibilityActions?.some(
      (a: { label: string }) => a.label === 'Comment actions for Jo'));
    assert.ok(reply);
    await act(async () => reply.props.onLongPress());
    assert.equal(h.nodes('Action').length, 2);
    await h.press('Action', 1);
    assert.ok(!h.events.includes('block:one'));
    await act(async () => h.nodes('Dialog')[0].props.onConfirm());
    assert.ok(h.events.includes('block:one'));
    assert.equal(h.nodes('TextInput').length, 0);
  } finally { await h.dispose(); }
});

test('avatars accept only HTTPS music CDN paths without query data and never load remotely while offline', async () => {
  const urls = ['https://p1.music.126.net/image.jpg?tracking=1', 'http://p1.music.126.net/unsafe',
    'https://p1.music.126.net.bad.invalid/image.jpg', 'https://127.0.0.1/pixel', 'file:///sandbox/picture'];
  const h = await harness({ hotComments: [], comments: urls.map((url, i) => row(String(i), url)), hasMore: false });
  try {
    assert.equal(h.nodes('Image').length, 1);
    assert.equal(h.nodes('Image')[0].props.source.uri, 'https://p1.music.126.net/image.jpg');
    h.feed.offline = true; await h.rerender();
    assert.equal(h.nodes('Image').length, 0);
  } finally { await h.dispose(); }
});

test('NetEase HTTP avatars use HTTPS thumbnails only for known image paths, never forwarding query strings', async () => {
  const urls = [
    'http://p3.music.126.net/abc-123/file.jpg?tracking=1#ignore',
    'http://p4.music.126.net/album/face.JPEG#fragment',
    'http://p10.music.126.net/photo.PNG',
    'http://p1.music.126.net/face.webp?param=900y900',
    'http://p3.music.126.net.bad.invalid/avatar.jpg',
    'http://p3.music.126.net@bad.invalid/avatar.jpg',
    'http://p3.music.126.net/no-extension?image=face.jpg',
    'http://p3.music.126.net/face.jpg.svg',
    'http://px.music.126.net/avatar.png',
    'http://y.qlogo.cn/avatar.jpg',
  ];
  const h = await harness({ hotComments: [], comments: urls.map((url, i) => row(String(i), url)), hasMore: false });
  try {
    assert.deepEqual(h.nodes('Image').map((image) => image.props.source.uri), [
      'https://p3.music.126.net/abc-123/file.jpg?param=128y128',
      'https://p4.music.126.net/album/face.JPEG?param=128y128',
      'https://p10.music.126.net/photo.PNG?param=128y128',
      'https://p1.music.126.net/face.webp?param=128y128',
    ]);
    h.feed.offline = true; await h.rerender();
    assert.equal(h.nodes('Image').length, 0);
  } finally { await h.dispose(); }
});

test('long comments are bounded until expanded and copy keeps the full content', async () => {
  const full = '🎵'.repeat(210);
  const h = await harness({ hotComments: [], comments: [{ ...row('long'), content: full }], hasMore: false });
  try {
    assert.ok(h.text().includes('Show more'));
    await h.press('Trigger', 1); await h.press('Action', 0);
    assert.ok(h.events.includes('copy:' + full));
    const expand = h.nodes('Pressable').find((node) => node.props.accessibilityState?.expanded === false);
    await act(async () => expand!.props.onPress());
    assert.ok(h.text().includes('Show less'));
  } finally { await h.dispose(); }
});

test('unmatched songs offer source selection, while request failures retry the active service', async () => {
  const h = await harness();
  try {
    h.feed.error = 'noMatch'; await h.rerender();
    await act(async () => h.nodes('EmptyState')[0].props.action.onPress());
    await h.press('Action', 2); assert.equal(h.events.at(-1), 'second');
    h.feed.error = 'request'; await h.rerender();
    h.nodes('EmptyState')[0].props.action.onPress();
    assert.equal(h.events.at(-1), 'refresh');
  } finally { await h.dispose(); }
});

test('a sheet opened from AMLL retains the player appearance when the library is light', async () => {
  const h = await harness();
  try {
    assert.equal(h.nodes('Material')[0].props.dark, false);
    h.feed.fromPlayer = true;
    await h.rerender();
    assert.equal(h.nodes('Material')[0].props.dark, true);
    assert.equal(h.nodes('EmptyState')[0].props.ink.primary, '#fff');
  } finally { await h.dispose(); }
});

test('QQ Music, WeChat and legacy aliases survive the whole parser to portrait path', async () => {
  const users = [
    { avatarUrl: 'http://y.gtimg.cn/music/photo_new/T001R500x500M000Artist_1.jpg' },
    { avatarUrl: 'https://pic6.y.qq.com/qqmusic/avatar/album-A/140' },
    { avatarUrl: 'http://thirdqq.qlogo.cn/g?b=sdk&k=example_12&kti=sample-K_1&s=140&t=1' },
    { avatarUrl: 'https://wx.qlogo.cn/mmhead/firstId/132?extra=ignored' },
    { avatarUrl: 'https://thirdwx.qlogo.cn/mmopen/vi_32/secondId/132' },
    { avatarUrl: 'http://pic6.y.qq.com/qqmusiclite/avatar/profile_55/140' },
    { avatarUrl: 'https://pic6.y.qq.com/freemelite/avatar/profile_42/140' },
    { avatarUrl: 'https://music-file6.y.qq.com/ocs/img/abc.gif?private=ignored' },
    { avatarUrl: 'https://y.qq.com/music/common/upload/t_user_default/123.png' },
    { avatarUrl: ' ', avatarURL: '//p1.music.126.net/recovered.jpg' },
    { avatarUrl: 'file:///not-a-url', headurl: 'https://p1.music.126.net/head.jpg#fragment' },
  ];
  const data = parseCommentPage({ comments: users.map((user, i) => ({ user, commentId: i + 1, content: 'Test' })) });
  const h = await harness(data);
  try {
    assert.deepEqual(h.nodes('Image').map(n => n.props.source.uri), [
      'https://y.qq.com/music/photo_new/T001R500x500M000Artist_1.jpg',
      'https://pic6.y.qq.com/qqmusic/avatar/album-A/140',
      'https://thirdqq.qlogo.cn/g?b=sdk&k=example_12&kti=sample-K_1&s=140',
      'https://wx.qlogo.cn/mmhead/firstId/132',
      'https://thirdwx.qlogo.cn/mmopen/vi_32/secondId/132',
      'https://pic6.y.qq.com/qqmusiclite/avatar/profile_55/140',
      'https://pic6.y.qq.com/freemelite/avatar/profile_42/140',
      'https://music-file6.y.qq.com/ocs/img/abc.gif?imageView2/4/w/140/h/140',
      'https://y.qq.com/music/common/upload/t_user_default/123.png',
      'https://p1.music.126.net/recovered.jpg',
      'https://p1.music.126.net/head.jpg',
    ]);
    h.feed.offline = true; await h.rerender();
    assert.equal(h.nodes('Image').length, 0);
  } finally { await h.dispose(); }
});
