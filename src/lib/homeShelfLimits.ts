import { SAVED_QUEUE_LIMIT } from './savedQueue';
import { ARTIST_RADIO_LIMIT } from './artistRadio';

export const NEXT_PODCAST_EPISODE_LIMIT = 10;

export function maximumHomeShelfItems(section: string): number {
  if (section === 'savedQueues') return SAVED_QUEUE_LIMIT;
  if (section === 'nextPodcastEpisode') return NEXT_PODCAST_EPISODE_LIMIT;
  if (section === 'artistRadios') return ARTIST_RADIO_LIMIT;
  return 50;
}

export function homeShelfItemLimit(section: string, limit?: unknown): number {
  const value = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : 20;
  return Math.max(3, Math.min(maximumHomeShelfItems(section), value));
}
