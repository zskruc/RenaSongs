import { hashKey } from './hashKey';
import { isLanUrl } from './serverUrls';

/** Primuse-compatible read-only comments. Never log request URLs or headers. */
export interface CommentServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  authorization?: string;
  headers?: Record<string, string>;
}
export interface CommentQuery { title: string; artist?: string; album?: string; duration?: number }
export type CommentSort = 'hot' | 'latest';
interface CommentFields {
  id: string;
  authorName: string;
  authorID?: string;
  content: string;
  /** Milliseconds since the Unix epoch. */
  timestamp?: number;
  timeText?: string;
  likedCount?: number;
}
export interface CommentReply extends CommentFields { replyToAuthorName?: string }
export interface SongComment extends CommentFields {
  avatarURL?: string;
  location?: string;
  badge?: string;
  isPinned: boolean;
  isHot: boolean;
  replies: CommentReply[];
}
export interface SongCommentsPage {
  total?: number;
  hasMore: boolean;
  hotComments: SongComment[];
  comments: SongComment[];
  nextCursor?: string;
}

type Dictionary = Record<string, unknown>;
const isRecord = (value: unknown): value is Dictionary => !!value && typeof value === 'object' && !Array.isArray(value);
const control = /[\p{Cc}\u2028\u2029]/u;
const placeholder = /\{\{(title|artist|album|duration|sort|page|limit|cursor)\}\}/g;
const forbiddenHeaders = new Set([
  'host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'keep-alive',
  'expect', 'accept-encoding', 'forwarded', 'origin', 'referer', 'set-cookie', 'x-http-method-override',
  '__proto__', 'prototype', 'constructor',
]);

