import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as JSX from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { avatarUri } from '../src/lib/commentAvatar';
import { compactCommentCount, commentPalette } from '../src/lib/commentPresentation';
import type { SongComment, CommentReply } from '../src/lib/songComments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const script = ts.transpileModule(readFileSync(new URL('../src/components/primuse/CommentRow.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const mocks: Record<string, unknown> = {
  react: React, 'react/jsx-runtime': JSX,
  'expo-image': { Image: 'Image' },
  'expo-linear-gradient': { LinearGradient: 'Gradient' },
  'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s: unknown) => s }, Text: 'Text', View: 'View' },
  '@/components/Icon': { __esModule: true, default: 'Icon' },
  '@/components/MenuTriggerPressable': { MenuTriggerPressable: 'Trigger' },
  '@/lib/commentAvatar': { avatarUri }, '@/lib/commentPresentation': { compactCommentCount },
  '@/i18n': { useT: () => (key: string, vars: Record<string, string> = {}) =>
    Object.entries(vars).reduce((s, [k, v]) => s.replace('{' + k + '}', v), key.split('::')[0]) },
};
const exports = {} as typeof import('../src/components/primuse/CommentRow');
runInNewContext(script, { exports, require: (key: string) => { assert.ok(Object.hasOwn(mocks, key), key); return mocks[key]; } });
const { CommentRow } = exports;
const example: SongComment = {
  id: 'hello', authorName: 'rachel', content: 'Nice tune!', timeText: '2024-03-10', location: '北京',
  isPinned: true, isHot: false, badge: 'Top 10', likedCount: 41_622, replies: [
    { id: 'a', authorName: 'A', content: 'First' },
    { id: 'b', authorName: 'B', content: 'Second', replyToAuthorName: 'A' },
    { id: 'c', authorName: 'C', content: 'Third' },
  ],
  avatarURL: 'http://p3.music.126.net/folder/pic.jpg?tracking=1',
};
async function mount(overrides: Partial<SongComment> = {}) {
  const opened: (SongComment | CommentReply)[] = [];
  const palette = commentPalette(true, '#fc3');
  const props = { language: 'zh-CN', item: { ...example, ...overrides }, palette, offline: false, divider: true,
    open: (entry: SongComment | CommentReply) => { opened.push(entry); } };
  const draw = () => React.createElement(CommentRow, props);
  let root!: ReactTestRenderer;
  await act(async () => { root = create(draw()); });
  const nodes = (name: string) => root.root.findAll(node => String(node.type) === name);
  const texts = () => nodes('Text').map(node => node.props.children);
  const toggle = async () => {
    const control = nodes('Pressable').find(n => n.props.accessibilityState?.expanded !== undefined);
    assert.ok(control);
    await act(async () => control.props.onPress());
  };
  return { props, opened, nodes, texts, toggle, rerender: () => act(async () => root.update(draw())),
    dispose: () => act(async () => root.unmount()) };
}

test('thumbnail origins, extensions, scheme and parameters remain restricted', () => {
  for (const ext of ['jpg', 'JPEG', 'PNG', 'webp']) {
    assert.equal(avatarUri('http://p4.music.126.net/a-b/photo.' + ext + '?other=tracking#private'),
      'https://p4.music.126.net/a-b/photo.' + ext + '?param=128y128');
  }
  assert.equal(avatarUri('https://p1.music.126.net/image.jpg?tracking=1'), 'https://p1.music.126.net/image.jpg');
  for (const uri of ['http://p1.music.126.net/unsafe', 'https://p1.music.126.net.bad.invalid/image.jpg',
    'https://127.0.0.1/pixel', 'file:///sandbox/picture', 'http://p3.music.126.net@bad.invalid/avatar.jpg',
    'http://p3.music.126.net/face.jpg.svg', 'http://px.music.126.net/face.jpg', 'http://y.qlogo.cn/avatar.jpg']) {
    assert.equal(avatarUri(uri), undefined);
  }
});

test('nickname, badge, metadata, compact likes and divider render with a stable offline avatar', async () => {
  const h = await mount();
  try {
    for (const text of ['rachel', 'Pinned', '2024-03-10 · 北京', '4.2万', 'R']) assert.ok(h.texts().includes(text));
    assert.ok(!h.texts().includes('Top 10'));
    const separator = () => h.nodes('View').some(n => n.props.style?.[0]?.marginStart === 63);
    assert.ok(separator());
    const colors = h.nodes('Gradient')[0].props.colors;
    assert.equal(h.nodes('Image')[0].props.source.uri, 'https://p3.music.126.net/folder/pic.jpg?param=128y128');
    h.props.divider = false; h.props.offline = true; await h.rerender();
    assert.equal(h.nodes('Image').length, 0);
    assert.deepEqual(h.nodes('Gradient')[0].props.colors, colors);
    assert.ok(!separator());
  } finally { await h.dispose(); }
});

