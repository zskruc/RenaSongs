import type { Song } from '@/api/subsonic';
import type { ScrapeOperation } from '@/lib/metadata/models';

export type PlatformTrack = Pick<Song, 'title' | 'artist' | 'album' | 'duration'>;

function term(track: PlatformTrack): string {
  return [track.title?.trim(), track.artist?.trim()].filter(Boolean).join(' ').slice(0, 300);
}

function storeRegion(locale: string): string {
  const region = /-([A-Z]{2})(?:-|$)/.exec(locale)?.[1];
  if (region) return region.toLowerCase();
  return ({ ja: 'jp', de: 'de', it: 'it', es: 'es', sv: 'se', ca: 'es', cs: 'cz', pl: 'pl', uk: 'ua', ru: 'ru', ro: 'ro' } as Record<string, string>)[locale] ?? 'us';
}

export function musicPlatformLinks(track: PlatformTrack, locale: string) {
  const query = encodeURIComponent(term(track));
  return [
    { name: 'Apple Music', url: `https://music.apple.com/${storeRegion(locale)}/search?term=${query}` },
    { name: 'YouTube Music', url: `https://music.youtube.com/search?q=${query}` },
    { name: 'Spotify', url: `https://open.spotify.com/search/${query}` },
    { name: 'Deezer', url: `https://www.deezer.com/search/${query}` },
    { name: 'NetEase Cloud Music', url: `https://music.163.com/#/search/m/?s=${query}&type=1` },
    { name: 'QQ Music', url: `https://y.qq.com/n/ryqq/search?w=${query}` },
  ] as const;
}

function identity(value: unknown): string {
  return typeof value === 'string'
    ? value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()
    : '';
}

/** Match the recording before presenting a direct link. A search link is safer
 * when duration or album distinguishes multiple catalog results. */
export function matchingAppleMusicUrl(results: unknown, track: PlatformTrack, locale: string): string | undefined {
  const title = identity(track.title), artist = identity(track.artist), album = identity(track.album);
  if (!title || !artist || !Array.isArray(results)) return;
  const duration = Number.isFinite(track.duration) && track.duration! > 0 ? track.duration : undefined;
  const candidates = new Map<number, { albumId: number; score: number }>();
  for (const raw of results.slice(0, 25)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>, id = item.trackId, albumId = item.collectionId;
    if (item.kind !== 'song' || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 ||
      typeof albumId !== 'number' || !Number.isSafeInteger(albumId) || albumId <= 0 ||
      identity(item.trackName) !== title || identity(item.artistName) !== artist) continue;
    const seconds = typeof item.trackTimeMillis === 'number' && item.trackTimeMillis > 0 ? item.trackTimeMillis / 1000 : undefined;
    const distance = duration !== undefined && seconds !== undefined ? Math.abs(duration - seconds) : undefined;
    if (distance !== undefined && distance > Math.max(4, Math.min(7, duration! * 0.025))) continue;
    const albumMatches = !!album && identity(item.collectionName) === album;
    if (distance === undefined && !albumMatches) continue;
    candidates.set(id, { albumId, score: (albumMatches ? 10 : 0) + (distance !== undefined ? 4 - Math.min(4, distance) : 0) });
  }
  const [first, second] = [...candidates].sort((a, b) => b[1].score - a[1].score);
  if (!first || (second && first[1].score - second[1].score < 1)) return;
  return `https://music.apple.com/${storeRegion(locale)}/album/${first[1].albumId}?i=${first[0]}`;
}

export async function resolveAppleMusicLink(track: PlatformTrack, locale: string, operation: ScrapeOperation): Promise<string | undefined> {
  if (!identity(track.title) || !identity(track.artist)) return;
  const params = new URLSearchParams({ term: term(track), entity: 'song', media: 'music', country: storeRegion(locale), limit: '25' });
  const { metadataJson } = await import('@/lib/metadata/request');
  const response = await metadataJson<{ results?: unknown }>('itunes', `https://itunes.apple.com/search?${params}`, operation,
    { timeoutMs: 2000, maxBytes: 512 * 1024 });
  return matchingAppleMusicUrl(response?.results, track, locale);
}
