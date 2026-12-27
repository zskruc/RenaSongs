import { resolveRadioStream } from '@/api/jellyfin';
import type { RadioStation, Song, SubsonicAuth } from '@/api/subsonic';

/** Resolve a tuner on demand without opening all stations when loading a list. */
export async function resolveStationPlayback(
  station: RadioStation & { imageUrl?: string },
  auth: SubsonicAuth | null,
): Promise<Song | null> {
  const url = station.streamUrl || (auth?.serverType === 'jellyfin' && await resolveRadioStream(auth, station.id));
  if (!url) return null;
  return { id: station.id, title: station.name, url, coverArt: station.imageUrl ?? station.coverArt };
}
