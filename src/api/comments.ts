import { fetch } from 'expo/fetch';

import { isManualOffline } from '@/api/netGate';
import { untilAborted } from '@/api/deadline';
import {
  buildCommentRequest, parseCommentPage,
  type CommentQuery, type CommentServer, type CommentSort, type SongCommentsPage,
} from '@/lib/songComments';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_WAIT = 12_000;
const empty = (): SongCommentsPage => ({ comments: [], hotComments: [], hasMore: false });
export const commentCount = (page: SongCommentsPage) => page.comments.length + page.hotComments.length;

/** No music-server transport, cookies, redirect forwarding or URL-bearing
 * errors. A deadline must cover the body, even if the native read stalls. */
export async function fetchComments(server: CommentServer, query: CommentQuery, sort: CommentSort,
  page: number, cursor: string | undefined, signal: AbortSignal): Promise<SongCommentsPage> {
  if (isManualOffline() || signal.aborted) throw new Error('Comments unavailable');
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const abort = () => {
    controller.abort();
    void reader?.cancel().catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, MAX_WAIT);
  const read = async () => {
    const { url, headers } = buildCommentRequest(server, query, sort, page, cursor);
    const response = await fetch(url, { method: 'GET', headers, signal: controller.signal, credentials: 'omit', redirect: 'error' });
    if (response.redirected || controller.signal.aborted) throw new Error('Invalid response');
    if (response.status === 204 || response.status === 404) return empty();
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Invalid response');
    let body = '';
    if (response.body?.getReader) {
      reader = response.body.getReader();
      const decode = new TextDecoder();
      let bytes = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > MAX_BYTES) throw new Error('Oversized response');
        body += decode.decode(part.value, { stream: true });
      }
      body += decode.decode();
    } else {
      body = await response.text();
      if (new TextEncoder().encode(body).length > MAX_BYTES) throw new Error('Oversized response');
    }
    return body.trim() ? parseCommentPage(JSON.parse(body.trim())) : empty();
  };
  try {
    const result = await Promise.race([read(), untilAborted(controller.signal)]);
    if (isManualOffline() || signal.aborted || controller.signal.aborted) throw new Error('Cancelled');
    return result;
  } catch {
    throw new Error('Could not load comments');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    abort();
  }
}

export interface CommentResult { serverId: string; data: SongCommentsPage }
const cache = new Map<string, { value: CommentResult; expires: number }>();
export function clearCommentCache() { cache.clear(); }

/** Only successful first pages live in memory. An explicit provider choice
 * never falls through to another service, and later pages keep this server. */
export async function firstCommentPage(
  key: string, servers: CommentServer[], query: CommentQuery, sort: CommentSort,
  signal: AbortSignal, refresh: boolean,
): Promise<CommentResult | undefined> {
  if (signal.aborted || isManualOffline()) throw new Error('Comments unavailable');
  const saved = cache.get(key);
  if (!refresh && saved && saved.expires > Date.now() &&
    servers.some(s => s.enabled && s.id === saved.value.serverId)) {
    cache.delete(key); cache.set(key, saved);
    return saved.value;
  }
  let emptyResponse = false;
  for (const server of servers) {
    if (!server.enabled) continue;
    if (signal.aborted || isManualOffline()) throw new Error('Comments unavailable');
    try {
      const data = await fetchComments(server, query, sort, 1, undefined, signal);
      if (signal.aborted) break;
      if (!commentCount(data)) { emptyResponse = true; continue; }
      const value = { serverId: server.id, data };
      cache.delete(key);
      cache.set(key, { value, expires: Date.now() + 600_000 });
      if (cache.size > 24) cache.delete(cache.keys().next().value!);
      return value;
    } catch {
      if (signal.aborted) break;
    }
  }
  if (!signal.aborted && emptyResponse) { cache.delete(key); return; }
  throw new Error('Comments unavailable');
}
