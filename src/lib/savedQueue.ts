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
  session: ListeningSession;
  currentSong: SavedListeningSong;
  songCount: number;
}

export function savedQueueWindow(length: number, index: number): number {
  return Math.max(0, Math.min(index - Math.floor(SAVED_QUEUE_WINDOW / 2), length - SAVED_QUEUE_WINDOW));
}

export function savedQueueSnapshot(state: {
  queue: readonly Song[]; index: number; positionSec: number; space: ListeningSpace;
  shuffle: boolean; repeat: ListeningSession['repeat']; speed: number; queueDealt: boolean;
  source: string | null; sourceHref: string | null;
}): SavedQueueSnapshot | undefined {
  const currentSong = savedListeningSong(state.queue[state.index]);
  if (!currentSong) return;
  const start = savedQueueWindow(state.queue.length, state.index);
  const songs: SavedListeningSong[] = [];
  let index = -1;
  state.queue.slice(start, start + SAVED_QUEUE_WINDOW).forEach((song, offset) => {
    const saved = savedListeningSong(song);
    if (!saved) return;
    if (start + offset === state.index) index = songs.length;
    songs.push(saved);
  });
  if (index < 0) return;
  return { currentSong, songCount: songs.length, session: {
    songs, index, space: state.space,
    position: state.space === 'radio' ? 0 : Math.max(0, Math.min(604800, state.positionSec || 0)),
    shuffle: state.shuffle, repeat: state.repeat, speed: state.speed, queueDealt: state.queueDealt,
    ...(state.source ? { source: state.source.trim().slice(0, 500) } : {}),
    ...(state.sourceHref && /^\/[a-zA-Z0-9_/?=&.%:-]{0,240}$/.test(state.sourceHref) ? { href: state.sourceHref } : {}),
    savedAt: Date.now(),
  } };
}
