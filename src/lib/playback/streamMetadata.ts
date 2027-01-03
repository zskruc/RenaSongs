import type { StreamInfo } from './types';

/**
 * ICY carries a single line, and what everyone puts in it is "Artist - Title".
 * It is a habit rather than a rule, so a stream that fills the artist in on its
 * own is believed over the split. Nothing to show gives null.
 */
export function parseStreamInfo(info: { title?: string; artist?: string }): StreamInfo | null {
  const raw = info.title?.trim();
  if (!raw) return null;
  const artist = info.artist?.trim();
  if (artist) return { title: raw, artist };
  const sep = raw.indexOf(' - ');
  if (sep <= 0) return { title: raw };
  return { title: raw.slice(sep + 3).trim(), artist: raw.slice(0, sep).trim() };
}
