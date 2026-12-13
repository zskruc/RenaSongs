/** Uses the same source-selection rule as playback; metadata is not a DAC measurement. */
import type { Song } from '@/api/subsonic';
import { audioQualityDetails, transcodeTarget } from '@/lib/audioQuality';
import { useAuthStore } from '@/store/auth';
import { useDownloads } from '@/store/downloads';
import { localSourceFor } from '@/store/player';
import { useNetworkType } from '@/store/networkType';
import { useSettings } from '@/store/settings';
import { useSongCache } from '@/store/songCache';

export function usePlaybackQuality(song: Song) {
  // Streaming quality depends on the current network (Wi-Fi or mobile data).
  const cellular = useNetworkType((s) => s.cellular);
  const maxBitRate = useSettings((s) => (cellular ? s.maxBitRateCellular : s.maxBitRate));
  const streamFormat = useSettings((s) => (cellular ? s.streamFormatCellular : s.streamFormat));
  const losslessOnly = useSettings((s) => s.streamLosslessOnly);
  const target = transcodeTarget(song, maxBitRate, streamFormat, losslessOnly);
  const dlUri = useDownloads((s) => s.files[song.id]);
  const dlBitRate = useDownloads((s) => s.dlBitRates[song.id]);
  const cached = useSongCache((s) => s.entries[song.id]);
  // Subscribed so the badge follows them; the rule that reads them belongs to
  // the player, and being downloaded no longer means being played from disk
  // (#108). Saying "128 kbps copy" while streaming the original is the kind of
  // lie this badge exists to prevent.
  useSettings((s) => s.preferDownloads);
  useAuthStore((s) => s.offline);
  const source = localSourceFor(song);
  // The cache's copy is only the one playing when the player picked it.
  const fromCache = !!cached && source === cached.uri;
  // A server item restored offline can already carry the local path.
  const fromDownload = !!dlUri && source === dlUri;
  const details = audioQualityDetails(
    song,
    target.bitRate,
    fromDownload || fromCache ? source : undefined,
    fromCache ? cached.bitRate : dlBitRate,
    target.format,
  );
  return { ...details, source: fromDownload ? 'download' as const : fromCache ? 'cache' as const : song.localUri ? 'local' as const : 'stream' as const };
}
