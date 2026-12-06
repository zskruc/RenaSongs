import type { Song } from '@/api/subsonic';
import { savedListeningSong, type ListeningSession, type ListeningSpace, type SavedListeningSong } from './listeningTools';

export const SAVED_QUEUE_LIMIT = 10;
export const SAVED_QUEUE_WINDOW = 500;

export interface SavedQueueEntry {
  id: string;
  name: string | null;
  savedAt: number;
  songCount: number;
  currentSong: SavedListeningSong;
  positionSec: number;
}

export interface SavedQueueSnapshot {
  session: SavedQueueSession;
  currentSong: SavedListeningSong;
  songCount: number;
}

type TrackOrigin = 'mix' | 'queued' | null;

/** History can keep queue provenance without adding it to portable listening backups. */
export interface SavedQueueSession extends ListeningSession {
  trackOrigins?: TrackOrigin[];
  nextCount?: number;
  radioMode?: true;
  radioSeed?: SavedListeningSong;
}

/** A seed is catalogue metadata. Its stream or file URI never becomes a source after restore. */
function savedMixSeed(value: unknown): SavedListeningSong | undefined {
  const song = savedListeningSong(value);
  if (!song || song.podcastChannelId || /^(?:[a-z][a-z\d+.-]*:\/|\/)/i.test(song.id)) return;
  return song;
}

export function queueMixSeed(queue: readonly Song[], index: number, leadingSeed?: Song | null): Song | null {
  if (!queue[index]?.fromMix) return null;
  let i = index;
  while (i > 0 && (queue[i - 1]?.fromMix || queue[i - 1]?.queued)) i--;
  return queue[i - 1] ?? leadingSeed ?? null;
}

/** Optional fields in older or malformed rows do not change the base session or playback source. */
export function readSavedQueueContext(raw: Record<string, unknown>, session: ListeningSession): SavedQueueSession {
  const origins: unknown = raw.trackOrigins;
  const trackOrigins = Array.isArray(origins) && origins.length === session.songs.length
    && origins.every((mark) => mark === null || mark === 'mix' || mark === 'queued')
    ? origins as TrackOrigin[] : undefined;
  const count = raw.nextCount;
  const nextCount = typeof count === 'number' && Number.isInteger(count)
    && count > 0 && count <= session.songs.length - session.index - 1 ? count : undefined;
  const music = session.space === 'music' || session.space === 'audiobook';
  const radioSeed = music ? savedMixSeed(raw.radioSeed) : undefined;
  return { ...session,
    ...(trackOrigins ? { trackOrigins } : {}), ...(nextCount ? { nextCount } : {}),
    ...(radioSeed ? { radioSeed } : {}), ...(radioSeed && raw.radioMode === true ? { radioMode: true } : {}),
  };
}

export function savedQueueWindow(length: number, index: number): number {
  return Math.max(0, Math.min(index - Math.floor(SAVED_QUEUE_WINDOW / 2), length - SAVED_QUEUE_WINDOW));
}

export function savedQueueSnapshot(state: {
  queue: readonly Song[]; index: number; positionSec: number; space: ListeningSpace;
  shuffle: boolean; repeat: ListeningSession['repeat']; speed: number; queueDealt: boolean;
  source: string | null; sourceHref: string | null;
  queuedCount?: number; radioMode?: boolean; radioSeed?: Song | null;
}): SavedQueueSnapshot | undefined {
  const currentSong = savedListeningSong(state.queue[state.index]);
  if (!currentSong) return;
  const start = savedQueueWindow(state.queue.length, state.index);
  const songs: SavedListeningSong[] = [];
  const trackOrigins: TrackOrigin[] = [];
  let index = -1;
  let firstMix = -1;
  let nextCount = 0;
  state.queue.slice(start, start + SAVED_QUEUE_WINDOW).forEach((song, offset) => {
    const saved = savedListeningSong(song);
    if (!saved) return;
    const original = start + offset;
    if (original === state.index) index = songs.length;
    else if (original > state.index && original <= state.index + (state.queuedCount ?? 0)) nextCount++;
    if (song.fromMix && firstMix < 0) firstMix = original;
    songs.push(saved);
    trackOrigins.push(song.queued ? 'queued' : song.fromMix ? 'mix' : null);
  });
  if (index < 0) return;
  const music = state.space === 'music' || state.space === 'audiobook';
  const seed = state.radioMode ? state.radioSeed : queueMixSeed(state.queue, firstMix, state.radioSeed);
  const radioSeed = music ? savedMixSeed(seed) : undefined;
  return { currentSong, songCount: songs.length, session: {
    songs, index, space: state.space,
    position: state.space === 'radio' ? 0 : Math.max(0, Math.min(604800, state.positionSec || 0)),
    shuffle: state.shuffle, repeat: state.repeat, speed: state.speed, queueDealt: state.queueDealt,
    ...(state.source ? { source: state.source.trim().slice(0, 500) } : {}),
    ...(state.sourceHref && /^\/[a-zA-Z0-9_/?=&.%:-]{0,240}$/.test(state.sourceHref) ? { href: state.sourceHref } : {}),
    ...(trackOrigins.some(Boolean) ? { trackOrigins } : {}),
    ...(nextCount ? { nextCount } : {}),
    ...(radioSeed ? { radioSeed } : {}),
    ...(radioSeed && state.radioMode ? { radioMode: true } : {}),
    savedAt: Date.now(),
  } };
}
