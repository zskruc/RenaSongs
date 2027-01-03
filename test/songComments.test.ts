import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCommentRequest, mergeCommentPages, parseCommentPage, validateCommentServer, type CommentServer,
} from '../src/lib/songComments';

const server: CommentServer = { id: 'one', name: '', enabled: true, url: 'https://comments.example/comments' };
const query = { title: '  A+B & 音乐  ', artist: ' Jane/Doe ', album: 'a#b', duration: 215.8 };
const row = (id: string) => ({ commentId: id, content: 'hello ' + id });

test('request preserves private URL bytes, encodes metadata and carries an opaque cursor only after page one', () => {
  const withToken = { ...server, url: server.url + '?token=fake%2Btest%2f%3D' };
  const cursor = ' +/=?&=  ';
  const response = buildCommentRequest(withToken, query, 'latest', 2, cursor);
  assert.ok(response.url.includes('?token=fake%2Btest%2f%3D&title=A%2BB%20%26%20'));
  const params = new URL(response.url).searchParams;
  assert.deepEqual(Object.fromEntries(params), { token: 'fake+test/=', title: 'A+B & 音乐', artist: 'Jane/Doe', album: 'a#b',
    duration: '215', sort: 'latest', page: '2', limit: '20', cursor });
  assert.match(response.headers.Accept, /application\/json/);
  const sparse = buildCommentRequest(server, { title: 'track', artist: ' ', duration: Infinity }, 'hot', -1, cursor);
  assert.deepEqual(Object.fromEntries(new URL(sparse.url).searchParams), { title: 'track', sort: 'hot', page: '1', limit: '20' });
  assert.throws(() => buildCommentRequest(server, { title: ' ' }, 'hot', 1));
});

test('full URL templates expand in place, without duplicate parameters or interpreting input as tokens', () => {
  const template = { ...server, url: 'https://comments.example/{{sort}}?song={{title}}&by={{artist}}&a={{album}}'
    + '&p={{page}}&n={{limit}}&d={{duration}}&c={{cursor}}' };
  const { url } = buildCommentRequest(template, { ...query, title: 'a?#/+&{{page}}' }, 'hot', 3, 'a/b+=?');
  const parsed = new URL(url);
  assert.equal(parsed.pathname, '/hot');
  assert.deepEqual(Object.fromEntries(parsed.searchParams), { song: 'a?#/+&{{page}}', by: 'Jane/Doe', a: 'a#b',
    p: '3', n: '20', d: '215', c: 'a/b+=?' });
  const legacy = buildCommentRequest({ ...server, url: 'https://comments.example/?song_name={{title}}&singer_name={{artist}}' },
    query, 'hot', 1);
  assert.deepEqual(Object.fromEntries(new URL(legacy.url).searchParams), { song_name: 'A+B & 音乐', singer_name: 'Jane/Doe' });
});

test('only literal HTTP(S) authorities and well-formed templates are accepted', () => {
  for (const url of ['ftp://example.com/', 'example.com', 'https:///bad', 'https://u:p@example.com',
    'https://{{title}}.example.com', 'https://example.com:{{page}}', 'https://example.com/?q={bad}',
    'https://example.com/{{unknown}}', 'https://example.com?token=bad%xy', 'https://example.com/#{{title}}',
    'https://example.com/\nX-Test: bad', 'https://example.com\\@other.example']) {
    assert.equal(validateCommentServer({ ...server, url }), false);
  }
  assert.equal(validateCommentServer({ ...server, enabled: false }), true);
  assert.equal(validateCommentServer({ ...server, url: '  https://example.com:8443/{{title}}?key=test  ' }), true);
});

