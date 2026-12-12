import type { Song, SongLyrics } from '@/api/subsonic';
import type { ScrapeRelease } from './metadata/models';

const normalized = (text?: string) => (text ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function exactPlaybackRelease(song: Pick<Song, 'album' | 'albumArtist' | 'artist' | 'year'>, releases: readonly ScrapeRelease[]): ScrapeRelease | undefined {
  const title = normalized(song.album), artist = normalized(song.albumArtist || song.artist);
  if (!title || !artist || artist === 'various artists') return;
  const exact = releases.filter((release) => normalized(release.title) === title && normalized(release.artist) === artist
    && (!song.year || !release.year || song.year === release.year) && !!release.coverUrl && /^https:\/\//i.test(release.coverUrl));
  const covers = new Set(exact.map((release) => release.coverUrl));
  if (covers.size === 1) return exact[0];
  const sameYear = exact.filter((release) => song.year && release.year === song.year);
  if (new Set(sameYear.map((release) => release.coverUrl)).size === 1) return sameYear[0];
}

/** Only flag a clear duration mismatch. Intros, outros and sparse lyrics are ordinary. */
export function lyricsOverrunRecording(lyrics: SongLyrics | null | undefined, durationSec: number): boolean {
  if (!lyrics?.synced || !Number.isFinite(durationSec) || durationSec < 30) return false;
  const timed = lyrics.lines.filter((line) => line.value.trim() && Number.isFinite(line.start));
  const overrun = (durationSec + 15) * 1000;
  return timed.length >= 4 && timed.filter((line) => line.start! > overrun).length >= 2;
}