function httpURL(address: string): URL | undefined {
  // Avoid URL parser repairs (e.g. interpreting a path as the authority).
  const authority = /^https?:\/\/([^/?#]+)/i.exec(address)?.[1];
  if (!authority || /[{}@%]/.test(authority) || /[\s\\#]/.test(address) || control.test(address)) return;
  try {
    const url = new URL(address);
    if (url.hostname && !url.username && !url.password) return url;
  } catch {
    // Invalid URL exceptions from the platform can include the entire address.
  }
}

function requestHeaders(server: CommentServer): Record<string, string> | undefined {
  const values = server.headers;
  if (values !== undefined && !isRecord(values)) return;
  const entries = Object.entries(values ?? {});
  if (entries.length > 32) return;
  if (server.authorization !== undefined && server.authorization !== '') {
    entries.push(['Authorization', server.authorization]);
  }
  const headers: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [name, value] of entries) {
    const key = name.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(name) || forbiddenHeaders.has(key)
      || /^(proxy-|sec-|x-forwarded-)/.test(key) || seen.has(key)
      || typeof value !== 'string' || value.length > 8192 || !value.trim() || control.test(value)) return;
    seen.add(key);
    headers[name] = value.trim();
  }
  if (!seen.has('accept')) headers.Accept = 'application/json, */*;q=0.8';
  return headers;
}

export function validateCommentServer(server: CommentServer): boolean {
  if (!server || typeof server.id !== 'string' || !server.id.trim() || control.test(server.id) || server.id.length > 160
    || typeof server.enabled !== 'boolean' || typeof server.name !== 'string' || control.test(server.name)
    || typeof server.url !== 'string' || server.url.length > 8192 || control.test(server.url)) return false;
  const address = server.url.trim();
  const authority = /^https?:\/\/([^/?#]+)/i.exec(address)?.[1];
  if (!authority || /[{}]/.test(authority)) return false;
  const probe = address.replace(placeholder, 'placeholder');
  const target = httpURL(probe);
  if (!target || /[{}]|%(?![\da-f]{2})/i.test(probe) || !requestHeaders(server)) return false;
  // A custom query name can be a private token too. Don't try to guess by
  // spelling. Keep plain HTTP credentials confined to declared LAN addresses.
  const local = isLanUrl(probe) || /^\[(?:::1\]|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/i.test(target.hostname);
  if (target.protocol === 'http:' && !local && (server.authorization || Object.keys(server.headers ?? {}).length
    || target.search || !/^\/(?:comments\/?)?$/.test(target.pathname))) return false;
  return true;
}

export function buildCommentRequest(
  server: CommentServer, query: CommentQuery, sort: CommentSort, page: number, cursor?: string,
): { url: string; headers: Record<string, string> } {
  if (!validateCommentServer(server) || typeof query?.title !== 'string' || !query.title.trim()
    || (sort !== 'hot' && sort !== 'latest')) throw new Error('Invalid comment request');
  const address = server.url.trim();
  const duration = query.duration;
  const values: Record<string, string> = {
    title: query.title.trim(),
    artist: query.artist?.trim() ?? '',
    album: query.album?.trim() ?? '',
    duration: duration !== undefined && duration >= 1 && duration < 1e9 ? String(Math.floor(duration)) : '',
    sort,
    page: Number.isSafeInteger(page) && page > 0 ? String(page) : '1',
    limit: '20',
    cursor: page > 1 && cursor?.trim() ? cursor : '',
  };
  // Do not reserialize signed query strings or expand text introduced by
  // substitutions. In template mode the author owns the entire query.
  let url: string;
  try {
    if (address.includes('{{')) {
      url = address.replace(placeholder, (_, key: string) => encodeURIComponent(values[key]));
    } else {
      const pairs = Object.entries(values).filter(([, value]) => value)
        .map(([key, value]) => key + '=' + encodeURIComponent(value));
      const separator = !address.includes('?') ? '?' : /[?&]$/.test(address) ? '' : '&';
      url = address + separator + pairs.join('&');
    }
  } catch {
    throw new Error('Invalid comment request');
  }
  if (url.length > 32768 || !httpURL(url)) throw new Error('Invalid comment request');
  return { url, headers: requestHeaders(server)! };
}

function text(value: unknown, max = 256): string | undefined {
  if (typeof value !== 'string' || value.length > max) return;
  return value.trim().replace(/\r\n?/g, '\n') || undefined;
}

function identifier(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  const id = text(value, 512);
  return id && !control.test(id) ? id : undefined;
}

function count(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof n === 'number' && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? Math.trunc(n) : undefined;
}

function flag(value: unknown): boolean {
  return value === true || value === 1 || typeof value === 'string' && /^(true|1)$/i.test(value.trim());
}

function time(value: unknown): number | undefined {
  if (typeof value === 'string') {
    const raw = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(raw)) value = Number(raw);
    else if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
      const date = Date.parse(raw);
      return Number.isFinite(date) ? date : undefined;
    }
  }
  if (typeof value !== 'number' || value < 1e8 || !Number.isFinite(value)) return;
  const ms = value >= 1e11 ? value : value * 1000;
  return ms <= 8.64e15 ? Math.trunc(ms) : undefined;
}

function fields(item: Dictionary, user: Dictionary): CommentFields | undefined {
  const content = text(item.content ?? item.text ?? item.body ?? item.message, 32768);
  if (!content) return;
  const authorName = text(user.nickname ?? user.name ?? user.username ?? item.authorName ?? item.author
    ?? item.nickname ?? item.username ?? item.userName ?? item.nick) ?? 'Anonymous';
  const authorID = identifier(user.id ?? user.userId ?? user.uid ?? item.authorId ?? item.authorID ?? item.userId ?? item.uid);
  const timestamp = time(item.timestamp ?? item.time ?? item.createdAt ?? item.created_at ?? item.date ?? item.createTime);
  // A page index is not part of an identity: hot and regular lists overlap,
  // and a new comment can move each item one position between requests.
  const id = identifier(item.id ?? item.commentId ?? item.comment_id ?? item.cid ?? item.beRepliedCommentId ?? item.replyId)
    ?? 'anon-' + hashKey(JSON.stringify([authorID ?? authorName, content, timestamp]));
  const timeText = text(item.timeText ?? item.timeStr ?? item.time_str ?? item.dateText);
  const likedCount = count(item.likes ?? item.likedCount ?? item.likeCount ?? item.like_count ?? item.upvotes ?? item.praiseNum);
  return { id, authorName, content, ...(authorID ? { authorID } : {}),
    ...(timestamp !== undefined ? { timestamp } : {}), ...(timeText ? { timeText } : {}),
    ...(likedCount !== undefined ? { likedCount } : {}) };
}

function userOf(item: Dictionary): Dictionary {
  const user = item.user ?? item.authorInfo ?? item.member;
  return isRecord(user) ? user : {};
}

// Providers sometimes send an empty primary field alongside a usable alias.
function avatarOf(item: Dictionary, user: Dictionary): string | undefined {
  for (const record of [user, item]) {
    for (const field of ['avatarUrl', 'avatarURL', 'avatar', 'avatar_url', 'avatarurl', 'headurl', 'headUrl', 'picUrl']) {
      const raw = text(record[field], 4096);
      if (!raw) continue;
      const path = raw.split('#', 1)[0];
      const url = path.startsWith('//') ? 'https:' + path : path;
      if (httpURL(url)) return url;
    }
  }
}

function repliesOf(value: unknown): CommentReply[] {
  if (!Array.isArray(value)) return [];
  const replies: CommentReply[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, 20)) {
    if (!isRecord(item)) continue;
    const common = fields(item, userOf(item));
    if (!common || seen.has(common.id)) continue;
    seen.add(common.id);
    const replyToAuthorName = text(item.replyToAuthorName ?? item.replyTo ?? item.replyToAuthor ?? item.reply_to);
    replies.push(replyToAuthorName ? { ...common, replyToAuthorName } : common);
  }
  return replies;
}

function commentsOf(raw: unknown[], markHot: boolean, seen: Set<string>): SongComment[] {
  const rows: SongComment[] = [];
  for (const item of raw) {
    if (seen.size >= 200) break;
    if (!isRecord(item)) continue;
    const user = userOf(item);
    const common = fields(item, user);
    if (!common || seen.has(common.id)) continue;
    seen.add(common.id);
    const avatar = avatarOf(item, user);
    const location = text(isRecord(item.ipLocation) ? item.ipLocation.location : item.ipLocation) ?? text(item.location ?? item.region);
    const badge = text(item.badge ?? item.tag ?? item.label);
    rows.push({ ...common,
      ...(avatar ? { avatarURL: avatar } : {}),
      ...(location ? { location } : {}), ...(badge ? { badge } : {}),
      isPinned: flag(item.isPinned ?? item.pinned ?? item.top),
      isHot: markHot || flag(item.isHot ?? item.hot),
      replies: repliesOf(item.replies ?? item.beReplied ?? item.children ?? item.subComments),
    });
  }
  return rows;
}

const hotKeys = ['hotComments', 'hot_comments', 'topComments', 'top_comments', 'featured'];
const mainKeys = ['comments', 'items', 'list', 'records', 'data', 'body'];
const arrayAt = (object: Dictionary, keys: string[]) => keys.map((key) => object[key]).find(Array.isArray);
const totalOf = (object: Dictionary) => count(object.total ?? object.totalCount ?? object.count);

export function parseCommentPage(data: unknown): SongCommentsPage {
  const root = isRecord(data) ? data : {};
  let object = root;
  let hot = arrayAt(root, hotKeys);
  let rows = Array.isArray(data) ? data : arrayAt(root, mainKeys);
  if (!hot && !rows) {
    for (const inner of [root.data, root.result]) {
      if (Array.isArray(inner)) { rows = inner; break; }
      if (!isRecord(inner)) continue;
      hot = arrayAt(inner, hotKeys);
      rows = arrayAt(inner, mainKeys);
      if (hot || rows || totalOf(inner) !== undefined) { object = inner; break; }
    }
  }
  const total = totalOf(object) ?? totalOf(root);
  if (!hot && !rows && total !== 0) throw new Error('Invalid comments response');
  const seen = new Set<string>();
  const hotComments = commentsOf(hot ?? [], true, seen);
  const comments = commentsOf(rows ?? [], false, seen);
  const rawCursor = object.nextCursor ?? object.cursor ?? root.nextCursor ?? root.cursor;
  const nextCursor = typeof rawCursor === 'string' && rawCursor.trim() && rawCursor.length <= 8192
    && !control.test(rawCursor) ? rawCursor : undefined;
  const hasMore = seen.size > 0 && flag(object.hasMore ?? object.more ?? object.has_more
    ?? root.hasMore ?? root.more ?? root.has_more) && (!rawCursor || !!nextCursor);
  const available = total ?? (Array.isArray(data) ? seen.size : undefined);
  return { ...(available === undefined ? {} : { total: available }), hasMore, hotComments, comments,
    ...(hasMore && nextCursor ? { nextCursor } : {}) };
}

export function mergeCommentPages(previous: SongCommentsPage, incoming: SongCommentsPage): SongCommentsPage {
  const seen = new Set([...previous.hotComments, ...previous.comments].map((item) => item.id));
  const size = seen.size;
  const fresh = (item: SongComment) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  };
  const hotComments = previous.hotComments.concat(incoming.hotComments.filter(fresh));
  const comments = previous.comments.concat(incoming.comments.filter(fresh));
  const total = incoming.total ?? previous.total;
  const hasMore = incoming.hasMore && seen.size > size
    && (!incoming.nextCursor || incoming.nextCursor !== previous.nextCursor);
  return { ...(total === undefined ? {} : { total }), hasMore, hotComments, comments,
    ...(hasMore && incoming.nextCursor ? { nextCursor: incoming.nextCursor } : {}) };
}