test('public HTTP cannot carry secrets in headers, paths or query strings, including nonstandard names', () => {
  for (const host of ['example.com', '192.168.1.1.fake.example', '172.32.0.1', 'localhost.fake.example', '[2001:db8::1]']) {
    const url = 'http://' + host + '/comments';
    assert.equal(validateCommentServer({ ...server, url, authorization: 'Bearer test' }), false);
    assert.equal(validateCommentServer({ ...server, url, headers: { 'X-API-Key': 'test' } }), false);
    assert.equal(validateCommentServer({ ...server, url: url + '?opaque=test' }), false);
    assert.equal(validateCommentServer({ ...server, url: url + '/test' }), false);
  }
  for (const host of ['10.0.0.1', 'localhost', '192.168.0.5', '172.31.0.1', '[::1]', '[fd00::1]']) {
    assert.equal(validateCommentServer({ ...server, url: 'http://' + host + ':8383/comments?token=test' }), true);
  }
});

test('request headers allow custom tokens and reject duplicate auth, injection and unsafe transport fields', () => {
  const withAuth = { ...server, authorization: ' Bearer example ', headers: { 'X-Test': '  a:b  ', accept: 'application/json' } };
  assert.deepEqual(buildCommentRequest(withAuth, query, 'hot', 1).headers,
    { Authorization: 'Bearer example', 'X-Test': 'a:b', accept: 'application/json' });
  assert.equal(validateCommentServer({ ...server, authorization: 'x\r\nY: z' }), false);
  for (const name of ['X-TEST', 'authorization', 'Bad Name', 'Host', 'Connection', 'Proxy-Authorization',
    'Transfer-Encoding', 'Content-Length', '__proto__', 'x-forwarded-host']) {
    assert.equal(validateCommentServer({ ...withAuth, headers: { ...withAuth.headers, [name]: 'test' } }), false);
  }
  for (const value of ['x\r\nInjected: y', 'x\u0000y', '\t', 'a'.repeat(8193)]) {
    assert.equal(validateCommentServer({ ...server, headers: { X: value } }), false);
  }
  const bad = { ...server, url: server.url + '?token=private-test', authorization: 'private-test\r\nBad' };
  assert.throws(() => buildCommentRequest(bad, query, 'hot', 1),
    (error: Error) => !error.message.includes('private-test') && !error.message.includes('example'));
});

test('review-api modern payload normalizes author, time, likes and opaque cursor', () => {
  const page = parseCommentPage({ comments: [{ commentId: 123, content: '很好听 😆', time: 1700000000000, likedCount: 42,
    user: { nickname: '听众', avatarUrl: 'https://example.com/avatar.jpg' }, beReplied: [] }],
    total: 120, hasMore: true, nextCursor: '  /opaque+  ' });
  assert.deepEqual(page, { total: 120, hasMore: true, nextCursor: '  /opaque+  ', hotComments: [], comments: [{
    id: '123', content: '很好听 😆', authorName: '听众', avatarURL: 'https://example.com/avatar.jpg',
    timestamp: 1700000000000, likedCount: 42, isHot: false, isPinned: false, replies: [],
  }] });
});

test('rich Primuse comments normalize variants and deduplicate hot, regular and reply ids', () => {
  const page = parseCommentPage({ count: '420', more: true, cursor: 'next', data: {
    hot_comments: [{ id: 'h1', user: { id: 0, nickname: 'Alice' }, content: '  One\r\nTwo\rThree ',
      likedCount: '42', time: '1700000000', ipLocation: { location: '上海' }, tag: 'Artist', isPinned: 'true',
      beReplied: [{ beRepliedCommentId: 7, user: { userId: 'u2', nickname: 'Bob' }, text: 'reply', replyTo: 'Alice' },
        { id: '7', body: 'duplicate' }, { id: 8, content: ' ' }] }],
    list: [row('h1'), { cid: 9001, author: 'Ella', message: 'Hi', createdAt: '2026-10-01T12:30:00Z', likes: 8 },
      row('9001'), null, { id: 2, message: false }],
  } });
  assert.equal(page.total, 420);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, 'next');
  assert.deepEqual(page.hotComments, [{ id: 'h1', authorName: 'Alice', authorID: '0',
    content: 'One\nTwo\nThree', timestamp: 1700000000000, likedCount: 42, location: '上海',
    badge: 'Artist', isPinned: true, isHot: true,
    replies: [{ id: '7', authorID: 'u2', authorName: 'Bob', content: 'reply', replyToAuthorName: 'Alice' }] }]);
  assert.equal(page.comments.length, 1);
  assert.equal(page.comments[0].timestamp, Date.UTC(2026, 9, 1, 12, 30));
});

