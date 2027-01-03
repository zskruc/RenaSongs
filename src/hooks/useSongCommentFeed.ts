import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { commentCount, fetchComments, firstCommentPage } from '@/api/comments';
import { useDisplaySong } from '@/hooks/useLocalMetadata';
import { hashKey } from '@/lib/hashKey';
import { mergeCommentPages, type CommentReply, type CommentSort, type SongComment, type SongCommentsPage } from '@/lib/songComments';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { currentSong, usePlayerStore } from '@/store/player';
import {
  canShowComments, closeComments, commentQuery, hydrateComments, moderateComment,
  useCommentTarget, useSongComments,
} from '@/store/songComments';

const MAX_COMMENTS = 500;
interface Feed {
  key: string;
  serverId?: string;
  data?: SongCommentsPage;
  page: number;
  stoppedAtLimit?: boolean;
  status?: 'first' | 'refresh' | 'paging';
  error?: 'request' | 'next' | 'noMatch' | 'unavailable';
}
const cap = (data: SongCommentsPage) => {
  const count = commentCount(data);
  const stoppedAtLimit = count > MAX_COMMENTS || count === MAX_COMMENTS && data.hasMore;
  return { stoppedAtLimit, data: stoppedAtLimit ? {
    ...data, hotComments: data.hotComments.slice(0, MAX_COMMENTS),
    comments: data.comments.slice(0, Math.max(0, MAX_COMMENTS - data.hotComments.length)), hasMore: false,
  } : data };
};

function authorKey(serverId: string, item: SongComment | CommentReply) {
  return hashKey(JSON.stringify([serverId, item.authorID ? 'uid' : 'name', item.authorID || item.authorName]));
}
function hiddenKey(serverId: string, id: string) { return hashKey(JSON.stringify([serverId, id])); }

export function useSongCommentFeed() {
  const { session } = useLocalSearchParams<{ session: string }>();
  const target = useCommentTarget();
  const scope = useAuthStore(profileScopeId);
  const offline = useAuthStore(s => s.offline && !s.autoOffline);
  const focused = useIsFocused();
  const playing = usePlayerStore(s => target?.follow ? currentSong(s) : undefined);
  const source = target && target.scope === scope && String(target.serial) === session
    ? target.follow ? playing : target.song : undefined;
  const song = useDisplaySong(source ?? undefined);
  const valid = canShowComments(song);
  const config = useSongComments();
  const [sort, setSort] = useState<CommentSort>('hot');
  const [preference, selectServer] = useState<string>();
  const selectedId = config.servers.find(s => s.enabled && s.id === preference)?.id;
  const candidates = useMemo(() => config.servers.filter(s => s.enabled && (!selectedId || s.id === selectedId)),
    [config.servers, selectedId]);
  const query = useMemo(() => song && commentQuery(song), [song]);
  const key = JSON.stringify([scope, config.revision, song?.id, query, sort, selectedId]);
  const ready = !!query && valid && config.hydrated && !config.error && scope === config.scope && !!candidates.length;
  const [view, setView] = useState<Feed>();
  const live = view?.key === key ? view : undefined;
  const request = useRef<AbortController | null>(null);
  const successful = useRef<Feed | undefined>(undefined);

  useEffect(() => {
    void hydrateComments();
  }, [scope]);
  useEffect(() => () => closeComments(session), [session]);

  const load = useCallback(async (mode: 'first' | 'refresh' | 'paging') => {
    if (!ready || !query || offline || !focused || scope !== profileScopeId() ||
        useSongComments.getState().revision !== config.revision) return;
    const previous = successful.current?.key === key ? successful.current : undefined;
    if (mode === 'first' && previous) {
      // A blur may have interrupted pull-to-refresh or pagination. Restore
      // the last completed page without leaving a stale spinner in the UI.
      setView(previous);
      return;
    }
    if (mode === 'paging' && (!previous?.data?.hasMore || request.current)) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const current = () => !controller.signal.aborted && request.current === controller &&
      profileScopeId() === scope && config.revision === useSongComments.getState().revision;
    const base = previous ?? { key, page: 0 };
    setView({ ...base, status: mode });
    try {
      let next: Feed;
      if (mode === 'paging' && previous?.data) {
        const server = candidates.find(s => s.id === previous.serverId);
        if (!server) throw new Error('Comments service changed');
        const page = previous.page + 1;
        const more = await fetchComments(server, query, sort, page, previous.data.nextCursor, controller.signal);
        next = { key, page, serverId: server.id, ...cap(mergeCommentPages(previous.data, more)) };
      } else {
        const first = await firstCommentPage(key, candidates, query, sort, controller.signal, mode === 'refresh');
        next = first ? { key, page: 1, serverId: first.serverId, ...cap(first.data) }
          : { key, page: 0, error: 'noMatch' };
      }
      if (!current()) return;
      successful.current = next;
      setView(next);
    } catch {
      if (current()) setView({ ...base, error: mode === 'paging' ? 'next' : 'request' });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [candidates, config.revision, focused, key, offline, query, ready, scope, sort]);

  useEffect(() => {
    void load('first');
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);

  const server = candidates.find(s => s.id === live?.serverId);
  const serverId = server?.id;
  const pageData = live?.data;
  const data = useMemo(() => {
    if (!serverId || !pageData) return;
    const hidden = new Set(config.hidden), blocked = new Set(config.blocked);
    const filter = (items: SongComment[]) => items
      .filter(item => !hidden.has(hiddenKey(serverId, item.id)) && !blocked.has(authorKey(serverId, item)))
      .map(item => item.replies.length ? { ...item, replies: item.replies.filter(r => !blocked.has(authorKey(serverId, r))) } : item);
    const hot = filter(pageData.hotComments), regular = filter(pageData.comments);
    if (sort === 'latest') return { ...pageData, hotComments: [], comments: regular.length ? regular : hot };
    return { ...pageData, hotComments: hot, comments: regular };
  }, [config.hidden, config.blocked, pageData, serverId, sort]);
  function moderate(kind: 'hidden' | 'blocked', item: SongComment | CommentReply) {
    if (!serverId || profileScopeId() !== scope || config.revision !== useSongComments.getState().revision)
      return Promise.reject(new Error('Comments service changed'));
    return moderateComment(kind, kind === 'blocked' ? authorKey(serverId, item) : hiddenKey(serverId, item.id));
  }
  return {
    song, fromPlayer: !!source && !!target?.follow, offline, sort, setSort, selectServer, selectedId, data,
    server: server && { id: server.id, name: server.name },
    error: !valid ? 'unavailable' as const : live?.error,
    loading: ready && !offline && (!live || live.status === 'first'),
    refreshing: live?.status === 'refresh', paging: live?.status === 'paging',
    stoppedAtLimit: live?.stoppedAtLimit,
    refresh: () => { void load('refresh'); }, loadMore: () => { void load('paging'); },
    hide: (item: SongComment) => moderate('hidden', item),
    block: (item: SongComment | CommentReply) => moderate('blocked', item),
  };
}
