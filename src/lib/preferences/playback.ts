/**
 * 0 = original quality (no transcoding); the rest is bitrate in kbps.
 *
 * `Original` is the only label that is a word rather than a number, so it is
 * the only one that needs translating; it stays in English here because that is
 * the translation key, and the screens run it through `t()`.
 */
export const BITRATE_OPTIONS = [
  { label: 'Original', value: 0 },
  { label: '320 kbps', value: 320 },
  { label: '256 kbps', value: 256 },
  { label: '192 kbps', value: 192 },
  { label: '160 kbps', value: 160 },
  { label: '128 kbps', value: 128 },
  { label: '96 kbps', value: 96 },
  { label: '64 kbps', value: 64 },
] as const;

/**
 * How many songs may be downloading at once. Three was what the app did before
 * anybody could choose, and on a small server transcoding each one it was too
 * much; two still overlaps one transfer with the next.
 */
export const DOWNLOAD_CONCURRENCY_OPTIONS = Array.from({ length: 20 }, (_, index) => index + 1);
export function normalizeDownloadConcurrency(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.min(20, Math.round(value))) : 2;
}

/**
 * Codec to request for transcoding (Subsonic `format` parameter).
 * '' = the server's default transcoder (MP3 on Navidrome). Only relevant
 * when a bitrate is selected (with "Original" the raw file is served).
 */
export type TranscodeFormat = '' | 'mp3' | 'opus' | 'aac';

/** Codec selector options. Codec labels are proper names; the "default" one
 *  is translated on each screen with `t('Server default')`. */
export const TRANSCODE_FORMATS: TranscodeFormat[] = ['', 'mp3', 'opus', 'aac'];

/** Size limits offered for the cache of played songs, in GB (#180). */
export const SONG_CACHE_LIMITS_GB = [1, 2, 4, 8, 16, 32, 64];

/** Ceilings for the two scrobble rules, so the sliders and the stored values
 *  agree on what is a number somebody could have meant. */
export const SCROBBLE_SECONDS_MAX = 600;

/** What both services call a listen, and what the app did when that was the
 *  only thing it could do. Named because three places have to agree on them:
 *  the defaults, what a stored file falls back to, and the button that puts
 *  them back. */
export const SCROBBLE_PERCENT_DEFAULT = 50;
export const SCROBBLE_SECONDS_DEFAULT = 240;

/**
 * How far into a song a listen counts, in seconds, or null for "never".
 *
 * Two rules, either of which can be off (0), and the earlier one wins: a share
 * of the song, which needs a duration to mean anything, and a flat time, which
 * does not. Off, or on with a duration nobody knows, a rule simply does not
 * apply; with neither applying there is nothing to cross and the song is not
 * scrobbled at all.
 *
 * The defaults (50% and 4 minutes) are what Last.fm and ListenBrainz call a
 * listen, and they are only defaults: neither service can check the rule from
 * its side, since what reaches them is the scrobble and never the position it
 * was sent at, so what this returns is the whole of what decides (#126).
 */
export function scrobbleThresholdSec(
  durationSec: number,
  percent: number,
  seconds: number,
): number | null {
  const rules: number[] = [];
  if (percent > 0 && durationSec > 0) rules.push((durationSec * percent) / 100);
  if (seconds > 0) rules.push(seconds);
  return rules.length ? Math.min(...rules) : null;
}

/**
 * Volume normalization using ReplayGain tags from files.
 * `auto` = Spotify style: per album when listening to a full album (preserves
 * its internal dynamics) and per track in playlists/shuffle.
 */
export type ReplayGainMode = 'off' | 'auto' | 'track' | 'album';

/**
 * How far the ReplayGain pre-amp reaches, in dB either way. ReplayGain aims at
 * -18 LUFS and other players (Spotify and company) at -14, so whoever normalizes
 * ends up quieter than everything else on the phone; the pre-amp buys that
 * difference back. Ten dB is well past the four or five anyone actually needs
 * and short of the range where a slip leaves the music unusable.
 */
export const REPLAY_GAIN_PREAMP_LIMIT = 10;

/** Pre-amp inside its range, in tenths of a dB (the finest the pad moves). */
export function clampReplayGainPreamp(db: number): number {
  if (!Number.isFinite(db)) return 0;
  const step = Math.round(db * 10) / 10;
  return Math.min(Math.max(step, -REPLAY_GAIN_PREAMP_LIMIT), REPLAY_GAIN_PREAMP_LIMIT);
}