test('handles array, result and legacy review-api bodies, protecting IDs and URLs against wrong types', () => {
  const legacy = parseCommentPage({ code: 200, body: [{ nick: 'Legacy', avatarurl: 'https://example.org/a.jpg',
    content: 'Hello', praiseNum: 42, createTime: 1700000000, commentId: 'qq:123' }] });
  assert.deepEqual(legacy.comments[0], { id: 'qq:123', content: 'Hello', authorName: 'Legacy', likedCount: 42,
    avatarURL: 'https://example.org/a.jpg', timestamp: 1700000000000, isPinned: false, isHot: false, replies: [] });
  const raw = [{ text: 'X', id: true, user: { nickname: false, avatarUrl: 'file:///a' }, likes: true, time: '12' }];
  const a = parseCommentPage(raw);
  assert.equal(a.total, 1);
  assert.equal(a.comments[0].avatarURL, undefined);
  assert.equal(a.comments[0].likedCount, undefined);
  assert.equal(a.comments[0].timestamp, undefined);
  assert.notEqual(a.comments[0].id, 'true');
  assert.equal(parseCommentPage({ result: [row('another'), ...raw] }).comments[1].id, a.comments[0].id);
  assert.equal(parseCommentPage({ result: { records: raw } }).comments[0].id, a.comments[0].id);
});

test('empty pages stop, malformed payloads throw and parsed page/reply counts are bounded', () => {
  for (const data of [null, 8, '<html>', { error: 'failed' }, { comments: 'bad' }]) {
    assert.throws(() => parseCommentPage(data), /Invalid comments response/);
  }
  for (const data of [[], { total: 0 }, { data: [], hasMore: true, nextCursor: 'next' }, { comments: [null, 5, {}], more: '1' }]) {
    const page = parseCommentPage(data);
    assert.equal(page.hasMore, false);
    assert.equal(page.nextCursor, undefined);
  }
  const replies = Array.from({ length: 30 }, (_, i) => row(String(i)));
  const page = parseCommentPage({ items: Array.from({ length: 201 }, (_, i) => ({ ...row(String(i)), replies })) });
  assert.equal(page.comments.length, 200);
  assert.equal(page.comments[0].replies.length, 20);
});

test('merge keeps the first copy, appends in source order, stops repeated cursors or pages without modifying prior state', () => {
  const first = parseCommentPage({ total: 100, featured: [row('a')], comments: [row('b')], hasMore: true, nextCursor: 'A' });
  const second = parseCommentPage({ hotComments: [row('b')], list: [row('a'), row('c')], more: '1', nextCursor: 'B' });
  const merged = mergeCommentPages(first, second);
  assert.deepEqual(merged.hotComments.map((item) => item.id), ['a']);
  assert.deepEqual(merged.comments.map((item) => item.id), ['b', 'c']);
  assert.equal(merged.total, 100);
  assert.equal(merged.nextCursor, 'B');
  assert.equal(merged.hasMore, true);
  assert.equal(first.comments.length, 1);
  const empty = mergeCommentPages(merged, parseCommentPage({ comments: [], hasMore: true, nextCursor: 'C' }));
  assert.equal(empty.hasMore, false);
  assert.equal(mergeCommentPages(merged, { ...second, nextCursor: 'C' }).hasMore, false);
  const stuck = mergeCommentPages(merged, parseCommentPage({ comments: [row('d')], more: true, cursor: 'B' }));
  assert.equal(stuck.comments.at(-1)?.id, 'd');
  assert.equal(stuck.hasMore, false);
  assert.equal(stuck.nextCursor, undefined);
  assert.equal(mergeCommentPages(first, parseCommentPage({ items: [row('z')], more: true })).hasMore, true);
});