test('two replies are visible by default, long press targets the reply and ellipsis targets the author', async () => {
  const h = await mount();
  try {
    for (const value of ['First', 'Second', 'Replying to A', 'View 1 more reply']) assert.ok(h.texts().includes(value));
    assert.ok(!h.texts().includes('Third'));
    await h.toggle(); assert.ok(h.texts().includes('Third'));
    h.nodes('Pressable').filter(n => n.props.onLongPress).forEach(n => n.props.onLongPress());
    h.nodes('Trigger')[0].props.onPress();
    assert.deepEqual(h.opened.map(entry => entry.id), ['hello', 'a', 'b', 'c', 'hello']);
    await h.toggle(); assert.ok(!h.texts().includes('Third'));
  } finally { await h.dispose(); }
});

test('six-line preview expands full Unicode text without modifying the copy action', async () => {
  const content = '看'.repeat(719) + '🎵'.repeat(1000);
  const h = await mount({ content, replies: [], timeText: '', timestamp: Date.now(), likedCount: 0 });
  try {
    assert.ok(h.texts().includes('Just now · 北京'));
    assert.ok(h.texts().includes('看'.repeat(719) + '…'));
    assert.ok(h.nodes('Text').some(n => n.props.numberOfLines === 6));
    assert.ok(!h.nodes('Icon').some(n => n.props.name === 'thumbs-up-outline'));
    h.nodes('Trigger')[0].props.onPress();
    assert.equal(h.opened[0].content, content);
    await h.toggle();
    assert.ok(h.texts().includes('Show less') && h.texts().includes(content));
    await h.toggle(); assert.ok(h.texts().includes('Show more'));
  } finally { await h.dispose(); }
});

test('accessibility font sizes can reveal overflow even for a short string and recent dates are relative', async () => {
  const h = await mount({ timeText: '', location: '', timestamp: Date.now() - 45 * 60_000, replies: [] });
  try {
    assert.ok(h.texts().some(t => typeof t === 'string' && t.includes('45') && t.includes('前')));
    assert.ok(!h.texts().includes('Show more'));
    const body = h.nodes('Text').find(n => n.props.onTextLayout);
    await act(async () => body!.props.onTextLayout({ nativeEvent: { lines: Array(6).fill({ text: 'A' }) } }));
    assert.ok(h.texts().includes('Show more'));
  } finally { await h.dispose(); }
});

test('QQ SDK avatars keep required identifiers and request one stable HTTPS size', () => {
  for (const scheme of ['http', 'https']) {
    const source = scheme + '://thirdqq.qlogo.cn/g?t=1700000000&b=sdk&k=sample_key-920&s=640&extra=ignored';
    assert.equal(avatarUri(source), 'https://thirdqq.qlogo.cn/g?b=sdk&k=sample_key-920&s=140');
    assert.equal(avatarUri(source + '&kti=key%2Dindex_1'),
      'https://thirdqq.qlogo.cn/g?b=sdk&k=sample_key-920&kti=key-index_1&s=140');
  }
});

test('unsupported Tencent URLs and malformed lookup fields cannot load a remote image', () => {
  for (const url of [
    'https://thirdqq.qlogo.cn/g?b=sdk&s=140',
    'https://thirdqq.qlogo.cn/g?b=sdk&k=example_93%26next%3Dxx',
    'https://thirdqq.qlogo.cn/g?b=sdk&k=example_93&kti=%ff',
    'https://thirdqq.qlogo.cn/g?b=sdk&k=example_93&kti=//example.com',
    'https://pic6.y.qq.com.evil.invalid/qqmusic/avatar/profile/140',
    'http://bad@pic6.y.qq.com/qqmusic/avatar/profile/140',
    'https://y.gtimg.cn/music/photo_new/../redirect.jpg',
    'https://thirdwx.qlogo.cn/mmopen/%2e%2e/132',
    'https://wx.qlogo.cn/other/pixel.png',
    'http://y.qq.com/redirect?next=example.com',
    'https://music-file6.y.qq.com/ocs/folder/script.html',
  ]) assert.equal(avatarUri(url), undefined);
});

test('an image error does not stick when the same avatar is re-enabled after offline mode', async () => {
  const h = await mount({ avatarURL: 'https://pic6.y.qq.com/qqmusic/avatar/example/140' });
  try {
    await act(async () => h.nodes('Image')[0].props.onError());
    assert.equal(h.nodes('Image').length, 0);
    h.props.offline = true; await h.rerender();
    h.props.offline = false; await h.rerender();
    assert.equal(h.nodes('Image').length, 1);
  } finally { await h.dispose(); }
});
