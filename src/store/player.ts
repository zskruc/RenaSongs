import { cueDeletionBlocked } from '@/lib/cueDeletionLease';
import { frozenLoudnessGain, prepareLoudnessSnapshot, maybeAnalyzeMissingLoudness } from '@/lib/loudnessTools';
import { useRepeatSection, validRepeatSection } from './repeatRange';
/**
 * Playback state and control over expo-audio.
 *
 * The queue lives here, in JS. Two `AudioPlayer` instances alternate: the
 * active one plays and owns the notification, the other is the reserve a
 * crossfade starts the next track on.
 *
 * Auto-advance has three paths and each leaves the others nothing to do:
 * gapless (queued in the player, reported by `trackTransition`), crossfade (on
 * the reserve player), and `didJustFinish` when neither applies.
 *
 * One MediaSession on purpose: Android Auto needs it (see `modules/car-auto`),
 * and it uses its own `JsProxyPlayer`, not this player.
 */
import {
  createAudioPlayer,
  setAudioModeAsync,
  setIsAudioActiveAsync,
  type AudioMetadata,
  type AudioPlayer,
  type AudioSource,
  type AudioStatus,
} from 'expo-audio';
import { fetch as expoFetch } from 'expo/fetch';
import * as Network from 'expo-network';
import { AppState, Platform } from 'react-native';
import { create } from 'zustand';

import {
  getAlbum,
  getArtist,
  getArtistInfo,
  getPlayQueue,
  getTopSongs,
  reportPlayback,
  savePlayQueue,
  scrobble,
  streamUrl,
  SubsonicRequestError,
  supportsPlaybackReport,
  supportsTranscodeOffset,
  type Album,
  type PlaybackState,
  type Song,
  type SubsonicAuth,
} from '@/api/backend';
import { CLIENT_NAME } from '@/api/subsonic';
import { followsOnAlbum } from '@/lib/albumOrder';
import { unshuffleQueue } from '@/lib/unshuffleQueue';
import { currentContentClassifier, getSongContentKind, isSpokenContent } from '@/lib/currentContentKind';
import { MUSIC_PLAYBACK_SPEEDS, spokenPlaybackKey } from '@/lib/spokenPlayback';
import { CACHED_COVER, COVER, coverArtUrl, filterSuggestedSongs, getSimilarSongsForProfile, getRandomSongs, markUnplayableOffline } from '@/api/data';
import { prefetchLyrics } from '@/hooks/useLyrics';
import { tg } from '@/i18n';
import { transcodeTarget } from '@/lib/audioQuality';
import {
  BACKGROUND_RETRY_FIRST_MS,
  BACKGROUND_RETRY_MS,
  RADIO_RECONNECT_DELAYS,
  PlaybackOutage,
  isLiveRadio,
  playbackIsRunning,
  retryableRadioError,
  type PlaybackRecoveryTicket,
} from '@/lib/backgroundPlayback';
import { isManualOffline } from '@/api/netGate';
import { favoriteLabel, favoriteState, onFavoritesChange, toggleFavorite } from '@/lib/remoteFavorite';
import { MAX_UNTAGGED_RADIO_TRACKS, musicGenreTags, radioTrackAffinity } from '@/lib/musicAffinity';
import type { Remap } from '@/lib/navidromeRemap';
import { remapSong } from '@/lib/navidromeRemap';
import { noteOwnReport } from '@/lib/ownReports';
import { beat, bump, note, setExpectedPlaybackBeatInterval, timed } from '@/lib/perfLog';
import { plausibleDuration } from '@/lib/playbackDuration';
import { captureSnapshot, restoreSnapshot, type PlayerSnapshot } from '@/lib/playerSnapshot';
import { queryClient } from '@/lib/query';
import {
  appendEnd,
  dealt,
  handAdded,
  insertNext,
  moveIn,
  nextPlayable,
  previousPlayable,
  queuedAfterMove,
  removeFrom,
  restoreRemoved,
  resumableAt,
  shuffleOn,
  songOver,
  unmarked,
  type RepeatMode,
} from '@/lib/queue';
import { primaryUrl } from '@/lib/serverUrls';
import { deleteItem, getItem, setItemStrict } from '@/lib/storage';
import {
  clearPlaybackCheckpoint, newPlaybackQueueGeneration, playbackCheckpointIdentity,
  readPlaybackCheckpoint, writePlaybackCheckpoint, type PlaybackCheckpointIdentity,
} from '@/lib/playbackCheckpoint';
import { StreamWarming } from '@/lib/streamWarming';
import { playbackLoadGate } from '@/lib/playbackLoadGate';
import { AudiobookProgressTracker, type AudiobookSample } from '@/lib/audiobookTracking';
import { audiobookProfileScope, isAudiobookTrack, useAlbumProgress } from './albumProgress';
import { ownsPodcastProgress, podcastProgressVersion, readPodcastResume, writePodcastProgress } from '@/lib/podcastProgress';
import { getPodcastPreferences, usePodcastPreferences } from './podcastPreferences';
import { podcastStartPosition, podcastOutroReached } from '@/lib/podcastPlaybackPolicy';
import { podcastFile, usePodcastDownloads } from './podcastDownloads';
import { profileScopeId, useAuthStore } from './auth';
import { getShuffleMode } from './shufflePreferences';
import { shuffleByRecentListening, spreadShuffleGroups, weightedShuffle } from '@/lib/weightedShuffle';
import { savedShuffleTransitions, shuffleAfterManualTracks, trackTransitionKey, validTrackTransition, type TrackTransition } from '@/lib/trackTransition';
import { savedListeningSong, sessionSpace, shuffleLinkedGroups, expandShuffleLinks, type ListeningSession, type ListeningSpace, type LocalChapter } from '@/lib/listeningTools';
import { chapterEnd, chapterStopReached, type ChapterStop } from '@/lib/localChapters';
import { checkpointListeningSession, currentListeningSource, listeningSourceKey, mutateListeningSource, useListeningTools } from './listeningTools';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { queueMixSeed, savedQueueSnapshot } from '@/lib/savedQueue';
import { readSavedQueue, savedQueueScope, writeSavedQueue, writeSavedQueuePosition } from './savedQueues';
import { prepareListeningSession } from '@/lib/listeningSessionPlayback';
import { SilenceTrimSession } from '@/lib/silenceTrim';
import { prefetchSilenceBounds, useSilenceTrim } from './silenceTrim';
import { checkAutoUrlNow } from './autoUrl';
import { castSetState, castSetVolumeLevel, castUpdate, initCastMedia } from './castMedia';
import { useDownloads } from './downloads';
import { setSpeechEnhancement, useEqualizer } from './equalizer';
import {
  initJukebox,
  isJukeboxActive,
  jukeboxDisconnect,
  jukeboxLoad,
  jukeboxPause,
  jukeboxPlay,
  jukeboxSeek,
  jukeboxSetVolume,
  jukeboxSyncUpcoming,
} from './jukebox';
import { useLastPlayed } from './lastPlayed';
import { offLocalNetwork, useNetworkType } from './networkType';
import { useOfflineQueue } from './offlineQueue';
import { ownedPlayCounts, usePlayCounts } from './playCounts';
import { playHistoryMatchesProfile, usePlayHistory } from './playHistory';
import { isDislikedSong, markEarlySkip, recentSkips, scopedPlaybackAdaptations, usePlaybackAdaptations } from './playbackAdaptations';
import { scrobbleThresholdSec, useSettings, type TranscodeFormat } from './settings';
import { cachedUri, useSongCache } from './songCache';
import { useToast } from './toast';
import {
  initUpnp,
  isUpnpConnected,
  upnpDisconnect,
  upnpPause,
  upnpPlay,
  upnpSeek,
  upnpSetCrossfade,
  upnpSetSleepTimer,
  upnpSetVolume,
  useUpnp,
  type RemoteEvents,
} from './upnp';
import {
  loadUpnpRemoteTrack,
  resetUpnpRemoteSyncState,
  syncUpnpRemoteQueue,
} from './upnpRemoteSync';

export type { RepeatMode };

/**
 * Sentinel for origins that must be translated on the fly (they are not real
 * album/playlist names). The player header resolves them with i18n.
 */
export const SOURCE_FAVORITES = '@@favorites';
export const SOURCE_HISTORY = '@@history';

let sleepTimeout: ReturnType<typeof setTimeout> | null = null;
let listeningQueueScope: string | null = null;
let listeningSaveTimer: ReturnType<typeof setTimeout> | null = null;
let chapterStoppedLoad = -1;
let listeningIntent = 0;
let activeSourceGeneration = 0;
let finishedSourceGeneration = -1;
let queueNeedsSource: string | undefined;
let listeningCheckpointEnabled = false, lastListeningCheckpoint = 0;
export function playbackIntentVersion(): number { return listeningIntent; }

/**
 * Expiry of the sleep timer, or null. In the store because the screen says how
 * much is left, and because `onStatus` checks it: Android freezes JS timers
 * with the screen off, which is exactly when a sleep timer runs.
 */
function sleepDeadline(): number | null {
  return usePlayerStore.getState().sleepEndsAt;
}

// ── Sleep timer fade-out ────────────────────────────────────────────────────
// The only moment this timer exists is while you are
// falling asleep, and cutting the music abruptly right then can wake you up — the
// opposite of what was asked. So the last few seconds fade
// down. The fade FINISHES at expiry, not starts then: "stop in 30
// minutes" means at 30 minutes there is silence.

const SLEEP_FADE_MS = 30_000;

let sleepFadeTimeout: ReturnType<typeof setTimeout> | null = null;
let sleepFadeTimer: ReturnType<typeof setInterval> | null = null;

/** Cuts the sleep fade in progress, if any. Volume is restored by whoever
 *  calls (`cutCrossfade`, which is the path all interventions go through). */
function clearSleepFade() {
  if (sleepFadeTimeout) clearTimeout(sleepFadeTimeout);
  sleepFadeTimeout = null;
  if (sleepFadeTimer) clearInterval(sleepFadeTimer);
  sleepFadeTimer = null;
}

/**
 * Lowers the volume to zero in `ms`. Does not capture the player or its volume:
 * reads them on each tick and applies the fade as a factor on `effectiveVolume`.
 * This way it still holds if the track changes midway (ReplayGain is per song)
 * and the new one doesn't start at full volume.
 */
function startSleepFade(ms: number) {
  if (remoteKind()) return; // the remote device's volume is not ours
  clearSleepFade();
  const t0 = Date.now();
  sleepFadeTimer = setInterval(() => {
    const x = Math.min(1, (Date.now() - t0) / ms);
    const p = activePlayer();
    if (p) {
      try {
        p.volume = effectiveVolume(currentSong(usePlayerStore.getState())) * (1 - x);
      } catch {
        // ignore
      }
    }
    if (x >= 1) clearSleepFade();
  }, 100);
}

/** Schedules the fade to finish right at expiry. */
function armSleepFade(msLeft: number) {
  clearSleepFade();
  const fadeMs = Math.min(SLEEP_FADE_MS, msLeft);
  const wait = msLeft - fadeMs;
  if (wait <= 0) startSleepFade(fadeMs);
  else sleepFadeTimeout = setTimeout(() => startSleepFade(fadeMs), wait);
}

/** Releases the fade and returns volume to normal: for when the timer is
 *  canceled with the music already at mid-fade. */
function abortSleepFade() {
  if (!sleepFadeTimer && !sleepFadeTimeout) return;
  clearSleepFade();
  const p = activePlayer();
  if (p) {
    try {
      p.volume = effectiveVolume(currentSong(usePlayerStore.getState()));
    } catch {
      // ignore
    }
  }
}

/** Pause due to expired sleep timer (from the timeout or onStatus). */
function fireSleepTimer() {
  cancelSpeculativePriority();
  cancelPlaybackRecovery();
  if (sleepTimeout) clearTimeout(sleepTimeout);
  sleepTimeout = null;
  // Pause BEFORE restoring volume: the other way around, the fade just left
  // it at zero and `cutCrossfade` would bring it back to full a few
  // milliseconds before the pause — a sound burst right at falling asleep,
  // which is what we're avoiding.
  clearSleepFade();
  if (remoteKind()) remotePause();
  else activePlayer()?.pause();
  cutCrossfade();
  usePlayerStore.setState({ isPlaying: false, sleepEndsAt: null });
}

// ── Audio engine (expo-audio) ───────────────────────────────────────────────
const players: (AudioPlayer | null)[] = [null, null];
let activeIdx = 0;
let audioModeReady = false;
/** Player that registered lock screen controls (owner of the MediaSession). */
let lockOwner: AudioPlayer | null = null;

/** Active player (the one playing and driving state), if already exists. */
function activePlayer(): AudioPlayer | null {
  return players[activeIdx];
}

type PlaybackAudioExtensions = AudioPlayer & {
  setSpokenPauseSkipping?: (enabled: boolean) => void;
  setMusicSpectrumEnabled?: (enabled: boolean) => void;
  getMusicSpectrum?: () => number[];
};

/** The foreground effect owns a lease on this output and releases it on blur. */
export function playerSpectrumOutput(): PlaybackAudioExtensions | null {
  return remoteKind() ? null : activePlayer();
}

const lastPowerPolicy = new WeakMap<AudioPlayer, string>();
let lastBackgroundPowerStatus: AudioPlayer['powerStatus'] | null = null;
let expectedAudioBeatIntervalMs = 500;
/** A hint about future JS-owned sources; native also checks installed URIs. */
function definitelyLocalPlayback(song: Song | null | undefined): boolean {
  if (!song) return false;
  const uri = (song.podcastChannelId ? podcastFile(song) : undefined) ?? song.url ?? localSourceFor(song);
  // A content provider can itself fetch cloud data, so keep its network lock.
  return typeof uri === 'string' && /^(file|asset|rawresource|android\.resource|data):/i.test(uri);
}
/** Update only on policy changes, rather than crossing the bridge per tick. */
function syncPlaybackPowerPolicy() {
  const state = usePlayerStore.getState(), settings = useSettings.getState();
  const song = currentSong(state), ni = state.repeat === 'one' ? state.index : nextIndex(false);
  const next = ni === null ? undefined : state.queue[ni];
  const stoppedAtEnd = state.sleepAtSongEnd || !!state.chapterStop;
  const canExtend = !stoppedAtEnd && state.repeat !== 'one' && ni === null && !useAuthStore.getState().offline
    && !!useAuthStore.getState().auth && !!song && !song.url && !song.podcastChannelId
    && !(settings.saveAudiobookProgress && isAudiobookTrack(song))
    && (state.radioMode || settings.autoplaySimilar || !!state.sourceHref?.startsWith('/artist/'));
  const networkRequired = !definitelyLocalPlayback(song)
    || (!stoppedAtEnd && !!next && !definitelyLocalPlayback(next)) || canExtend;
  // These features depend on the native heartbeat if JS timers are suspended.
  // Keep their existing precision; ordinary background playback needs fewer ticks.
  const precise = settings.crossfadeSec > 0 || !!selectedTrackTransition(state, ni) || !!state.sleepEndsAt || !!state.chapterStop
    || useSilenceTrim.getState().enabled || !!fadeState || !!pauseFadeTimer || !!sleepFadeTimer
    || !!(song?.podcastChannelId && getPodcastPreferences(song.podcastChannelId).outroSec);
  const background = AppState.currentState !== 'active';
  const spoken = speechSettingsFor(song);
  // Media3 1.9.0 has a known compressed-offload/gapless-playlist stall. Limit
  // this opt-in to one finite item; native repeats these checks before mutation.
  const allowOffload = background && !precise && !remoteKind() && state.queue.length === 1
    && state.repeat === 'off' && !state.radioMode && !!song && (!song.url || !!song.vod)
    && speedFor(song) === 1 && !spoken?.enhanceVoice && !spoken?.shortenSilence
    && !useEqualizer.getState().enabled && settings.replayGain === 'off';
  for (const player of players) {
    if (!player || typeof player.setPlaybackPowerPolicy !== 'function') continue;
    const offload = allowOffload && player === activePlayer();
    const key = `${background}|${precise}|${offload}|${networkRequired}`;
    if (lastPowerPolicy.get(player) === key) continue;
    lastPowerPolicy.set(player, key);
    try {
      player.setPlaybackPowerPolicy(background, precise, offload, networkRequired);
      if (player === activePlayer()) expectedAudioBeatIntervalMs = background && !precise ? 5000 : 500;
      if (player === activePlayer()) setExpectedPlaybackBeatInterval(expectedAudioBeatIntervalMs);
      if (background && player === activePlayer()) lastBackgroundPowerStatus = player.powerStatus;
    } catch { lastPowerPolicy.delete(player); }
  }
}

/** Actual native values, without media URIs or credentials. */
export function playbackPowerDiagnostics() {
  try { return activePlayer()?.powerStatus ?? null; } catch { return null; }
}
export function backgroundPlaybackPowerDiagnostics() { return lastBackgroundPowerStatus; }

/** Creates (once) the AudioPlayer at `idx` and attaches its listeners. */
function ensurePlayer(idx: number): AudioPlayer {
  const existing = players[idx];
  if (existing) return existing;
  const p = createAudioPlayer(null, { updateInterval: 500 });
  // Listeners live for the whole session (players are singletons).
  // Only the active player feeds state: events from the one that is powering
  // down during a crossfade (including its didJustFinish) are ignored.
  p.addListener('playbackStatusUpdate', (status) => {
    syncPlaybackPowerPolicy();
    if (activePlayer() === p && !applySilenceBoundary(p, status)) onStatus(status);
  });
  // Skip track from notification / lock screen → JS manages the queue.
  // Only the session owner emits these events; there are no double skips.
  p.addListener('remotePrevious', () => usePlayerStore.getState().previous());
  p.addListener('remoteNext', () => usePlayerStore.getState().next());
  p.addListener('remoteFavorite', () => {
    if (activePlayer() === p) void toggleFavorite(currentSong(usePlayerStore.getState()));
  });
  // Dragging the bar of the notification, the lock screen or the car on a
  // stream the player cannot seek by itself. It reaches us instead of the
  // player, and `seekTo` is the one that knows how: ask the server for the
  // stream starting there (see `seekActive`).
  p.addListener('remoteSeek', ({ positionMs }) => {
    if (activePlayer() === p) usePlayerStore.getState().seekTo(positionMs / 1000);
  });
  // Gapless: the player jumped by itself to the track queued behind this one.
  p.addListener('trackTransition', () => {
    if (activePlayer() === p) onTrackTransition();
  });
  // What the source says it is playing. Only radio has anything to say here.
  p.addListener('streamMetadata', (info) => {
    if (activePlayer() === p) onStreamMetadata(info);
  });
  // Install the effect on both singleton outputs before preparing any media.
  useEqualizer.getState().attach(p);
  players[idx] = p;
  syncPlaybackPowerPolicy();
  return p;
}

/** Configures audio mode (exclusive focus) only once. */
async function ensureAudioMode() {
  if (audioModeReady) return;
  audioModeReady = true;
  try {
    // `shouldPlayInBackground` or expo-audio pauses on minimize; `doNotMix` for
    // exclusive focus, which is what ties the lock screen controls to us.
    // `playsInSilentMode` because the ringer switch is about interruptions, not
    // about the album somebody pressed play on: SDK 56 checks it inside
    // `play()`, so on a phone set to vibrate the button did nothing at all.
    await setAudioModeAsync({
      interruptionMode: 'doNotMix',
      shouldPlayInBackground: true,
      playsInSilentMode: true,
    });
    await setIsAudioActiveAsync(true);
  } catch {
    // ignore
  }
}

/**
 * File of a downloaded song, even if the song comes from the server
 * (in server mode the API `Song` items don't carry `localUri`; downloads
 * live in the `useDownloads` map).
 */
function downloadedUri(song: Song): string | undefined {
  return useDownloads.getState().files[song.id];
}

/** A file of this server song on the phone: its download, or its cached copy. */
function copyOnPhone(song: Song): string | undefined {
  return downloadedUri(song) ?? cachedUri(song.id);
}

/**
 * Can this track be played offline? Radio (own url), local library track
 * (localUri) or on-disk download or cached copy. Offline, those that only exist
 * as a server stream cannot be played and must be skipped.
 */
function playableOffline(song: Song | null | undefined): boolean {
  if (song?.podcastChannelId) return !!podcastFile(song);
  return !!song && (!!song.url || !!song.localUri || !!copyOnPhone(song));
}

/** Max streaming bitrate according to current network (Wi-Fi or mobile data). */
function effectiveMaxBitRate(): number {
  const s = useSettings.getState();
  return useNetworkType.getState().cellular ? s.maxBitRateCellular : s.maxBitRate;
}

/** Codec to transcode to, by network, like the bitrate above it. */
function effectiveStreamFormat(): TranscodeFormat {
  const s = useSettings.getState();
  return useNetworkType.getState().cellular ? s.streamFormatCellular : s.streamFormat;
}

/**
 * What a stream of this song asks the server for: the network's quality, unless
 * the file is lossy and only lossless ones are to be transcoded (#216).
 */
export function streamTargetFor(song: Song): { bitRate: number; format: string } {
  return transcodeTarget(
    song,
    effectiveMaxBitRate(),
    effectiveStreamFormat(),
    useSettings.getState().streamLosslessOnly,
  );
}

/**
 * The copy of a song that already failed, this run only: `file` sends it to the
 * server, `stream` back to the disk whatever the setting says. Read by
 * `localSourceFor`. Not written down, since neither is a property of the song;
 * a file that is not there is dropped from the catalog (`forgetIfMissing`).
 */
const failedSource = new Map<string, 'file' | 'stream'>();

/** Source for expo-audio: radio (url), local (file/content) or Subsonic stream. */
/**
 * Does this song play from the file on disk, and which file?
 *
 * The download is the default, but a library kept at 128 kbps is a worse copy
 * than the server's, hence the setting (#108). Offline the question does not
 * arise. Everything asking "is this a stream?" asks this and not whether a
 * download exists: seeking, warming and the transcode offset all depend on
 * where the audio actually comes from.
 */
export function localSourceFor(song: Song): string | undefined {
  if (song.podcastChannelId) return podcastFile(song);
  const { auth, offline } = useAuthStore.getState();
  // What the player has already tried and failed to play beats both the setting
  // and the phone's own copy: one of the two is silence, and the other one may
  // not be. See `onPlaybackError`.
  const failed = failedSource.get(song.id);
  if (failed === 'file' && auth && !offline) return undefined;
  // The phone's own library is not a download and there is nothing to stream.
  if (song.localUri) return song.localUri;
  const file = downloadedUri(song);
  if (!file) return cachedSourceFor(song, offline || !auth || failed === 'stream');
  if (offline || !auth) return file;
  if (failed === 'stream') return file;
  switch (useSettings.getState().preferDownloads) {
    case 'never':
      return undefined;
    case 'cellular':
      return useNetworkType.getState().cellular ? file : undefined;
    case 'original':
      // Downloaded without transcoding, so the file IS the server's copy.
      // Downloads made before the app recorded this are taken as original,
      // which is what they were unless the setting said otherwise back then.
      return useDownloads.getState().dlBitRates[song.id] ? undefined : file;
    default:
      return file;
  }
}

/**
 * The cached copy (#180), when it is no worse than what a stream would bring
 * now: a copy made on mobile data at 128 kbps is not played over a Wi-Fi set
 * to the original. `always` is for when there is no stream to compare with.
 */
function cachedSourceFor(song: Song, always: boolean): string | undefined {
  const cached = useSongCache.getState().entries[song.id];
  if (!cached) return undefined;
  if (always || !cached.bitRate) return cached.uri;
  const { bitRate } = streamTargetFor(song);
  return bitRate > 0 && cached.bitRate >= bitRate ? cached.uri : undefined;
}

function wholeSourceFor(song: Song, timeOffsetSec = 0): AudioSource {
  const metadata = itemMetadataFor(song);
  // What the media session calls this track. Without it every item goes out as
  // `MediaItem.DEFAULT_MEDIA_ID`, the empty string, so a car reading the
  // session was told the same name for the whole album (#139). The song's id
  // and not the stream URL: this reaches every connected controller, and the
  // URL carries the credentials.
  const mediaId = song.id;
  const episodeFile = song.podcastChannelId ? podcastFile(song) : undefined;
  if (episodeFile) return { uri: episodeFile, metadata, mediaId };
  if (song.url) return { uri: song.url, metadata, mediaId };
  const local = localSourceFor(song);
  // Counted where the decision is acted on, once per install, and not inside
  // `localSourceFor`, which every render and every heartbeat asks. "Streamed
  // although downloaded" is the one that answers the report this exists for:
  // somebody with the album on the phone hearing it cut out on a bad
  // connection, which cannot happen to a file.
  if (local) {
    bump('player · played the file on disk');
    return { uri: local, metadata, mediaId };
  }
  bump(
    downloadedUri(song)
      ? 'player · streamed although downloaded'
      : 'player · streamed, nothing downloaded',
  );
  const auth = useAuthStore.getState().auth!;
  const { bitRate, format } = streamTargetFor(song);
  return {
    uri: streamUrl(auth, song.id, bitRate, timeOffsetSec, format),
    metadata,
    mediaId,
  };
}

/** CUE windows are installed atomically for current and native queued sources. */
function sourceFor(song: Song, timeOffsetSec = 0): AudioSource {
  if (cueDeletionBlocked(song)) throw new Error('CUE audio is being cleared');
  const source = wholeSourceFor(song,timeOffsetSec);
  if (!song.cueSourceId) return source;
  if (!source || typeof source !== 'object' || !('uri' in source)) throw new Error('CUE audio file is unavailable');
  return { ...source, clipStartSec: song.cueStartSec ?? 0, ...(song.cueEndSec === undefined ? {} : { clipEndSec: song.cueEndSec }) };
}

// ── Seek in transcoded streams ──────────────────────────────────────────────
// A stream the server generates on the fly has no random access: native
// seek bounces or restarts. If the server announces the
// OpenSubsonic `transcodeOffset` extension, the stream is re-requested with
// `timeOffset` and the displayed position is compensated (offset + native
// player time).

/** Real second of the stream at which the player's current source starts. */
let streamOffsetSec = 0;

/**
 * Moves that offset, here and on the native player, which is where the media
 * session reads the position from: a stream re-requested at 2:00 counts from
 * zero, and the notification and the car went back to 0:00 on every seek
 * (#135). Every source install comes through here, zeros included. `p` is the
 * player the source belongs to, not always the one still playing.
 */
function setStreamOffset(sec: number, p: AudioPlayer | null = activePlayer()) {
  streamOffsetSec = sec;
  try {
    p?.setSessionPositionOffset(Math.round(sec * 1000));
  } catch {
    // Android-only, and only in a build carrying the patch.
  }
}

/**
 * Points the native `loop` at the source the player holds. `loop` repeats THE
 * SOURCE, and a stream re-requested at 3:25 is not the whole song: looping it
 * replayed its last seconds forever. Only a source starting at zero may loop;
 * the rest end and `didJustFinish` restarts the song (see `onStatus`).
 */
function applyLoop(p: AudioPlayer | null, offsetSec = streamOffsetSec) {
  if (!p) return;
  try {
    const state = usePlayerStore.getState();
    p.loop = !useRepeatSection.getState().section && state.repeat === 'one' && !state.sleepSongsLeft && !state.chapterStop && offsetSec === 0
      && !silenceLoopManaged();
  } catch {
    // ignore
  }
}

/** `transcodeOffset` support of the active server (null = unchecked). */
let transcodeOffsetSupported: boolean | null = null;
/**
 * Does the source have a known length? (null = not loaded yet)
 *
 * `isTranscoded` only knows what WE asked for, and Navidrome transcodes on its
 * own settings too: no `Content-Length`, no ranges, and a native seek restarts
 * the track. No length on a server stream is that signal, so those seeks also
 * go through `timeOffset`. Second time round it seeks fine because Navidrome
 * serves the cached transcode, with length.
 */
let sourceHasLength: boolean | null = null;

/** Where a queue with no list behind it came from, for the diagnostics report. */
let queueOrigin: 'server queue' | 'saved queue' | null = null;

/** Where the queue came from, as far as the state says, for the report. */
function originOf(st: { radioMode: boolean; sourceHref: string | null; source: string | null }): string {
  if (st.radioMode) return 'mix';
  if (st.sourceHref) return st.sourceHref.split('/')[1] || 'home';
  return queueOrigin ?? (st.source ? 'list' : 'no list');
}

/** Is this song being transcoded (the server generates it on the fly)? */
function isTranscoded(song: Song): boolean {
  // Playing from disk: normal native seek, no timeOffset.
  if (song.url || localSourceFor(song)) return false;
  const { bitRate: max, format } = streamTargetFor(song);
  // Without limit the server serves the original file (direct, native seek).
  // Forced codec is only sent with `maxBitRate > 0` (see streamUrl), so
  // outside that there is no transcode.
  if (max <= 0) return false;
  // Transcodes if the original exceeds the bitrate OR if an output codec is
  // forced (the server re-encodes even if the bitrate already fit). In both
  // cases the stream loses random access and native seek would restart.
  return format !== '' || (song.bitRate != null && song.bitRate > max);
}

/** Does seeking this song need a `timeOffset` re-request instead of a native seek? */
function needsOffsetSeek(song: Song): boolean {
  // Radio (own url), local library and downloads: real random access. And a
  // radio must NEVER be re-requested against the Subsonic stream endpoint,
  // even though its live stream has no length either.
  if (song.url || localSourceFor(song)) return false;
  // Already playing an offset segment: its native timeline starts at
  // `streamOffsetSec`, so a native seek would land that much further ahead.
  // From here on, every seek is another re-request.
  if (streamOffsetSec > 0) return true;
  return isTranscoded(song) || sourceHasLength === false;
}

/** The answer while it is still being fetched, so two callers ask once. */
let transcodeOffsetAsking: Promise<boolean> | null = null;

/** Checks (once per profile) if the server can start a stream partway in. */
async function ensureTranscodeOffsetSupport(): Promise<boolean> {
  if (transcodeOffsetSupported != null) return transcodeOffsetSupported;
  // Caching the answer is not enough when two callers arrive before the first
  // one has it: the second saw `null` and asked again. It happens on the very
  // first track, which is where this costs a round trip on the way to playing.
  if (transcodeOffsetAsking) return transcodeOffsetAsking;
  const auth = useAuthStore.getState().auth;
  if (!auth) return false; // no session yet: don't cache, re-check later
  const asking = supportsTranscodeOffset(auth).then((supported) => {
    if (transcodeOffsetAsking === asking) transcodeOffsetSupported = supported;
    return supported;
  }).catch(() => false).finally(() => {
    // Retry transient failures and leave a newer profile's probe alone.
    if (transcodeOffsetAsking === asking) transcodeOffsetAsking = null;
  });
  transcodeOffsetAsking = asking;
  return asking;
}

/**
 * Seek on the active player: native seek, or a `timeOffset` re-request when the
 * stream has no random access. Shared by the user's seek and by every path that
 * restores a saved position, which used to restart those streams from zero too.
 */
function seekActive(sec: number, stillOwned?: () => boolean) {
  if (stillOwned && !stillOwned()) return;
  silenceSession.cancelLeading();
  const state = usePlayerStore.getState();
  const song = currentSong(state);
  pendingSeek = { sec, at: Date.now() };
  usePlayerStore.setState({ positionSec: sec });
  // Which of the three ways out this seek took, and whether anybody was
  // looking. A seek from the car happens with the app in the background, where
  // half of what this function can do is not certain to run, and the report is
  // the only place those tell each other apart afterwards: a count of "offset
  // asked" that the matching "offset answered" never catches up to is the
  // server round trip below never coming back out there.
  if (AppState.currentState !== 'active') bump('seek · away');
  if (!song || !needsOffsetSeek(song)) {
    bump(activePlayer() ? 'seek · native' : 'seek · no player');
    activePlayer()?.seekTo(sec);
    return;
  }
  // A stream generated on the fly has no random access: native seek
  // restarts. It must be re-requested with `timeOffset`, but only if the
  // server supports it. That answer is warmed asynchronously on track load,
  // so here we RESOLVE it (don't read a variable that, on a seek right after
  // loading, would still be unchecked and send us to native seek → restart).
  // The position and pendingSeek are already set so the slider doesn't bounce
  // while it decides.
  bump('seek · offset asked');
  void ensureTranscodeOffsetSupport().then((supported) => {
    bump('seek · offset answered');
    // If the track changed while resolving, don't touch the new player.
    if (currentSong(usePlayerStore.getState()) !== song) return;
    if (stillOwned && !stillOwned()) return;
    const p = activePlayer();
    if (!p) return;
    pendingSeek = { sec, at: Date.now() }; // refreshes the wait window
    if (supported) {
      setStreamOffset(sec, p);
      try {
        replaceSource(p, sourceFor(song, sec));
        applyLoop(p); // a segment is not the song: it must end to be repeated
        p.volume = effectiveVolume(song);
        if (usePlayerStore.getState().isPlaying) p.play();
        // The new source came with an empty tail: re-queue what comes next.
        // Nothing in the store changed here, so nobody else would.
        scheduleNextSource();
      } catch {
        // ignore
      }
    } else {
      // No offset support: native seek as best effort.
      p.seekTo(sec);
    }
    usePlayerStore.setState({ positionSec: sec });
  });
}

/**
 * Cover art for the notification and the media session, resolved like every
 * screen resolves it: that path hands back the file on disk, which is the only
 * place a cover comes from with no connection.
 */
export function artworkUrlFor(song: Song): string | undefined {
  // A radio has no album to fall back to, but the server may hold an image for
  // the station, and one picked on the device arrives as a file:// path.
  const url = coverArtUrl(song.coverArt ?? (song.url ? undefined : song.albumId), COVER.card);
  // Offline, a cover only in the image cache is no address at all, and the
  // media session throws on what it cannot parse as a URL.
  return url?.startsWith(CACHED_COVER) ? undefined : url;
}

/**
 * What the media session says this track is. Bluetooth, the car and the
 * system's controls read this, not the notification, and it beats the stream's
 * tags, which a transcode strips (#78).
 *
 * A radio goes without title or artist on purpose: the stream fills those in
 * track by track (`onStreamMetadata`) and anything here would outrank it.
 *
 * The duration goes with it because a transcode cannot report one, and without
 * it the system's controls show no times and no progress bar (#116). Only a
 * fallback: a source with a length still speaks for itself.
 */
function itemMetadataFor(song: Song): AudioMetadata {
  const artworkUrl = artworkUrlFor(song);
  if (song.url) return { artworkUrl };
  return {
    title: song.title,
    artist: song.artist ?? undefined,
    albumTitle: song.album ?? undefined,
    artworkUrl,
    durationMs: song.duration && song.duration > 0 ? Math.round(song.duration * 1000) : undefined,
  };
}

function metadataFor(song: Song): AudioMetadata {
  // A radio that says what it is playing says it here too. Only in the two
  // lines every song has: the station is not an album and does not go in the
  // album's place.
  const live = liveInfo(song);
  return {
    title: live?.title ?? song.title,
    artist: live?.artist ?? song.artist ?? undefined,
    albumTitle: song.album ?? undefined,
    artworkUrl: artworkUrlFor(song),
    // iOS reads it here, for a transcoded stream AVPlayer can't time
    // (`itemMetadataFor` is the same fallback on Android).
    durationMs: !song.url && song.duration && song.duration > 0 ? Math.round(song.duration * 1000) : undefined,
  };
}

/**
 * Applies metadata to lock screen. If `p` is not yet the session owner, it
 * registers it in its name (first time, or transfer to the other player in
 * crossfade: the native service moves the notification and MediaSession to
 * the new player).
 */
function applyLockScreen(p: AudioPlayer, song: Song) {
  const meta = metadataFor(song);
  if (lockOwner === p) {
    p.updateLockScreenMetadata(meta);
    applyLockScreenFavorite(p, song);
    return;
  }
  lockOwner = p;
  p.setActiveForLockScreen(true, meta, {
    showSeekForward: false,
    showSeekBackward: false,
    showSkipPrevious: true,
    showSkipNext: true,
  });
  applyLockScreenFavorite(p, song);
}

/** What each player's session was last told about the heart. */
const lockFavoriteSent = new WeakMap<AudioPlayer, string>();

/**
 * The heart on the notification and the lock screen (Android Auto has its own,
 * see `CarAutoSync`). Hidden for a radio. Set on every track change here, and again
 * whenever the favourites list changes (see the bottom of this file).
 */
function applyLockScreenFavorite(p: AudioPlayer, song: Song) {
  const favorite = favoriteState(song);
  // The list reports every step of a refetch; the notification is only
  // redrawn when the heart actually changes.
  const key = `${song.id}|${favorite}`;
  if (lockFavoriteSent.get(p) === key) return;
  lockFavoriteSent.set(p, key);
  try {
    p.setLockScreenFavorite(favorite, favorite == null ? null : favoriteLabel(favorite));
  } catch {
    // Android-only, and only in a build carrying the patch.
  }
}

// ── What a radio says it is playing ─────────────────────────────────────────
// A station is one item in the queue and stays there for hours, so the queue
// cannot say what is on. The stream can: it announces every track as it starts
// (ICY metadata, which ExoPlayer asks for by itself and hands over as it
// arrives). Not every stream sends it, and the one that does keeps sending it
// while the same station plays.

/** What the stream playing `song` says is on, or null if it says nothing. */
function liveInfo(song: Song | null | undefined): StreamInfo | null {
  return song?.url ? usePlayerStore.getState().streamInfo : null;
}

/**
 * ICY carries a single line, and what everyone puts in it is "Artist - Title".
 * It is a habit rather than a rule, so a stream that fills the artist in on its
 * own is believed over the split. Nothing to show gives null.
 */
function parseStreamInfo(info: { title?: string; artist?: string }): StreamInfo | null {
  const raw = info.title?.trim();
  if (!raw) return null;
  const artist = info.artist?.trim();
  if (artist) return { title: raw, artist };
  const sep = raw.indexOf(' - ');
  if (sep <= 0) return { title: raw };
  return { title: raw.slice(sep + 3).trim(), artist: raw.slice(0, sep).trim() };
}

/**
 * Reads what the source announced. Only radio uses it: everything else comes
 * with the server's tags, which beat whatever the decoder scrapes out of a
 * file, and a download would suddenly rename itself to whatever is inside it.
 */
function onStreamMetadata(info: { title?: string; artist?: string }) {
  const state = usePlayerStore.getState(), song = currentSong(state);
  // Between two tracks a stream can go quiet, and that is not a reason to keep
  // showing the one before, so an empty announcement is applied like any other.
  const next = isLiveRadio(song) ? parseStreamInfo(info) : null;
  const prev = state.streamInfo;
  if (prev?.title === next?.title && prev?.artist === next?.artist) return;
  usePlayerStore.setState({ streamInfo: next });
  if (song && next && state.isPlaying) {
    const scope = profileScopeId();
    void import('@/lib/radioHistory').then(({ recordRadioTrack }) => {
      if (scope === profileScopeId()) return recordRadioTrack(scope, song.id, song.title, next.title, next.artist);
    }).catch(() => {});
  }
  // The notification and the car read the same thing, and this is the only
  // moment they get to hear about it.
  const p = activePlayer();
  if (song && p && lockOwner === p) applyLockScreen(p, song);
}

/** Removes lock screen controls (profile change or remote output). */
function clearLockScreen() {
  if (!lockOwner) return;
  try {
    lockOwner.clearLockScreenControls();
  } catch {
    // ignore
  }
  lockOwner = null;
}

// ── Salida remota (renderer UPnP/DLNA) ─────────────────────────────────────

/** Active remote output, if any. */
function remoteKind(): 'upnp' | 'jukebox' | null {
  if (isUpnpConnected()) return 'upnp';
  if (isJukeboxActive()) return 'jukebox';
  return null;
}

function remotePlay() {
  if (isJukeboxActive()) void jukeboxPlay();
  else void upnpPlay();
}

function remotePause() {
  if (isJukeboxActive()) void jukeboxPause();
  else void upnpPause();
}

function remoteSeek(sec: number) {
  if (isJukeboxActive()) void jukeboxSeek(sec);
  else void upnpSeek(sec);
}

function remoteSetVolume(volume: number) {
  if (isJukeboxActive()) jukeboxSetVolume(volume);
  else {
    upnpSetVolume(volume);
    // Reflect the exact value back in the system volume overlay (UPnP casts
    // through the CastMedia session; Jukebox plays on the server, no overlay).
    castSetVolumeLevel(volume);
  }
}

/**
 * Syncs the casting media session (lock screen notification + volume buttons)
 * with the current track/state. Only for UPnP: Jukebox plays on the server
 * itself and doesn't need a local session on the phone.
 */
function syncCastMedia(): void {
  if (!isUpnpConnected()) return;
  const st = usePlayerStore.getState();
  const song = currentSong(st);
  if (!song) return;
  castUpdate({
    title: song.title,
    artist: song.artist ?? undefined,
    album: song.album ?? undefined,
    artworkUrl: artworkUrlFor(song),
    durationMs: (song.duration ?? st.durationSec) * 1000,
    positionMs: st.positionSec * 1000,
    isPlaying: st.isPlaying,
  });
  // Seed the system volume overlay with the current level (otherwise it shows
  // the provider's initial 50% until the first hardware button press).
  castSetVolumeLevel(st.volume);
}

/** Server-owned bounded continuation; explicit end boundaries keep the tail empty. */
function jukeboxUpcoming(index: number, state = usePlayerStore.getState()): Song[] {
  if (state.repeat === 'one' || state.sleepAtSongEnd || state.chapterStop) return [];
  return state.queue.slice(index + 1);
}
function syncJukeboxUpcoming(): void {
  if (remoteKind() !== 'jukebox') return;
  const { queue, index } = usePlayerStore.getState();
  if (queue[index]) void jukeboxSyncUpcoming(queue[index], jukeboxUpcoming(index), index);
}

/** Loads the track at `index` into the remote output and syncs state. */
async function remoteLoadIndex(index: number, autoplay: boolean, startSec = 0, suggested?: SuggestedQueueStart): Promise<boolean> {
  const live = usePlayerStore.getState();
  const state = suggested ? { ...live, queue: suggested.queue, queuedCount: suggested.queuedCount } : live;
  const song = state.queue[index];
  if (!song) return false;
  const askedLoad = loadToken, askedAuth = useAuthStore.getState().auth, output = remoteKind();
  const current = () => askedLoad === loadToken && askedAuth === useAuthStore.getState().auth
    && output === remoteKind() && (suggested ? suggested.current() : usePlayerStore.getState().queue[index] === song);
  if (!suggested) scrobbledThisTrack = false;
  const ok = isJukeboxActive()
    ? await jukeboxLoad(song, autoplay, startSec, jukeboxUpcoming(index, state), index)
    : await loadUpnpRemoteTrack(
        {
          queue: state.queue,
          index,
          positionSec: startSec,
          isPlaying: autoplay,
          shuffle: state.shuffle,
          repeat: state.repeat,
        },
        autoplay, suggested ? current : undefined,
      );
  if (!current()) return false;
  const queueChange = suggested ? { queue: suggested.queue, queuedCount: suggested.queuedCount } : {};
  if (suggested) { pushHistory(); scrobbledThisTrack = false; }
  if (!ok) {
    const { devices, deviceId } = useUpnp.getState();
    const device = isJukeboxActive() ? 'jukebox' : devices.find((d) => d.id === deviceId)?.name ?? '?';
    note(`cast refused: ${song.suffix ?? '?'} on ${device}`);
    useToast.getState().show(tg("This song can't be cast"));
    usePlayerStore.setState({ ...queueChange, index, isPlaying: false, isBuffering: false });
    return false;
  }
  usePlayerStore.setState({
    ...queueChange,
    index,
    positionSec: startSec,
    durationSec: song.duration ?? 0,
    isPlaying: autoplay,
    isBuffering: autoplay,
  });
  onTrackChanged(song);
  return true;
}

/**
 * Maintains the "queued" block (manually added songs, contiguous after the
 * current one) on track change: advancing to the next consumes one; jumping to
 * any other position dissolves the block (becomes a normal queue).
 */
function consumeQueuedOnIndexChange(next: number) {
  const st = usePlayerStore.getState();
  const queuedCount = queuedAfterMove(st, next);
  if (queuedCount !== st.queuedCount) usePlayerStore.setState({ queuedCount });
}

/** Which load is in charge, so an older one can tell it has been overtaken. */
let loadToken = 0;
let awaitingSpeculativeSource: {
  source: object; load: number; owner: SubsonicAuth | null; player: AudioPlayer; songId: string;
} | null = null;

function cancelSpeculativePriority() {
  awaitingSpeculativeSource = null;
  streamWarming.cancelSourcePriority();
}

/** Ignore a queued pause from the source replaced by a later playback tap. */
function nativePauseIsCurrent(): boolean {
  const p = activePlayer(), waiting = awaitingSpeculativeSource;
  // A source waiting on audio setup has not installed its native item yet.
  // The previous item's paused state is no evidence about that new request.
  if (!p || (streamWarming.held && !waiting)) return false;
  if (waiting && (waiting.load !== loadToken || waiting.player !== p
    || useAuthStore.getState().auth !== waiting.owner
    || currentSong(usePlayerStore.getState())?.id !== waiting.songId)) return false;
  try { return p.currentStatus.playing === false; } catch { return false; }
}

/** A delayed old ready beat is not proof that the replacement is playable. */
function releaseLoadedSpeculation(status: AudioStatus) {
  const waiting = awaitingSpeculativeSource;
  if (!waiting || waiting.load !== loadToken || activePlayer() !== waiting.player
    || useAuthStore.getState().auth !== waiting.owner
    || currentSong(usePlayerStore.getState())?.id !== waiting.songId
    || !status.isLoaded || status.isBuffering || status.error || status.didJustFinish) return;
  let live: AudioStatus;
  try { live = waiting.player.currentStatus; } catch { return; }
  if (!live.isLoaded || live.isBuffering || live.error || live.didJustFinish) return;
  awaitingSpeculativeSource = null;
  streamWarming.sourceReady(waiting.source);
}

/**
 * Loads the track at `index` and (optionally) plays it.
 *
 * False means nothing was installed and what was playing still is, so a caller
 * can put its queue back. Anything failing AFTER the source is in the player
 * says true: showing one song while another sounds is the one thing this must
 * never do.
 */
interface StartPosition {
  seconds: number;
  requestOffset: boolean;
  current: () => boolean;
  modes?: Pick<ListeningSession, 'shuffle' | 'repeat' | 'speed'>;
}

interface SuggestedQueueStart {
  queue: Song[];
  queuedCount: number;
  current: () => boolean;
}

let openListLoad: AbortController | undefined;
function isOpenListTrack(song: Song | null | undefined): boolean {
  return song?.url?.startsWith('openlist:') === true;
}

async function loadIndex(index: number, autoplay: boolean, recoveryTicket?: PlaybackRecoveryTicket,
  startPosition?: StartPosition, suggested?: SuggestedQueueStart): Promise<boolean> {
  const owner = useAuthStore.getState().auth;
  const candidate = (suggested?.queue ?? usePlayerStore.getState().queue)[index];
  const priority = !!owner && !useAuthStore.getState().offline && autoplay && !remoteKind()
    && !!candidate && !candidate.url && !localSourceFor(candidate);
  const sourceIntent = streamWarming.beginSource(priority);
  let installed = false;
  try {
    installed = await loadIndexSource(index, autoplay, recoveryTicket, sourceIntent, owner, startPosition, suggested);
    return installed;
  } finally {
    if (!installed) {
      if (awaitingSpeculativeSource?.source === sourceIntent) awaitingSpeculativeSource = null;
      streamWarming.sourceReady(sourceIntent);
    }
    // A queue tap may be overtaken by next/previous/jump without replacing
    // that queue. Its old finally cannot unhold the newer source request.
    if (streamWarming.releaseSource(sourceIntent) && useAuthStore.getState().auth === owner) warmUpcoming();
  }
}

async function loadIndexSource(index: number, autoplay: boolean, recoveryTicket?: PlaybackRecoveryTicket,
  sourceIntent?: object, requestOwner = useAuthStore.getState().auth, startPosition?: StartPosition, suggested?: SuggestedQueueStart): Promise<boolean> {
  const stillCurrent = startPosition?.current ?? suggested?.current;
  if (stillCurrent && !stillCurrent()) return false;
  if (recoveryTicket && recoveryTargetIndex(recoveryTicket) === null) return false;
  openListLoad?.abort();
  const token = ++loadToken;
  const progressScope = profileScopeId();
  const progressCandidate = suggested ? suggested.queue[index] : currentSong({ ...usePlayerStore.getState(), index });
  const requestedProgressVersion = progressCandidate ? podcastProgressVersion(progressCandidate, progressScope) : 0;
  // Anything asked to play is the app in use, whoever asked: the button, the
  // notification, the car, a headset. The window is only for the track the
  // saved queue brings back on its own.
  if (autoplay) endBootQuiet();
  // Offline, a stream-only track cannot play: skip to the next one that can
  // rather than get stuck. `nextIndex` already avoids this during a normal
  // advance, so this covers the rest (previous, taps, queue restore).
  if (useAuthStore.getState().offline) {
    const q = suggested?.queue ?? usePlayerStore.getState().queue;
    if (q[index] && !playableOffline(q[index])) {
      // The target of an explicit suggestion must never turn into another song.
      if (suggested) return false;
      let target = -1;
      for (let i = index + 1; i < q.length; i++) {
        if (playableOffline(q[i])) {
          target = i;
          break;
        }
      }
      if (target === -1) {
        usePlayerStore.setState({ isPlaying: false });
        // Only when playing was actually asked for. Restoring the saved queue
        // on a cold start also comes through here, and answering a tap nobody
        // gave is how the toast ended up greeting people who open the app
        // offline.
        if (autoplay) useToast.getState().show(tg('Nothing here is downloaded'));
        return false;
      }
      index = target;
    }
  }
  cutCrossfade();
  pendingSeek = null;
  if (!suggested) {
    setStreamOffset(0);
    sourceHasLength = null; // unknown until the new source is loaded
    scrobbledThisTrack = false;
    consumeQueuedOnIndexChange(index);
  }
  if (remoteKind()) {
    if (isOpenListTrack(progressCandidate)) {
      useToast.getState().show(tg('OpenList music plays on this device.'));
      return false;
    }
    // A failed remote command may already have replaced the server's source.
    // It cannot prove the old song still plays, so do not roll back to it.
    const ok = await remoteLoadIndex(index, autoplay, 0, suggested);
    if (suggested) return ok;
    return true;
  }
  await Promise.all([ensureAudioMode(), useEqualizer.getState().hydrate()]);
  // Loading waits, and a queue can be rewritten while it does: another tap,
  // the mix filling itself in, the shuffle being dealt again. Reading the song
  // before the wait and installing it after handed the player a song from the
  // queue that no longer exists, while the screen went on describing the one
  // that does — the report was tapping a song and being shown a different one,
  // with the right audio. Whoever came last owns playback; this one is done.
  if (token !== loadToken) return !suggested;
  if (useAuthStore.getState().auth !== requestOwner || (stillCurrent && !stillCurrent())) return false;
  if (recoveryTicket) {
    const target = recoveryTargetIndex(recoveryTicket);
    if (target === null) return false;
    index = target;
  }
  const song = (suggested?.queue ?? usePlayerStore.getState().queue)[index];
  if (!song) return false;
  if (spokenSettingsKey(song)) {
    await usePodcastPreferences.getState().load().catch(() => {});
    if (token !== loadToken || requestOwner !== useAuthStore.getState().auth || progressScope !== profileScopeId()
      || usePlayerStore.getState().queue[index]?.id !== song.id || (stillCurrent && !stillCurrent())) return false;
  }
  const progressVersion = progressCandidate?.id === song.id ? requestedProgressVersion : podcastProgressVersion(song, progressScope);
  // A song with no duration draws 0:00 and every seek on the bar lands on zero.
  // The keys say which code built the song object, which is the open question.
  if (!song.duration && !song.url) {
    bump('player · song with no duration');
    note(
      `song with no duration: ${song.id} · from ${originOf(usePlayerStore.getState())} · keys ${Object.keys(song).sort().join(',')}`,
    );
  }
  if (useSettings.getState().replayGain !== 'off') await prepareLoudnessSnapshot(song,true,() => token === loadToken && progressScope === profileScopeId() && requestOwner === useAuthStore.getState().auth).catch(() => {});
  if (token !== loadToken || progressScope !== profileScopeId() || requestOwner !== useAuthStore.getState().auth
    || (stillCurrent && !stillCurrent()) || (recoveryTicket && recoveryTargetIndex(recoveryTicket) !== index)) return false;
  const position = startPosition?.seconds ?? 0;
  const fromOffset = position > 0 && startPosition?.requestOffset ? await ensureTranscodeOffsetSupport() : false;
  if (token !== loadToken || (stillCurrent && !stillCurrent())) return false;
  let streamUri: string | undefined;
  if (isOpenListTrack(song)) {
    const controller = new AbortController();
    openListLoad = controller;
    const canLoad = () => !controller.signal.aborted && token === loadToken && requestOwner === useAuthStore.getState().auth
      && progressScope === profileScopeId() && !(requestOwner && isManualOffline())
      && !remoteKind() && (!stillCurrent || stillCurrent())
      && (suggested?.queue ?? usePlayerStore.getState().queue)[index] === song;
    try {
      if (!canLoad()) return false;
      const { resolveOpenListStream } = await import('@/lib/openListLibrary');
      if (!canLoad()) return false;
      streamUri = await resolveOpenListStream(progressScope, song.url!, controller.signal);
      if (!canLoad()) return false;
    } catch {
      if (canLoad()) useToast.getState().show(tg('Could not open the OpenList audio stream.'));
      return false;
    } finally {
      if (openListLoad === controller) openListLoad = undefined;
    }
  }
  const p = ensurePlayer(activeIdx);
  if (autoplay) maybeAnalyzeMissingLoudness(song);
  const waitsForStream = !!requestOwner && !useAuthStore.getState().offline && autoplay
    && !song.url && !localSourceFor(song);
  if (sourceIntent && waitsForStream) {
    awaitingSpeculativeSource = { source: sourceIntent, load: token, owner: requestOwner, player: p, songId: song.id };
  } else if (sourceIntent) {
    streamWarming.sourceReady(sourceIntent);
  }
  // The player may have just been created, so the reset above had nothing to
  // reach: this source starts at the beginning either way.
  if (!suggested) setStreamOffset(fromOffset ? position : 0, p);
  try {
    // Replaced native sources can inherit playWhenReady from the old one.
    // Keep this source silent until its resume seek and ownership check finish.
    if (!autoplay) p.pause();
    if (startPosition) p.volume = 0;
    replaceSource(p, streamUri ? { uri: streamUri, metadata: itemMetadataFor(song), mediaId: song.id }
      : sourceFor(song, fromOffset ? position : 0));
  } catch (e) {
    if (startPosition) p.volume = effectiveVolume(currentSong(usePlayerStore.getState()));
    if (suggested) scheduleNextSource(true);
    // Counted apart from the failures the player reports on its own: this one
    // never got as far as the player, and the two look identical from the
    // outside: the same toast over a song that does not start. A report of one
    // is unanswerable without knowing which it was (see `onPlaybackError`).
    bump(`player · could not install the source (${errorTag(String(e))})`);
    note(`could not install the source: ${errorTag(String(e))} · ${song.id}`);
    useToast.getState().show(tg("Couldn't play the song"));
    return false;
  }
  if (suggested) {
    pushHistory();
    setStreamOffset(0, p);
    sourceHasLength = null;
    scrobbledThisTrack = false;
  }
  // The player is holding this song now and whatever it held before is gone,
  // so the screen follows it here and not one line later: everything below can
  // fail, and none of it can put the old song back.
  const seekGeneration = resumeSeekGeneration;
  beginLongFormTrack(song, progressScope, progressVersion, !!song.podcastChannelId && !recoveryTicket && !startPosition);
  usePlayerStore.setState({
    ...(suggested ? { queue: suggested.queue, queuedCount: suggested.queuedCount } : {}),
    index,
    positionSec: position,
    ...(startPosition?.modes ? startPosition.modes : {}),
    durationSec: song.duration ?? 0,
    isPlaying: autoplay,
    isBuffering: autoplay,
  });
  try {
    applyLoop(p);
    // Effective volume of THIS song (user × ReplayGain).
    if (!startPosition) p.volume = effectiveVolume(song);
    applySpeed(p, song);
    if (!fromOffset && position > 0) {
      pendingSeek = { sec: position, at: Date.now() };
      await p.seekTo(position);
      if (token !== loadToken || (stillCurrent && !stillCurrent())) {
        if (activePlayer() === p && token === loadToken && !pauseFadeTimer) p.volume = effectiveVolume(currentSong(usePlayerStore.getState()));
        return true;
      }
    }
    if (startPosition) p.volume = effectiveVolume(song);
    if (autoplay) p.play();
    applyLockScreen(p, song);
    onTrackChanged(song);
    if (song.podcastChannelId && !recoveryTicket && !startPosition) {
      // Resume only the source this load actually installed. A newer tap,
      // profile switch or manual played mark invalidates the awaited read.
      void Promise.all([readPodcastResume(song, progressScope, progressVersion), usePodcastPreferences.getState().load().catch(() => {})]).then(([saved]) => {
        if (token !== loadToken || seekGeneration !== resumeSeekGeneration || profileScopeId() !== progressScope
          || activePlayer() !== p || currentSong(usePlayerStore.getState())?.id !== song.id
          || !ownsPodcastProgress(song, progressScope, progressVersion)) return;
        if (longFormOwner?.songId === song.id) longFormOwner.pendingResume = false;
        const position = podcastStartPosition(saved, song.duration || 0, getPodcastPreferences(song.podcastChannelId!));
        if (position > 0) {
          seekActive(position, () => token === loadToken && ownsPodcastProgress(song, progressScope, progressVersion));
          usePlayerStore.setState({ positionSec: position });
        }
        observeLongFormState();
      }).catch(() => {});
    }
    // `playQueue` installs the queue before this player/source exists, so the
    // store subscription's first attempt to enqueue the following track has
    // nothing to act on. Queue it again now that `replace()` has installed the
    // current media item. Without this, the first album transition still falls
    // back to didJustFinish → replace(), leaving an audible gap.
    // Both of these reach the server, and neither is needed before the first
    // play, so on the way in they wait for the boot window to close.
    if (!bootQuiet) {
      scheduleNextSource();
      // Warms up the "does it support timeOffset?" answer so the first seek
      // on a transcoded stream already has the answer cached. For ANY server
      // stream: the transcode may be the server's decision, and we only find
      // out when the source loads without a length (see `sourceHasLength`).
      if (!song.url && !localSourceFor(song)) {
        void ensureTranscodeOffsetSupport();
      }
    }
  } catch (e) {
    // The song is in the player: say so, whatever went wrong on the way to
    // making it sound. Answering false here is what left the screen describing
    // the song before it while this one played.
    if (startPosition && activePlayer() === p && token === loadToken && !pauseFadeTimer) {
      try { p.volume = effectiveVolume(currentSong(usePlayerStore.getState())); } catch { /* detached source */ }
    }
    bump(`player · loaded but did not start (${errorTag(String(e))})`);
    useToast.getState().show(tg("Couldn't play the song"));
  }
  return true;
}

// ── "Back" history, Spotify-style ────────────────────────────────────────────
// Stack of already-played contexts so the previous button/gesture, once at the
// start of the queue, returns to the song played before it even if it comes
// from a different playlist or album. Pushed on each advance/skip forward
// and popped in previous(). Entries share the `queue` reference within the
// same context, so they only weigh what changes between skips.
const HISTORY_MAX = 100;
let playedHistory: PlayerSnapshot[] = [];

/**
 * Why the queue is moving, which decides whether paused stays paused.
 *
 * `skip` is stepping through: ⏭, ⏮ and the swipe across the player's cover.
 * `pick` is choosing one, out of the queue or the car's list, and that is an
 * instruction to play it whatever the setting says.
 */
export type JumpKind = 'pick' | 'skip';

/**
 * Whether a skip should start playback. `true` until the setting is on:
 * skipping has started the music here since the first version, media3 does the
 * opposite, and the muscle memory is ours. With it on, the paused state carries
 * across the skip, which is what somebody stepping past a track wants (#110).
 */
function skipAutoplay(playing: boolean): boolean {
  return useSettings.getState().keepPausedOnSkip ? playing : true;
}

/** Pushes the current context before advancing or skipping to another track. */
function pushHistory() {
  const state = usePlayerStore.getState();
  if (!state.queue[state.index]) return;
  playedHistory.push(captureSnapshot(state));
  if (playedHistory.length > HISTORY_MAX) playedHistory.shift();
}

/** What tells one playing context from another: the screen it came from, and
 *  its name when it has no screen (the library shuffle, a mix). */
function contextKey(source: string | null, sourceHref: string | null) {
  return sourceHref ?? source ?? null;
}

/**
 * Forgets the back history of a list being started again: its entries point
 * into the queue about to be replaced, so ⏮ walked back into the discarded one
 * (#100). Other lists keep theirs.
 */
function forgetHistoryOf(key: string) {
  playedHistory = playedHistory.filter((e) => contextKey(e.source, e.sourceHref) !== key);
}

// ── Honest scrobble ──────────────────────────────────────────────────────────
// Starting a track only announces it; the listen is sent on crossing the
// threshold in the settings (50% or 4 minutes by default), so skipping does not
// inflate anybody's history. The offline counter and the outbox follow the same
// rule.
let scrobbledThisTrack = false;

// ── What the server's Now Playing panel shows ────────────────────────────────
// The announcement ("now playing") is one message at the start of a track and
// there is no second one: the server gives the entry the rest of the track to
// live and hears nothing after that, so pausing, emptying the queue or closing
// the app all left the song running in Navidrome's panel until it would have
// ended. Servers with the OpenSubsonic `playbackReport` extension take
// the state instead, so those get told about the pause and the stop as well.
// The rest keep the announcement, which is all the classic API can say.

/** Support for `playbackReport`, per profile (`reset` clears it). */
let playbackReportSupported: boolean | null = null;

/** The answer while it is still being fetched. See the one above it. */
let playbackReportAsking: Promise<boolean> | null = null;

/** Checks (once per profile) whether the server takes playback state. */
async function ensurePlaybackReportSupport(auth: SubsonicAuth): Promise<boolean> {
  if (playbackReportSupported != null) return playbackReportSupported;
  if (playbackReportAsking) return playbackReportAsking;
  const asking = supportsPlaybackReport(auth).then((supported) => {
    if (playbackReportAsking === asking) playbackReportSupported = supported;
    return supported;
  }).catch((e) => {
    // A server's refusal can be cached, but a connection failure may be temporary.
    if (playbackReportAsking === asking && e instanceof SubsonicRequestError && !e.network) {
      playbackReportSupported = false;
    }
    return false;
  }).finally(() => {
    if (playbackReportAsking === asking) playbackReportAsking = null;
  });
  playbackReportAsking = asking;
  return asking;
}

/**
 * Tells the server what playback is doing. Best effort in every sense: it is
 * about this moment, so one that didn't arrive is stale by the time anyone
 * could retry it. The listen (`maybeScrobbleThreshold`) is the one that is kept.
 *
 * A song is only reported when the server is the one it came from: radio has
 * no id there, and a local profile has no server to tell.
 */
function reportState(state: PlaybackState, song: Song | undefined, positionSec: number): void {
  if (!song || song.url || song.cueSourceId || isSpokenContent(song)) return;
  // Counted because of what the panel on the server shows: `starting` is the
  // one report that says "from the top", so more of them than there were songs
  // means something is announcing a track that was already playing, and that is
  // a different fault from the position not being repeated.
  bump(`report · ${state}`);
  const { auth, offline } = useAuthStore.getState();
  if (!auth || offline) return;
  void ensurePlaybackReportSupport(auth).then((supported) => {
    // The account may have gone, or gone offline, while it was being asked.
    const now = useAuthStore.getState();
    if (now.auth !== auth || now.offline) return;
    noteOwnReport(song.id);
    if (!supported) {
      // The classic API only knows how to say "this started", so the rest is
      // nothing it could carry.
      if (state === 'starting') void scrobble(auth, song.id, false).catch(() => {});
      return;
    }
    void reportPlayback(auth, song.id, state, positionSec).catch(() => {});
  });
}

/** Sends the real scrobble once per track when crossing the threshold. */
function maybeScrobbleThreshold(positionSec: number) {
  if (scrobbledThisTrack) return;
  const st = usePlayerStore.getState();
  const song = st.queue[st.index];
  if (!song || isSpokenContent(song) || (song.url && !song.cueSourceId)) return;
  const duration = st.durationSec || song.duration || 0;
  const { scrobblePercent, scrobbleSeconds } = useSettings.getState();
  const threshold = scrobbleThresholdSec(duration, scrobblePercent, scrobbleSeconds);
  // Both rules off: nothing is ever reported, here or to the outbox, which is
  // what somebody who turned both off asked for.
  if (threshold === null || positionSec < threshold) return;
  scrobbledThisTrack = true;
  const at = Date.now();
  const { auth, offline } = useAuthStore.getState();
  if (song.cueSourceId) { usePlayCounts.getState().bump(song.id); return; }
  // The listen is remembered locally whatever happens to the server: it feeds
  // "Most played" on this phone, which is nobody else's business.
  if (offline) {
    usePlayCounts.getState().bump(song.id);
    bump(auth ? 'scrobble · to outbox' : 'scrobble · local profile');
    if (auth) useOfflineQueue.getState().addPlay(song.id, at);
    return;
  }
  if (!auth) return; // a local profile has no server to tell
  // Online, so it goes straight up. But "online" is only what the mode says,
  // and the mode is a guess that takes two failed probes to change its mind:
  // there is a window on the way out of the house, and a whole trip if
  // nothing was downloaded to fall back to, where the app is still calling
  // itself online and the server is not there. Every listen in it used to be
  // handed to a promise nobody was waiting on, and lost the moment it failed
  // (#126). A refusal from the network puts it in the same outbox an offline
  // one goes to, dated, so it goes up on the next reconnection either way.
  bump('scrobble · sent');
  scrobble(auth, song.id, true).catch((e) => {
    if (!(e instanceof SubsonicRequestError) || !e.network) {
      bump('scrobble · server refused');
      return;
    }
    bump('scrobble · to outbox (no network)');
    usePlayCounts.getState().bump(song.id);
    useOfflineQueue.getState().addPlay(song.id, at);
  });
}

/** Waiting to warm the next song's lyrics (see `onTrackChanged`). */
let nextLyricsTimer: ReturnType<typeof setTimeout> | null = null;
const NEXT_LYRICS_DELAY_MS = 5000;

// ── The first seconds of the app ────────────────────────────────────────────
// Restoring the queue loads its track, and everything that follows a track
// change goes with it: Now Playing, lyrics, the warming, the transcode probe
// and the queued source. Seven requests in the instant the app is painting
// itself, worth a second of opening on a song from the server.
//
// So they wait for the first sign the app is in use, or for the window below.
// The track does NOT wait: held back, it left a queue on screen with no player
// behind it, and Play from the notification or the car found none.

const BOOT_QUIET_MS = 5000;

/** Whether the app is still opening, and speculative work stays out of it. */
let bootQuiet = false;
let bootQuietTimer: ReturnType<typeof setTimeout> | null = null;

/** Opens the window. Called where the saved queue is restored. */
function startBootQuiet() {
  bootQuiet = true;
  if (bootQuietTimer) clearTimeout(bootQuietTimer);
  bootQuietTimer = setTimeout(() => endBootQuiet(true), BOOT_QUIET_MS);
}

/**
 * Closes the window. Idempotent, and called by whatever comes first: the timer,
 * or the app being used.
 *
 * `catchUp` is for the two cases that leave the track where it is: the window
 * running out on its own, and Play being pressed on what was restored. Anything
 * that loads another track says no, because installing it does this again for
 * the song that is actually going to be heard, and doing it here would be
 * warming up the one being left behind.
 */
function endBootQuiet(catchUp = false) {
  if (!bootQuiet) return;
  bootQuiet = false;
  if (bootQuietTimer) clearTimeout(bootQuietTimer);
  bootQuietTimer = null;
  if (!catchUp) return;
  const song = currentSong(usePlayerStore.getState());
  if (!song) return;
  if (!song.url && !localSourceFor(song)) void ensureTranscodeOffsetSupport();
  scheduleNextSource();
  if (AppState.currentState === 'active') prefetchLyrics(song);
  warmUpcoming();
  cacheUpcoming();
}

// Edge inspection never changes the file's timebase. Its owner includes the
// installed source generation, account and player, not just the song ID (the
// same song can be loaded again while an older decoder is still draining).
const silenceSession = new SilenceTrimSession();
let silenceGeneration = 0;
let silenceOwner: {
  identity: string; load: number; auth: SubsonicAuth | null; scope: string;
  player: AudioPlayer; songId: string; uri: string | undefined;
} | null = null;

function ownsSilenceSession(): boolean {
  const owner = silenceOwner;
  if (!owner || !useSilenceTrim.getState().enabled || remoteKind()) return false;
  return owner.load === loadToken && owner.auth === useAuthStore.getState().auth
    && owner.scope === profileScopeId() && owner.player === activePlayer()
    && owner.songId === currentSong(usePlayerStore.getState())?.id
    && streamOffsetSec === 0;
}

function silenceEffectiveEnd(duration: number): number {
  return ownsSilenceSession() ? silenceSession.effectiveEnd(duration) : duration;
}
function silenceTailManaged(): boolean {
  const duration = usePlayerStore.getState().durationSec;
  return duration > 0 && silenceEffectiveEnd(duration) < duration - 0.1;
}
function silenceLoopManaged(): boolean {
  return ownsSilenceSession() && silenceSession.managesLoop(usePlayerStore.getState().durationSec);
}

/** Read a fresh native clock; queued pre-seek/pre-load events never drive a trim. */
function applySilenceBoundary(p: AudioPlayer, event?: AudioStatus): boolean {
  if (!ownsSilenceSession() || pendingSeek || event?.didJustFinish || event?.error) return false;
  let status: AudioStatus;
  try { status = p.currentStatus; } catch { return false; }
  if (status.didJustFinish || status.error) return false;
  try { if (silenceSession.managesLoop(status.duration) && p.loop) {
    // A cache hit may arrive before the first loaded duration reaches the
    // store. Do not leave native repeat enabled until a later metadata event.
    p.loop = false;
  } } catch { return false; }
  const action = silenceSession.action({ positionSec: streamOffsetSec + status.currentTime,
    durationSec: status.duration, playing: status.playing, loaded: status.isLoaded,
    buffering: status.isBuffering }, !(fadingOut || fadeState));
  if (!action) return false;
  // Crossfade owns the outgoing end. The incoming song can trim its head,
  // while its tail remains eligible after the fade has finished.
  const owner = silenceOwner;
  const target = action.kind === 'head' ? action.positionSec : status.duration;
  try {
    // Seeking to the original end lets Media3 emit its normal ended event.
    // That retains repeat, sleep-at-end and the ordinary queue advance, rather
    // than synthesizing a second finish event in JS.
    if (action.kind === 'tail') {
      queuedNext = null;
      p.clearNextSource();
    }
    const result = p.seekTo(target);
    pendingSeek = { sec: target, at: Date.now() };
    usePlayerStore.setState({ positionSec: target });
    void Promise.resolve(result).catch(() => {
      if (silenceOwner === owner && ownsSilenceSession() && pendingSeek?.sec === target) pendingSeek = null;
    });
    return true;
  } catch { return false; } // Unsupported random access leaves ordinary playback intact.
}

function beginSilenceInspection(song: Song, allowLeading: boolean) {
  silenceOwner = null;
  silenceSession.clear();
  useSilenceTrim.getState().cancelInspection();
  const preferences = useSilenceTrim.getState();
  const p = activePlayer();
  if (!p || !preferences.hydrated || !preferences.enabled || remoteKind()) return;
  const identity = `silence.${++silenceGeneration}`;
  silenceOwner = { identity, load: loadToken, auth: useAuthStore.getState().auth,
    scope: profileScopeId(), player: p, songId: song.id, uri: song.url ? undefined : localSourceFor(song) };
  silenceSession.begin(identity, allowLeading);
  const owner = silenceOwner;
  const stillCurrent = () => silenceOwner === owner && ownsSilenceSession();
  void preferences.inspect(owner.uri, song.id, (bounds) => {
    if (!stillCurrent() || !silenceSession.accept(identity, bounds)) return;
    applyLoop(p);
    // A queued gapless source would advance immediately on our end seek.
    // Return ownership of a trimmed end to the normal didJustFinish path.
    scheduleNextSource(true);
    applySilenceBoundary(p);
  }).then(() => {
    if (!stillCurrent()) return;
    const next = nextIndex(false);
    const following = next == null ? undefined : usePlayerStore.getState().queue[next];
    if (following && following.id !== song.id) {
      void prefetchSilenceBounds(localSourceFor(following), stillCurrent);
    }
  });
}

/** Reanalysis on demand must never move a listener back to the song's start. */
export function inspectCurrentSilence() {
  const song = currentSong(usePlayerStore.getState());
  if (song) beginSilenceInspection(song, false);
}

/** Now playing / history + syncs the queue on track change. */
function onTrackChanged(song: Song) {
  if (!longFormOwner || longFormOwner.songId !== song.id || longFormOwner.scope !== profileScopeId()) beginLongFormTrack(song);
  const playback = usePlayerStore.getState();
  beginSilenceInspection(song, playback.isPlaying && playback.positionSec < 0.05);
  playbackOutage.trackChanged(song.id);
  if (!playbackOutage.waiting) clearBackgroundRetryTimer();
  // Whatever the last stream announced was about the last stream. The
  // notification was built from it moments ago (this runs right after
  // `applyLockScreen`), so it has to be told again, or a station with nothing
  // to say would keep showing the previous one's track.
  if (usePlayerStore.getState().streamInfo) {
    usePlayerStore.setState({ streamInfo: null });
    const p = activePlayer();
    if (p && lockOwner === p) applyLockScreen(p, song);
  }
  // Only "I'm listening to this"; playback counts only when crossing the
  // threshold. Nothing is sent offline: a server account with no connection has
  // no one to tell. A track can also be loaded without playing (the queue
  // restored on reopen, the undo of a stop), and that is not a listen starting.
  const st = usePlayerStore.getState();
  // Not while the app is still opening: the queue coming back is not somebody
  // listening, and this is a request to the server (see the block above).
  if (!bootQuiet) reportState(st.isPlaying ? 'starting' : 'paused', song, st.positionSec);
  usePlayHistory.getState().record(song);
  // Warm up lyrics for what is playing. The next song's are warmed too, so
  // swiping in the player shows its card instantly, but a few seconds later:
  // a track change is the busiest moment there is, and the phone only holds a
  // handful of connections to the server at once, so speculative requests sent
  // right then put themselves in front of what the screens are waiting for
  // (#50). Nobody swipes to the next lyrics in the first five seconds.
  if (!bootQuiet && AppState.currentState === 'active') prefetchLyrics(song);
  if (nextLyricsTimer) clearTimeout(nextLyricsTimer);
  nextLyricsTimer = setTimeout(() => {
    if (AppState.currentState !== 'active') return;
    const { queue, index } = usePlayerStore.getState();
    if (queue.length > 1) prefetchLyrics(queue[(index + 1) % queue.length]);
  }, NEXT_LYRICS_DELAY_MS);
  scheduleSync();
  warmUpcoming();
  useSongCache.getState().touch(song.id);
  cacheUpcoming();
  // The mix only grows when the queue is running out under somebody who is
  // listening, and asking the server for it is not work for the cold start.
  if (!bootQuiet) void maybeQueueAutoplay();
  // Casting: reflect the new track in the media session (lock/volume).
  syncCastMedia();
}

// ── Song cache (#180) ─────────────────────────────────────────────────────────

/**
 * Asks the cache for the next song and the one playing, in that order: the
 * next one fetched ahead plays from the phone instead of being streamed.
 */
function cacheUpcoming() {
  if (bootQuiet || !useSettings.getState().songCache) return;
  const { auth, offline } = useAuthStore.getState();
  // A renderer fetches from the server itself; nothing plays on the phone.
  if (!auth || offline || remoteKind()) return;
  const st = usePlayerStore.getState();
  const current = st.queue[st.index];
  if (!current) return;
  const ni = nextIndex(false);
  const next = ni == null ? undefined : st.queue[ni];
  const songs = next && next.id !== current.id ? [next, current] : [current];
  useSongCache.getState().want(songs, streamTargetFor);
}

// The next track may already sit in the native player as a stream: once its
// copy lands it is queued again, from the phone.
useSongCache.subscribe((s, prev) => {
  const id = queuedNext?.id;
  if (!id || s.entries === prev.entries) return;
  if (s.entries[id] && !prev.entries[id]) scheduleNextSource(true);
});

// ── Preload upcoming tracks (warms up the stream in advance) ──────────────────
// For proxies like Octo Fiesta that fetch the track on demand: asking for the
// next few in advance leaves them cached before playback arrives. Off by
// default; a normal server only gets extra transcodes out of it.
//
// Reaching the server is not enough. The request has to be held open until it
// answers, or Octo Fiesta cancels the download and throws away what it wrote
// (see `WARM_TIMEOUT_MS`).
//
// And the window also moves when a song is put next, not only on a track
// change: warming only on the change left the song somebody had just asked for
// as the one nobody warmed (#137). The queue is watched for that at the bottom
// of this file.
const PRELOAD_AHEAD = 5;

function warmUpcoming() {
  if (bootQuiet) return; // see the boot window: nothing speculative on the way in
  if (streamWarming.held) return; // the tapped source must reach the player first
  if (!useSettings.getState().preloadUpcoming) return;
  const auth = useAuthStore.getState().auth;
  if (!auth || useAuthStore.getState().offline) return;
  const { queue, index, repeat } = usePlayerStore.getState();
  if (queue.length <= 1) return;
  for (let i = 1; i <= PRELOAD_AHEAD; i++) {
    // 'one' doesn't change tracks; with 'all' the queue wraps around, if not cut.
    const ni = repeat === 'all' ? (index + i) % queue.length : index + i;
    if (repeat !== 'all' && ni >= queue.length) break;
    const song = queue[ni];
    // What plays from disk, and radio, don't go through the server: nothing
    // to warm.
    if (!song || song.url || localSourceFor(song)) continue;
    // Without `maxBitRate`: we warm the ORIGIN, not the transcoding. On an
    // Octo Fiesta-like proxy this still triggers the provider download (which is
    // the slow part), but does NOT lock in the transcoded session that playback
    // later uses, thus preserving seek (with the identical stream URL, that
    // first request would make it non-seekable and dragging would restart the
    // track). On a normal server, it also avoids extra transcodes.
    streamWarming.enqueue(song.id, streamUrl(auth, song.id), auth);
  }
}

/**
 * How long a warm may sit waiting for the first byte. It used to be four
 * seconds, which is what made all of this do nothing on the proxy it was
 * written for (#137): Octo Fiesta's `/rest/stream` only answers once it has
 * pulled the whole track from the provider, and it hands the download the
 * request's own cancellation token. Hanging up at four seconds cancelled the
 * download and deleted the half-written file, so nothing was cached and the
 * track was fetched from scratch when playback reached it. Waiting costs
 * nothing: until those headers arrive the server has sent no bytes.
 */
const WARM_TIMEOUT_MS = 120_000;

/**
 * Single warming point, and only one at a time.
 *
 * The request is what matters, not the answer: on a proxy that fetches from a
 * provider, being asked for the track is what makes it go and get it. `Range`
 * keeps the reply to two bytes on a server that honours it, and the body is
 * never read on any server, so this stays cheap in data however long it waits.
 *
 * Serial because of what waiting means now. The phone holds a handful of
 * connections to the server at once, and five speculative requests each able
 * to hold one for two minutes would sit in front of the covers and the lists
 * the screens are waiting for, which is the very thing #50 was about. One at a
 * time, in window order, so the song coming next is the one warming.
 */
const streamWarming = new StreamWarming<SubsonicAuth>({
  timeoutMs: WARM_TIMEOUT_MS,
  gate: playbackLoadGate,
  canRequest: (owner, id) => {
    const { auth, offline } = useAuthStore.getState();
    if (bootQuiet || offline || auth !== owner || !useSettings.getState().preloadUpcoming) return false;
    // A queued task can outlive a reorder, removal, skip or newly downloaded
    // copy. Recheck this short window after its shared connection slot arrives.
    const { queue, index, repeat } = usePlayerStore.getState();
    if (queue.length <= 1) return false;
    for (let ahead = 1; ahead <= PRELOAD_AHEAD; ahead++) {
      const next = repeat === 'all' ? (index + ahead) % queue.length : index + ahead;
      if (next >= queue.length) break;
      const song = queue[next];
      if (song?.id === id && !song.url && !localSourceFor(song)) return true;
    }
    return false;
  },
  // expo/fetch remains available during background audio playback. The
  // coordinator aborts after headers so an ignored Range never streams a song.
  request: (url, signal) => expoFetch(url, { headers: { Range: 'bytes=0-1' }, signal }),
  onEvent: (event) => bump(event === 'asked' ? 'preload · asked the server'
    : event === 'ready' ? 'preload · server ready' : 'preload · no answer'),
});

playbackLoadGate.onOpen(() => warmUpcoming());

function resetWarmed() { awaitingSpeculativeSource = null; streamWarming.reset(); }

// ── Autoplay: when nearing the end of the queue, enqueue similar songs ──────
// (Spotify-like). Online only, with the setting enabled (or in radio mode) and
// without repeating request for the same last song.
let autoplayFetchedFor: string | null = null;
/**
 * The round that is fetching right now, so a second caller waits for it instead
 * of being told there is nothing.
 *
 * Starting a mix asks twice within the same tick: loading the seed sends the
 * track-change round off on its own, and `startRadio` then asks again so it can
 * report whether anything was found. The second used to see the tail already
 * marked and return empty-handed, `startRadio` measured a queue of one, and the
 * app said it had found nothing to mix with while the first round was still in
 * the air. The mix then filled in a moment later, which is what made the
 * message so obviously wrong to anybody reading it.
 */
let autoplayRound: Promise<void> | null = null;

/** Songs by the same artist that fit in one batch: what keeps a mix from
 *  turning into that artist's discography. */
const MAX_PER_ARTIST = 2;
/** Similar artists explored per batch, and songs taken from each. */
const SIMILAR_ARTISTS = 4;
const SONGS_PER_SIMILAR_ARTIST = 5;
/** Songs a batch aims for (the queue is then extended by up to 10). */
const BATCH_SIZE = 12;
const MIN_RADIO_BATCH = 6;

/**
 * Top songs by artists similar to the seed's. This is the tier that actually
 * gives a mix its range: everything else either stays on the seed's artist or
 * falls back to a whole genre.
 *
 * The similar-artist list is cached per seed because with a fixed seed (see
 * `radioSeed`) it's the same every batch and it costs a request. Servers
 * without a Last.fm agent answer nothing here, which is why the mix still needs
 * the fallback tiers below.
 */
type RadioArtist = { id: string; name: string };
let similarArtistsCache: { auth: SubsonicAuth; seedId: string; artists: RadioArtist[] } | null = null;

async function similarArtistCandidates(auth: SubsonicAuth, seed: Song): Promise<{ artists: RadioArtist[]; songs: Song[] }> {
  if (!seed.artistId) return { artists: [], songs: [] };
  if (similarArtistsCache?.auth !== auth || similarArtistsCache.seedId !== seed.id) {
    const info = await getArtistInfo(auth, seed.artistId);
    if (useAuthStore.getState().auth !== auth) return { artists: [], songs: [] };
    similarArtistsCache = { auth, seedId: seed.id, artists: info.similarArtists };
  }
  // Shuffled, not the top N: over a long mix this walks the whole list instead
  // of hammering the same four artists batch after batch.
  const { artists } = similarArtistsCache;
  const names = dealt(artists).slice(0, SIMILAR_ARTISTS);
  const lists = await Promise.all(
    names.map(({ name, id }) => getTopSongs(auth, name, SONGS_PER_SIMILAR_ARTIST, id).catch(() => [] as Song[])),
  );
  return { artists, songs: lists.flat() };
}

/**
 * Songs to extend a radio from `seed`.
 *
 * The three affinity sources are asked at once into a single pool, shuffled and
 * capped at `MAX_PER_ARTIST`: taking the first non-empty tier whole filled the
 * batch with twenty consecutive tracks by one artist. Genre and random only top
 * up what affinity left, and they are the safety net, since on Navidrome the
 * affinity tiers all go through Last.fm.
 *
 * The affinity pool is scoped in one batch on Navidrome. Random tiers
 * already query the enabled folders directly.
 */
async function radioCandidates(auth: SubsonicAuth, seed: Song, have: Set<string>): Promise<Song[]> {
  const owns = captureLyricOwner(), classify = currentContentClassifier();
  if (classify(seed) !== 'music' || seed.url) return [];
  const picked: Song[] = [];
  const seen = new Set(have);
  const perArtist = new Map<string, number>();
  const context = [seed];
  const [similar, related, own] = await Promise.all([
    getSimilarSongsForProfile(auth, seed.id, 30).catch(() => [] as Song[]),
    similarArtistCandidates(auth, seed).catch(() => ({ artists: [], songs: [] })),
    seed.artist ? getTopSongs(auth, seed.artist, 20, seed.artistId).catch(() => [] as Song[]) : [],
  ]);
  if (!owns()) return [];
  // Album siblings can supply the missing style tags for an untagged seed.
  if (!musicGenreTags(context).length && seed.albumId) {
    const album = await getAlbum(auth, seed.albumId).catch(() => null);
    if (!owns()) return [];
    context.push(...(album?.songs.filter((song) => classify(song) === 'music') ?? []));
  }
  const genres = musicGenreTags(context);
  const affinity = radioTrackAffinity(genres, [seed], related.artists);
  const untagged: Song[] = [];

  const append = (song: Song) => {
    if (seen.has(song.id)) return;
    const artist = song.artistId ?? song.artist ?? '';
    const count = perArtist.get(artist) ?? 0;
    if (count >= MAX_PER_ARTIST) return;
    perArtist.set(artist, count + 1);
    seen.add(song.id);
    picked.push(song);
  };

  /** Save possible substitutes until every pool has offered its genre matches. */
  const take = (songs: readonly Song[]) => {
    for (const song of dealt([...songs])) {
      if (picked.length >= BATCH_SIZE) return;
      if (song.url || song.unavailable || seen.has(song.id) || classify(song) !== 'music' || isDislikedSong(song)) continue;
      const tier = affinity(song);
      if (tier === 'primary') append(song);
      if (tier === 'untagged') untagged.push(song);
    }
  };

  const more = await filterSuggestedSongs(auth, [...related.songs, ...own]);
  if (!owns()) return [];
  take([...similar, ...more]);

  for (const tier of [...genres.slice(0, 3).map((genre) => () => getRandomSongs(20, genre)), () => getRandomSongs(50)]) {
    if (picked.length >= BATCH_SIZE) break;
    try {
      const tracks = await tier();
      if (!owns()) return [];
      take(tracks);
    } catch {
      continue; // this tier failed; the next one might work
    }
  }
  const fallbackLimit = Math.min(MIN_RADIO_BATCH, picked.length + MAX_UNTAGGED_RADIO_TRACKS);
  for (const song of untagged) {
    if (picked.length >= fallbackLimit) break;
    append(song);
  }
  return picked;
}

// ── The rest of the artist ─────────────────────────────────────────────────
// A queue started from an artist screen holds their popular tracks, and those
// run out. What follows used to be either silence or a mix of other people,
// neither of which is what someone pressing play on an artist asked for (#79),
// so their own catalogue goes first: album by album, oldest on, and only once
// that is exhausted does the mix get its turn.

/** Albums still to be handed over, for the artist queue being played. */
let artistFill: { href: string; albums: Album[]; next: number } | null = null;

/** The artist a queue came from, or null if it came from anywhere else. */
function artistOfQueue(sourceHref: string | null): string | null {
  const match = sourceHref?.match(/^\/artist\/([^/]+)$/);
  return match ? match[1] : null;
}

/**
 * Adds the artist's next album to the queue. True if it added anything, which
 * is the caller's cue to leave the mix alone for now.
 *
 * One album per turn on purpose: this runs when the queue is two songs from
 * the end, so an album buys another twenty minutes and the next one is fetched
 * in that time. Pulling the whole discography at once is dozens of requests for
 * someone who may well stop after the popular tracks (#50).
 */
let artistRound: { generation?: string; done: Promise<boolean> } | null = null;

function extendWithArtistCatalog(auth: SubsonicAuth, artistId: string, href: string) {
  const generation = usePlayerStore.getState().savedQueueId;
  if (artistRound && artistRound.generation === generation) return artistRound.done;
  const round = { generation, done: addNextArtistAlbum(auth, artistId, href, generation) };
  artistRound = round;
  const finish = () => {
    if (artistRound === round) artistRound = null;
  };
  void round.done.then(finish, finish);
  return round.done;
}

async function addNextArtistAlbum(auth: SubsonicAuth, artistId: string, href: string, generation?: string) {
  const owns = captureLyricOwner();
  const current = () => {
    const st = usePlayerStore.getState();
    return owns() && st.sourceHref === href && st.savedQueueId === generation;
  };
  if (artistFill?.href !== href) {
    const { albums } = await getArtist(auth, artistId);
    if (!current()) return false;
    // Oldest first, like "Play discography": once the popular tracks are done,
    // what follows is the artist's story in order.
    artistFill = {
      href,
      albums: [...albums].sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity)),
      next: 0,
    };
  }
  const fill = artistFill;
  const classify = currentContentClassifier();
  while (fill.next < fill.albums.length) {
    const album = fill.albums[fill.next];
    const { songs } = await getAlbum(auth, album.id);
    const st = usePlayerStore.getState();
    // The queue may have moved on while the server answered.
    if (!current() || artistFill !== fill) return false;
    fill.next += 1;
    const have = new Set(st.queue.map((s) => s.id));
    const fresh = songs.filter((s) => !have.has(s.id) && !s.url && !s.unavailable && !isDislikedSong(s) && classify(s) === 'music');
    // Nothing new: the album was already in the queue (it came from "Play
    // discography", or its songs are the popular ones). On to the next.
    if (fresh.length === 0) continue;
    usePlayerStore.setState({ queue: [...st.queue, ...fresh] });
    scheduleSync();
    return true;
  }
  return false;
}

async function maybeQueueAutoplay() {
  const { queue, index, repeat, radioMode, radioSeed, sourceHref, savedQueueId } = usePlayerStore.getState();
  // With repeat the queue never "runs out", so plain autoplay has no end to
  // extend past; and if 2+ songs remain, not yet.
  //
  // A mix is not that. It was started by hand and the whole point of it is that
  // it keeps arriving, so repeat does not get to stop it. Letting it was how
  // "Start mix" came back "Couldn't find anything to mix with this song" for
  // every song on any account that had left repeat on (#197): the report said
  // nothing was found, and nothing had been looked for, because this line
  // returned before a single request went out.
  if ((repeat !== 'off' && !radioMode) || index < queue.length - 2) return;
  const { auth, offline } = useAuthStore.getState();
  if (!auth || offline) return;
  if (!queue[index] || isSpokenContent(queue[index])) return;
  // Before the mix, and before the autoplay setting has a say: this is not
  // similar music, it is the artist that was asked for. A mix is left alone,
  // since there the drift is the whole point.
  const last = queue[queue.length - 1];
  const artistId = radioMode ? null : artistOfQueue(sourceHref);
  if (artistId && last) {
    try {
      if (await extendWithArtistCatalog(auth, artistId, sourceHref!)) return;
    } catch {
      // The catalogue is unreachable; the mix below is still worth a try.
    }
    const live = usePlayerStore.getState();
    if (useAuthStore.getState().auth !== auth || live.sourceHref !== sourceHref || live.savedQueueId !== savedQueueId) return;
  }
  // Radio extends even if autoplay is off: you started it manually.
  if (!useSettings.getState().autoplaySimilar && !radioMode) return;
  if (!last || last.url || isSpokenContent(last)) return;
  // Already asked for this tail: if that round is still going, its answer is
  // the answer, so wait for it rather than reporting nothing.
  if (autoplayFetchedFor === last.id) return autoplayRound ?? undefined;
  autoplayFetchedFor = last.id;
  autoplayRound = fetchAutoplay(auth, last, radioMode, radioSeed, queue);
  return autoplayRound;
}

/** One round of it: asks the server and appends what is worth appending. */
async function fetchAutoplay(
  auth: SubsonicAuth,
  last: Song,
  radioMode: boolean,
  radioSeed: Song | null,
  queue: Song[],
): Promise<void> {
  const owns = captureLyricOwner();
  const { savedQueueId, sourceHref } = usePlayerStore.getState();
  // A mix always extends from the track it was started on. Seeding off the tail
  // (which is what plain autoplay does, and rightly so) made every batch reseed
  // on the previous batch's last track, so the mix drifted arbitrarily far from
  // the song whose name the player was still showing.
  const seed = radioMode ? (radioSeed ?? last) : last;
  let similar: Song[];
  try {
    // The backup tiers (artist, genre) only in radio: normal autoplay
    // behaves as before.
    similar = radioMode
      ? await radioCandidates(auth, seed, new Set([seed.id, ...queue.map((s) => s.id)]))
      : await getSimilarSongsForProfile(auth, last.id, 20);
  } catch {
    return; // without autoplay: playback will stop at the end, as before
  }
  const st = usePlayerStore.getState();
  // The queue may have changed while the server was responding; we only add if
  // the last song is still the same.
  if (!owns() || st.savedQueueId !== savedQueueId || st.sourceHref !== sourceHref
    || st.radioMode !== radioMode || st.queue[st.queue.length - 1] !== last) return;
  const have = new Set(st.queue.map((s) => s.id));
  const classify = currentContentClassifier();
  const picked: Song[] = [];
  for (const song of similar) {
    if (song.url || song.unavailable || have.has(song.id) || isDislikedSong(song) || classify(song) !== 'music') continue;
    have.add(song.id);
    picked.push(song);
    if (picked.length === 10) break;
  }
  if (picked.length === 0) return;
  // Marked so the player can stop announcing the album or the playlist once
  // playback reaches them (`mixSeedOf`). Not in a radio: there the whole queue
  // is the mix and it already says so, and marking would have the header work
  // out a seed of its own instead of using the name the mix was started with.
  const fresh = radioMode ? picked : picked.map((s) => ({ ...s, fromMix: true }));
  usePlayerStore.setState({ queue: [...st.queue, ...fresh] });
  scheduleSync();
}

/** Next index on end/skip; null if playback should stop. */
function nextIndex(_manual: boolean, { queue, index, repeat } = usePlayerStore.getState()): number | null {
  // Offline, tracks without local file (stream-only) are skipped; online any is
  // fine. `ok` decides if an index is a candidate.
  const offline = useAuthStore.getState().offline;
  const disliked = usePlaybackAdaptations.getState().disliked.size ? scopedPlaybackAdaptations()?.disliked : undefined;
  return nextPlayable(queue, index, repeat, (i) => (!offline || playableOffline(queue[i]))
    && (queue[i].queued || !disliked?.has(queue[i].id)));
}

export function adjacentSkipIndex(state: PlayerState, direction: 'next' | 'previous'): number | null {
  if (direction === 'next') {
    const next = nextIndex(true, state);
    return next === state.index ? null : next;
  }
  const offline = useAuthStore.getState().offline;
  return previousPlayable(state.index, (i) => !!state.queue[i] && (!offline || playableOffline(state.queue[i])));
}

export function peekSkip(direction: 'next' | 'previous'): Song | null {
  const state = usePlayerStore.getState();
  if (direction === 'previous' && useSettings.getState().previousButtonMode !== 'always' && state.positionSec > 3) return null;
  const index = adjacentSkipIndex(state, direction);
  return index === null ? null : state.queue[index] ?? null;
}

// ── Gapless ─────────────────────────────────────────────────────────────────
// Advancing on `didJustFinish` fetches the next track only once the previous
// one has ended, and that connection is the gap (#8). Instead it is queued
// inside the native player (`setNextSource`, in patches/expo-audio.patch),
// which buffers it and joins them itself; the jump arrives as
// `trackTransition` and JS only follows.
//
// The join is as tight as the format allows: with no transcoding, or
// transcoding to Opus, the encoder padding is described in the file and gets
// trimmed; an MP3 or AAC generated on the fly carries no such metadata, so a
// few tens of milliseconds of encoder silence stay. The buffer gap, which is
// the audible one, goes either way.

/** Track queued in the native player, or null. The id travels along: the queue
 *  can be reordered between queueing it and getting there. */
let queuedNext: { index: number; id: string } | null = null;
let preparingNext: { player: AudioPlayer; next: Song; index: number; currentIndex: number; profile: string; owner: unknown; settings: string } | null = null;

/**
 * Point of entry for every source change. `replace()` installs a new media
 * source and drops whatever was queued behind it, so the memo can't outlive it.
 */
function replaceSource(p: AudioPlayer, source: AudioSource) {
  queuedNext = null; preparingNext = null;
  p.replace(source);
  if (activePlayer() === p) {
    activeSourceGeneration++;
    queueNeedsSource = undefined;
  }
}

/**
 * Does queueing the next track make sense right now?
 *
 * Not a preference: nobody asks to have silence put back between their songs,
 * so there is no setting for it. Crossfade is the one that turns it off, by
 * taking the change over.
 */
function gaplessReady(): boolean {
  const st = usePlayerStore.getState();
  const settings = useSettings.getState();
  // Crossfade drives the advance itself, starting the next track early on the
  // reserve player. Both cannot own the change.
  const current = st.queue[st.index];
  const next = st.queue[nextIndex(false, st) ?? -1];
  if (settings.crossfadeSec > 0 && !(current && next && followsOnAlbum(current, next))) return false;
  if (remoteKind()) return false;
  if ((transitionPreview || usePlaybackAdaptations.getState().transitions.size) && selectedTrackTransition(st, nextIndex(false))) return false;
  // 'one' repeats through the native `loop`, and "stop at end of song" needs
  // the track to end for real so its `didJustFinish` arrives.
  if (useRepeatSection.getState().section || st.repeat === 'one' || st.sleepAtSongEnd || st.chapterStop || chapterStoppedLoad === loadToken || silenceTailManaged()) return false;
  // Podcast loads restore per-episode progress and per-show playback rules.
  // A radio has no end to join anything to.
  return !!current && !current.podcastChannelId && (!current.url || !!current.cueSourceId);
}

/**
 * Queues the track that comes next in the native player, or drops the queued
 * one when it no longer applies. `force` re-queues even if it's the same track
 * (its URL changed: bitrate, format).
 */
function scheduleNextSource(force = false) {
  const p = activePlayer();
  if (!p) return;
  const st = usePlayerStore.getState();
  // Repeating one song is the native `loop`, which a source holding only part
  // of the song cannot do (see `applyLoop`). What comes after that source is
  // the same song from the beginning: queued here, the player joins them by
  // itself, so the track never ends. Letting it end instead worked, but the
  // notification showed the end of the song for the instant it took to ask for
  // it again, and the silence of that request was audible.
  // Not with "stop at end of song" pending: that one waits for the track to
  // end for real, and joining another source behind it means it never does.
  const restartSelf =
    !useRepeatSection.getState().section && st.repeat === 'one' && streamOffsetSec > 0 && !st.sleepSongsLeft && !st.chapterStop && !remoteKind();
  // Inserting behind a native item that already ended can make the inserted
  // track current. Wait for an explicit source replacement or restart.
  const awaitingSource = !!queueNeedsSource && st.savedQueueId === queueNeedsSource;
  const finished = finishedSourceGeneration === activeSourceGeneration;
  const ni = finished || awaitingSource ? null : restartSelf ? st.index : gaplessReady() ? nextIndex(false) : null;
  const next = ni == null ? null : st.queue[ni];
  if (ni == null || !next || next.url && !next.cueSourceId) {
    preparingNext = null;
    if (queuedNext) {
      queuedNext = null;
      try {
        p.clearNextSource();
      } catch {
        // ignore
      }
    }
    return;
  }
  // `force` re-queues the same track anyway: same song, different URL.
  if (!force && queuedNext && queuedNext.index === ni && queuedNext.id === next.id) return;
  const owner = useAuthStore.getState().auth, profile = profileScopeId(), settings = gaplessSettingsKey(useSettings.getState());
  const install = () => { try { p.setNextSource(sourceFor(next)); queuedNext = { index: ni, id: next.id }; } catch { queuedNext = null; } };
  if (useSettings.getState().replayGain === 'off') { preparingNext = null; install(); return; }
  if (!force && preparingNext?.player === p && preparingNext.next === next && preparingNext.index === ni && preparingNext.currentIndex === st.index && preparingNext.profile === profile && preparingNext.owner === owner && preparingNext.settings === settings) return;
  const ticket = { player: p, next, index: ni, currentIndex: st.index, profile,owner,settings }; preparingNext = ticket;
  // Remove an obsolete native item before async file/cache preparation.
  queuedNext = null; try { p.clearNextSource(); } catch { /* optional older bridge */ }
  const current = () => preparingNext === ticket && activePlayer() === p && profileScopeId() === profile && useAuthStore.getState().auth === owner
    && finishedSourceGeneration !== activeSourceGeneration && usePlayerStore.getState().index === st.index
    && usePlayerStore.getState().queue[ni] === next && gaplessSettingsKey(useSettings.getState()) === settings && !useRepeatSection.getState().section;
  void prepareLoudnessSnapshot(next,next.id !== currentSong(st)?.id,current).then(() => { if (current()) install(); }).catch(() => { if (current()) install(); }).finally(() => { if (preparingNext === ticket) preparingNext = null; });
}

/**
 * The player moved on by itself to the queued track. Nothing is loaded here:
 * it's already playing. This is the same bookkeeping `loadIndex` does around
 * its `replace()`, without the replace.
 */
function onTrackTransition() {
  const queued = queuedNext;
  queuedNext = null;
  const p = activePlayer();
  // The player moved to a track JS had already forgotten queueing. Nothing here
  // can fix it —there is no telling which song it went to— but it is worth
  // counting: from this moment the store, the notification and the car are all
  // describing the track before the one being heard, which is what a cover from
  // a neighbouring song looks like from the outside.
  if (!queued) bump('player · transition with no memo');
  if (!queued || !p) return;
  activeSourceGeneration++;
  const st = usePlayerStore.getState();
  // Follow the song, not the position: the queue may have been reordered while
  // it was waiting its turn.
  let index = queued.index;
  if (st.queue[index]?.id !== queued.id) {
    index = st.queue.findIndex((s) => s.id === queued.id);
    // It was removed from the queue while playing: there's no index to move to,
    // so the state stays put and the track end takes the normal path.
    if (index === -1) {
      bump('player · transition to a song no longer queued');
      return;
    }
  }
  const song = st.queue[index];
  // A song repeating itself is not something to walk back to: ⏮️ would have
  // spent one press per lap on the song already playing.
  if (index !== st.index) pushHistory();
  consumeQueuedOnIndexChange(index);
  pendingSeek = null;
  setStreamOffset(0, p);
  // Whole song again: from here the repeat is the native `loop`, and nothing
  // else needs queueing behind it.
  applyLoop(p);
  sourceHasLength = null; // another source: unknown until it reports
  scrobbledThisTrack = false;
  // ReplayGain is per song. Not mid-ramp (sleep fade, pause fade): setting the
  // volume here would undo it.
  if (!sleepFadeTimer && !pauseFadeTimer) p.volume = effectiveVolume(song);
  // The same player carries on with the rate it had, which is right for
  // anything gapless queues (never a station) and puts it back to 1 if this
  // song turns out to be one.
  applySpeed(p, song);
  usePlayerStore.setState({
    index,
    positionSec: 0,
    durationSec: song.duration ?? 0,
    isPlaying: true,
    ...(st.sleepSongsLeft > 1 ? songCountSleepState(st.sleepSongsLeft - 1) : {}),
    isBuffering: false,
  });
  applyLockScreen(p, song);
  onTrackChanged(song);
  if (!song.url && !localSourceFor(song)) void ensureTranscodeOffsetSupport();
  scheduleNextSource();
}

// Crossfade on/off decides who owns the advance, and the stream URL of the
// queued track depends on format and bitrate: all of them have to re-evaluate
// what is (or is no longer) waiting behind the current track.
const gaplessSettingsKey = (s: ReturnType<typeof useSettings.getState>) =>
  `${s.crossfadeSec}|${s.streamFormat}|${s.streamFormatCellular}|${s.maxBitRate}|${s.maxBitRateCellular}|${s.streamLosslessOnly}`;
let lastGaplessSettings = gaplessSettingsKey(useSettings.getState());
useSettings.subscribe((s) => {
  const key = gaplessSettingsKey(s);
  if (key === lastGaplessSettings) return;
  lastGaplessSettings = key;
  scheduleNextSource(true);
});

// ── ReplayGain (volume normalization) ────────────────────────────────────────
// A player's effective volume is always `volume` (the user's) times the
// ReplayGain factor of ITS song. Tags come from the server (and are
// preserved in downloads); without tags or with the setting off, 1.

/** Linear ReplayGain factor for a song according to the setting mode. */
function gainFactor(song: Song | null | undefined): number {
  const settings = useSettings.getState();
  let mode = settings.replayGain;
  const tags = song?.replayGain;
  const rg = tags && [tags.trackGain,tags.albumGain].some(Number.isFinite) ? tags : frozenLoudnessGain(song);
  if (mode === 'off' || !rg) return 1;
  if (mode === 'auto') {
    // Like Spotify: whole album without shuffle → album gain (preserves
    // its internal dynamics); playlists, favorites or shuffle → per track.
    const st = usePlayerStore.getState();
    mode = st.sourceHref?.startsWith('/album/') && !st.shuffle ? 'album' : 'track';
  }
  // Album mode without album gain (or vice versa): use whatever is available.
  const gain = mode === 'album' ? (rg.albumGain ?? rg.trackGain) : (rg.trackGain ?? rg.albumGain);
  if (typeof gain !== 'number' || !Number.isFinite(gain)) return 1;
  // The pre-amp rides on top of the tag: it moves the target loudness the whole
  // library normalizes to, which is the point of having one (#93).
  let f = Math.pow(10, (gain + settings.replayGainPreampDb) / 20);
  // With positive gain, don't exceed the file's peak (prevents clipping).
  const peak = mode === 'album' ? (rg.albumPeak ?? rg.trackPeak) : (rg.trackPeak ?? rg.albumPeak);
  if (typeof peak === 'number' && peak > 0) f = Math.min(f, 1 / peak);
  // Safety clamp for wild tags.
  return Math.min(Math.max(f, 0.05), 4);
}

/** Effective volume (user × ReplayGain) for the given song. */
function effectiveVolume(song: Song | null | undefined): number {
  return usePlayerStore.getState().volume * gainFactor(song);
}

// When the mode or the pre-amp changes in Settings, re-apply the volume of the
// currently playing track (outside ramps: an in-progress fade only converges to
// the new value).
const replayGainKey = (s: ReturnType<typeof useSettings.getState>) =>
  `${s.replayGain}|${s.replayGainPreampDb}`;
let lastReplayGain = replayGainKey(useSettings.getState());
useSettings.subscribe((s) => {
  if (replayGainKey(s) === lastReplayGain) return;
  lastReplayGain = replayGainKey(s);
  if (fadingOut || pauseFadeTimer) return;
  const p = activePlayer();
  if (p) p.volume = effectiveVolume(currentSong(usePlayerStore.getState()));
});

// ── Playback speed ──────────────────────────────────────────────────────────
// Playing along with a record on an instrument is the reason this exists
// (#151), so the pitch does not move with the speed: media3 stretches time
// (`shouldCorrectPitch`, which expo-audio has on by default) and a song slowed
// to three quarters is still in its own key.
//
// It is a property of the player and not of the source, so every place that
// installs a source applies it: a `replace()` keeps whatever rate the player
// was running at, but the reserve player of a crossfade or a handoff is
// another player, and it starts at 1.

/** The speeds offered, in order. 1 is the normal one, and the default. */
export const PLAYBACK_SPEEDS = MUSIC_PLAYBACK_SPEEDS;
let spokenRateRequest: { scope: string; key: string; rate: number } | undefined;

export function spokenSettingsKey(song: Song | null | undefined): string | undefined {
  return spokenPlaybackKey(song, getSongContentKind(song));
}

function speechSettingsFor(song: Song | null | undefined) {
  const key = spokenSettingsKey(song);
  return key ? getPodcastPreferences(key) : undefined;
}

/**
 * Rate a song should actually run at.
 *
 * A station arrives in real time: asking for it faster only drains the buffer
 * it is being fed and it stalls, so it always plays at 1. The choice is kept
 * either way and comes back with the next track that has a file behind it.
 */
function speedFor(song: Song | null | undefined, fallback = usePlayerStore.getState().speed): number {
  if (!song) return 1;
  // A station stalls if hurried; a podcast episode (`vod`) is a file and can.
  if (song.url && !song.vod && !song.cueSourceId) return 1;
  const key = spokenSettingsKey(song);
  const requested = spokenRateRequest;
  const speed = key && requested?.key === key && requested.scope === profileScopeId()
    ? requested.rate : (key ? getPodcastPreferences(key).speed : undefined) ?? fallback;
  return Math.min(Platform.OS === 'android' ? 3 : 2, speed);
}

/** The rate of the owned output, used by displayed clocks and listening statistics. */
export function currentPlaybackRate(state: PlayerState): number {
  return remoteKind() ? 1 : speedFor(currentSong(state), state.speed);
}

/** Older queues have no speed. Invalid persisted values must never reach native audio. */
function savedSpeed(saved: StoredQueue): number {
  if (saved.speedScope !== profileScopeId()) return 1;
  return typeof saved.speed === 'number' && Number.isFinite(saved.speed)
    ? Math.min(2, Math.max(0.5, saved.speed)) : 1;
}

/** Applies the speed of `song` to the player holding it. */
function applySpeed(p: PlaybackAudioExtensions | null, song: Song | null | undefined) {
  if (!p) return;
  try {
    // Before the rate, not after: the pitch is worked out when the rate is
    // set, so a player told to correct it afterwards keeps the old parameters.
    p.shouldCorrectPitch = true;
    p.setPlaybackRate(speedFor(song));
  } catch {
    // ignore
  }
  const spoken = speechSettingsFor(song);
  const previous = lastSpeechEffects.get(p);
  const enhanceVoice = spoken?.enhanceVoice ?? false;
  const shortenSilence = spoken?.shortenSilence ?? false;
  if ((previous?.enhanceVoice ?? false) !== enhanceVoice) {
    try { setSpeechEnhancement(p, enhanceVoice); } catch { /* Optional device effect. */ }
  }
  if ((previous?.shortenSilence ?? false) !== shortenSilence) {
    try { p.setSpokenPauseSkipping?.(shortenSilence); } catch { /* Optional native support. */ }
  }
  lastSpeechEffects.set(p, { enhanceVoice, shortenSilence });
}
const lastSpeechEffects = new WeakMap<AudioPlayer, { enhanceVoice: boolean; shortenSilence: boolean }>();

// ── Crossfade ───────────────────────────────────────────────────────────────
// When nearing the end of the track, the next one starts on the reserve player
// at volume 0 and both volumes cross (equal power curve).
// The incoming player becomes the active one from the first instant: state,
// notification and scrobble change when the fade starts, like Spotify.

let fadeTimer: ReturnType<typeof setInterval> | null = null;
let transitionPreview: { queue: Song[]; index: number; profile: string; value: TrackTransition } | null = null;
let transitionReserve: { player: AudioPlayer; queue: Song[]; index: number; next: number; value: TrackTransition } | null = null;
/** Outgoing player while a fade is in progress. */
let fadingOut: AudioPlayer | null = null;
/**
 * Data of the in-progress crossfade (null if none). Progress is calculated by
 * wall clock (`t0`), so it doesn't matter who drives it: the foreground
 * smooth `setInterval` or the `onStatus` heartbeat. The latter is what fixes
 * crossfade in the background: Android freezes setIntervals on minimize, but
 * the native `playbackStatusUpdate` keeps beating, so the volume ramp still
 * advances and the incoming track doesn't stay silent at volume 0.
 */
let fadeState: {
  incoming: AudioPlayer;
  t0: number;
  fadeSec: number;
  outGain: number;
  inGain: number;
} | null = null;

/**
 * Aborts the in-progress fade, if any: silences and stops the outgoing and
 * leaves the active one at normal volume. Called on any intervention (manual
 * track change, seek, pause, reset, remote output…) so the rest of the
 * engine operates as if there were no crossfade.
 */
function cutCrossfade() {
  // An in-progress server handoff also uses the reserve player and is also
  // an operation that any intervention (track change, seek, pause,
  // reset…) must abort: goes through here, which is the common path.
  cancelHandoff();
  transitionPreview = null;
  dropTransitionReserve();
  if (fadeTimer) {
    clearInterval(fadeTimer);
    fadeTimer = null;
  }
  fadeState = null;
  if (pauseFadeTimer) {
    clearInterval(pauseFadeTimer);
    pauseFadeTimer = null;
  }
  // And where that ramp was headed, which is the half that was being left
  // behind. `settleFade` finishes whatever is still noted here the next time
  // the app goes to the background, so a ramp this call abandoned came back
  // minutes later and landed on whatever was playing by then: the volume put
  // to zero, and if it had been a pause, the pause with it. What an
  // intervention cancels does not get to happen afterwards.
  pendingFade = null;
  // The sleep fade is also an in-progress ramp: if the user touches anything
  // (pause, seek, track change) it must be released, or it would keep lowering
  // the volume of whatever plays now. The expiry still stands and `onStatus`
  // re-arms it if still within the window.
  clearSleepFade();
  const volume = usePlayerStore.getState().volume;
  if (fadingOut) {
    try {
      fadingOut.pause();
      fadingOut.volume = volume;
    } catch {
      // ignore
    }
    fadingOut = null;
  }
  const p = activePlayer();
  if (p) p.volume = effectiveVolume(currentSong(usePlayerStore.getState()));
}

function dropTransitionReserve() {
  const prepared = transitionReserve;
  transitionReserve = null;
  if (prepared) {
    try { prepared.player.pause(); } catch { /* player already stopped */ }
  }
}

function transitionMusic(song: Song | undefined): song is Song {
  return !!song && !song.url && !isSpokenContent(song) && !!localSourceFor(song) && (song.duration ?? 0) >= 4;
}

export function currentTrackTransitionPair(songId?: string): { from: Song; to: Song } | null {
  const state = usePlayerStore.getState(), from = state.queue[state.index], next = nextIndex(false);
  const to = next === null ? undefined : state.queue[next];
  if (remoteKind() || state.repeat === 'one' || (songId && from?.id !== songId)
    || !transitionMusic(from) || !transitionMusic(to) || from.id === to.id) return null;
  return { from, to };
}

function selectedTrackTransition(state: PlayerState, next: number | null): TrackTransition | undefined {
  if (next === null || state.repeat === 'one' || state.sleepSongsLeft || state.chapterStop || useRepeatSection.getState().section) return;
  if (!transitionPreview && !usePlaybackAdaptations.getState().transitions.size) return;
  const from = state.queue[state.index], to = state.queue[next];
  if (!from || !to) return;
  const trial = transitionPreview;
  const value = trial && trial.queue === state.queue && trial.index === state.index && trial.profile === profileScopeId()
    ? trial.value : scopedPlaybackAdaptations()?.transitions.get(trackTransitionKey(from.id, to.id));
  return value && !remoteKind() && streamOffsetSec === 0 && transitionMusic(from) && transitionMusic(to)
    && validTrackTransition(value, state.durationSec || from.duration!, to.duration!) ? value : undefined;
}

/** Preview in the live queue using the same handoff used by normal playback. */
export function previewTrackTransition(fromId: string, toId: string, value: TrackTransition): boolean {
  const pair = currentTrackTransitionPair(fromId), state = usePlayerStore.getState();
  if (!pair || pair.to.id !== toId || !activePlayer() || state.sleepSongsLeft
    || state.chapterStop || useRepeatSection.getState().section || !validTrackTransition(value, pair.from.duration!, pair.to.duration!)) return false;
  state.seekTo(Math.max(0, value.outgoingSec - 4));
  transitionPreview = { queue: state.queue, index: state.index, profile: profileScopeId(), value };
  scheduleNextSource(true);
  syncPlaybackPowerPolicy();
  if (!state.isPlaying) state.toggle();
  return true;
}

function runSavedTransition(state: PlayerState, index: number, value: TrackTransition, position: number) {
  const wait = value.outgoingSec - position;
  if (wait > 4 || wait < -Math.min(1, value.fadeSec / 2)) return;
  let prepared = transitionReserve;
  if (prepared && (prepared.queue !== state.queue || prepared.index !== state.index || prepared.next !== index || prepared.value !== value)) {
    dropTransitionReserve();
    prepared = null;
  }
  if (!prepared) {
    const player = ensurePlayer(1 - activeIdx), song = state.queue[index];
    try {
      player.pause();
      replaceSource(player, sourceFor(song));
      player.loop = false;
      player.volume = 0;
      applySpeed(player, song);
      if (value.incomingSec > 0) void player.seekTo(value.incomingSec).catch(() => {});
      prepared = transitionReserve = { player, queue: state.queue, index: state.index, next: index, value };
    } catch { return; }
  }
  try {
    const status = prepared.player.currentStatus;
    if (wait > 0 || !status.isLoaded || status.isBuffering || Math.abs(status.currentTime - value.incomingSec) > 0.4) return;
    prepared.player.play();
  } catch { dropTransitionReserve(); return; }
  transitionReserve = null;
  transitionPreview = null;
  activeSourceGeneration++;
  takeOverCrossfade(state, index, prepared.player, Math.max(0.2, value.fadeSec + wait), value.incomingSec, 32);
}

// ── Seamless server handoff ──────────────────────────────────────────────────
// On a server switch the playing track points at the old host, which may be
// dead. Reloading it on the active player leaves an audible hole while the new
// host buffers, so the new stream starts on the reserve player at volume 0,
// and once it is really playing it is aligned with the old position and takes
// over. No fade on purpose: it's the same song, and crossing two nearly equal
// positions would cause phase issues.
//
// It's driven by the NATIVE event of the reserve player itself (not a timer), so
// it survives background, which is where the automatic switch happens. It's
// aborted by `cutCrossfade` (track change, seek, pause, reset…) and, if the new
// host doesn't start on time, falls back to abrupt reload: never worse than before.
let handoffToken = 0;
let handoffReserve: AudioPlayer | null = null;
let handoffSub: { remove: () => void } | null = null;

/** Aborts an in-progress handoff and releases the reserve player. */
function cancelHandoff() {
  if (!handoffSub && !handoffReserve) return;
  handoffToken++;
  if (handoffSub) {
    try {
      handoffSub.remove();
    } catch {
      // ignore
    }
    handoffSub = null;
  }
  if (handoffReserve) {
    try {
      handoffReserve.pause();
      handoffReserve.volume = usePlayerStore.getState().volume;
    } catch {
      // ignore
    }
    handoffReserve = null;
  }
}

/** Reloads the current track abruptly against the active URL and returns to its
 *  position (classic behavior; handoff fallback and the path for paused case). */
function hardReload(index: number, sec: number, autoplay: boolean) {
  void (async () => {
    await loadIndex(index, autoplay);
    if (sec > 0) seekActive(sec);
  })();
}

/** Seamless handoff of the current track to the active host (see block above). */
function handoffToNewSource(index: number, song: Song, sec: number) {
  cutCrossfade(); // releases the reserve player and cancels any previous handoff
  const oldP = activePlayer();
  if (!oldP) {
    hardReload(index, sec, true);
    return;
  }
  // With transcoded stream and timeOffset support, the new one starts right at
  // `sec` (native seek doesn't work on a real-time transcode). If not, from 0
  // and we seek: normal random access.
  const useOffset = needsOffsetSeek(song) && transcodeOffsetSupported === true;
  const startAt = useOffset ? sec : 0;
  const r = ensurePlayer(1 - activeIdx);
  const token = ++handoffToken;
  handoffReserve = r;
  try {
    replaceSource(r, sourceFor(song, startAt));
    applyLoop(r, startAt);
    applySpeed(r, song);
    r.volume = 0; // inaudible until the switch; the old one keeps playing from its buffer
    r.play();
    if (!useOffset && sec > 0) r.seekTo(sec);
  } catch {
    handoffReserve = null;
    hardReload(index, sec, true);
    return;
  }
  let ticks = 0;
  let aligned = false;
  handoffSub = r.addListener('playbackStatusUpdate', (st: AudioStatus) => {
    if (token !== handoffToken) return; // already canceled
    ticks += 1;
    const ready = st.playing && st.isLoaded && !st.isBuffering && (st.currentTime ?? 0) > 0;
    if (!ready) {
      // ~6 s (12 ticks of 500 ms): the new host doesn't start → abrupt reload.
      if (ticks > 12) {
        cancelHandoff();
        hardReload(index, sec, true);
      }
      return;
    }
    // First instant the new one is playing: bring it to where the old one is NOW
    // (it advanced while loading) and wait one tick for it to arrive, to avoid
    // repeating or skipping audio. With offset the start already matches: no re-request.
    if (!aligned && !useOffset) {
      aligned = true;
      try {
        r.seekTo(oldP.currentTime ?? sec);
      } catch {
        // ignore
      }
      return;
    }
    // Ready and aligned: instant switch. First flip the active so the new one
    // already feeds state; this way the old one's pause (which emits
    // playing=false) is ignored and the play button doesn't flicker.
    handoffSub?.remove();
    handoffSub = null;
    handoffReserve = null;
    handoffToken += 1;
    try {
      r.volume = effectiveVolume(song);
    } catch {
      // ignore
    }
    activeIdx = 1 - activeIdx;
    setStreamOffset(useOffset ? startAt : 0, r);
    try {
      oldP.pause();
      oldP.volume = usePlayerStore.getState().volume;
    } catch {
      // ignore
    }
    usePlayerStore.setState({ isBuffering: false });
    applyLockScreen(r, song);
  });
}

/** If it's time (setting active and ≤ N seconds left), starts the crossfade. */
function maybeStartCrossfade(status: AudioStatus) {
  const fadeSec = useSettings.getState().crossfadeSec;
  // `handoffReserve`: a server handoff is using the reserve player.
  if (fadingOut || handoffReserve || !status.playing) return;
  if (fadeSec <= 0 && !transitionPreview && !transitionReserve && !usePlaybackAdaptations.getState().transitions.size) return;
  const st = usePlayerStore.getState();
  // Same cases excluded by normal advance, plus those with no predictable end
  // (radio) or where a fade makes no sense (very short tracks).
  if (st.repeat === 'one' || st.sleepSongsLeft || st.chapterStop) return;
  // Nor during sleep fade: two ramps on the same volume, and the crossfade
  // would start the incoming at full volume on the way to silence.
  if (sleepFadeTimer) return;
  const ni = nextIndex(false);
  const saved = selectedTrackTransition(st, ni);
  if (saved && ni !== null) {
    runSavedTransition(st, ni, saved, status.currentTime ?? 0);
    return;
  }
  dropTransitionReserve();
  if (fadeSec <= 0) return;
  const current = st.queue[st.index];
  const duration = silenceEffectiveEnd(st.durationSec);
  if (!current || current.url || duration < fadeSec + 5) return;
  // What is left of the track measured in seconds of clock, which is what the
  // fade is made of: at 1.5× the last nine seconds of music are six of ramp,
  // and comparing the two straight started the fade while there was still a
  // third of it left to play.
  const remaining =
    (duration - (streamOffsetSec + (status.currentTime ?? 0))) / speedFor(current);
  if (remaining <= 0 || remaining > fadeSec) return;
  if (ni == null) return;
  const next = st.queue[ni];
  if (!next || (next.url && !next.cueSourceId) || followsOnAlbum(current, next)) return;
  startCrossfade(ni, Math.min(fadeSec, remaining));
}

function startCrossfade(index: number, fadeSec: number) {
  const st = usePlayerStore.getState();
  const song = st.queue[index];
  if (!song) return;
  const p = ensurePlayer(1 - activeIdx);
  try {
    replaceSource(p, sourceFor(song));
    p.loop = false;
    p.volume = 0;
    applySpeed(p, song);
    p.play();
  } catch {
    return; // no crossfade: the normal track end will do the change
  }
  takeOverCrossfade(st, index, p, fadeSec, 0);
}

function takeOverCrossfade(st: PlayerState, index: number, p: AudioPlayer, fadeSec: number, startSec: number, interval?: number) {
  const outgoingSong = st.queue[st.index], song = st.queue[index], out = activePlayer();
  pushHistory();
  consumeQueuedOnIndexChange(index);
  fadingOut = out;
  activeIdx = 1 - activeIdx;
  setStreamOffset(0, p); // the incoming track starts from the beginning
  sourceHasLength = null; // and it's another source: unknown until it loads
  scrobbledThisTrack = false;
  usePlayerStore.setState({
    index,
    positionSec: startSec,
    durationSec: song.duration ?? 0,
    isPlaying: true,
  });
  applyLockScreen(p, song);
  onTrackChanged(song);
  // Each end of the fade points to the effective volume of ITS song
  // (ReplayGain per track); the user volume is read live on each tick.
  runFade(p, fadeSec, gainFactor(outgoingSong), gainFactor(song), interval);
}

/**
 * Advances the crossfade one step according to elapsed time: crosses the
 * volumes (equal power curve, the sum is perceived as constant) and, at the
 * end, shuts off the outgoing and closes the fade. It's idempotent and without
 * its own state, so both the foreground `setInterval` and the `onStatus`
 * backup can call it without stepping on each other.
 */
function tickFade() {
  if (!fadeState) return;
  const { incoming, t0, fadeSec, outGain, inGain } = fadeState;
  const x = Math.min(1, (Date.now() - t0) / (fadeSec * 1000));
  const volume = usePlayerStore.getState().volume;
  const out = fadingOut;
  try {
    if (out) out.volume = volume * outGain * Math.cos((x * Math.PI) / 2);
    incoming.volume = volume * inGain * Math.sin((x * Math.PI) / 2);
  } catch {
    // ignore
  }
  if (x >= 1) {
    if (fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
    if (out) {
      try {
        out.pause();
        out.volume = volume;
      } catch {
        // ignore
      }
    }
    if (fadingOut === out) fadingOut = null;
    fadeState = null;
  }
}

/**
 * Starts the fade: `fadingOut` was already set by `startCrossfade`. The 200 ms
 * `setInterval` drives the smooth ramp in foreground; in background it freezes
 * and the `onStatus` heartbeat takes over (see `fadeState`).
 */
function runFade(
  incoming: AudioPlayer,
  fadeSec: number,
  outGain: number,
  inGain: number,
  interval = 200,
) {
  if (fadeTimer) clearInterval(fadeTimer);
  fadeState = { incoming, t0: Date.now(), fadeSec, outGain, inGain };
  fadeTimer = setInterval(tickFade, interval);
}

// ── Short fade on pause/resume (only in-app controls) ────────────────────────
// System play/pause (notification, lock screen, Android Auto, headphones)
// go through native and stay instant, which is expected there.

let pauseFadeTimer: ReturnType<typeof setInterval> | null = null;

/** The ramp in flight, so it can be closed out before its timer stops running. */
let pendingFade: { p: AudioPlayer; to: number; onDone?: () => void } | null = null;

/**
 * Whether a volume ramp can be run at all.
 *
 * It is a `setInterval`, and JS timers do not run reliably once Android has put
 * the app in the background. A ramp that stalls half way through is not a
 * cosmetic loss: what pauses the player lives in its completion, so the
 * speakers keep playing while everything on screen says paused, and on the way
 * back in the volume stays at zero, so the song runs silently with its progress
 * bar moving (#140). Backgrounded, the change is made outright.
 */
function pauseRampDuration(): number {
  return AppState.currentState === 'active' ? useSettings.getState().pauseFadeMs : 0;
}

/** Ends the ramp in flight where it was headed, and runs what was waiting on
 *  it. For the moment the app leaves the foreground: whatever is left of a ramp
 *  from then on may never run. */
function settleFade() {
  const fade = pendingFade;
  if (!fade) return;
  if (pauseFadeTimer) {
    clearInterval(pauseFadeTimer);
    pauseFadeTimer = null;
  }
  pendingFade = null;
  try {
    fade.p.volume = fade.to;
  } catch {
    // ignore
  }
  fade.onDone?.();
}

/** Linear ramp of `p`'s volume from `from` to `to` over the chosen duration; when done
 *  calls `onDone`. Cancels any previous pause/resume ramp. */
function fadeVolume(p: AudioPlayer, from: number, to: number, duration: number, onDone?: () => void) {
  if (pauseFadeTimer) {
    clearInterval(pauseFadeTimer);
    pauseFadeTimer = null;
  }
  pendingFade = { p, to, onDone };
  const t0 = Date.now();
  pauseFadeTimer = setInterval(() => {
    const x = Math.min(1, (Date.now() - t0) / duration);
    try {
      p.volume = from + (to - from) * x;
    } catch {
      // ignore
    }
    if (x >= 1) {
      if (pauseFadeTimer) clearInterval(pauseFadeTimer);
      pauseFadeTimer = null;
      pendingFade = null;
      onDone?.();
    }
  }, 25);
}

// After a seek, the native player keeps emitting states with the old position
// until the seek completes; if allowed through, the UI (slider, karaoke lyrics)
// would bounce to the old position and jump back. While the seek is pending, the
// requested position is held and crossfade is not evaluated (an old state near
// the end would falsely trigger it).
let pendingSeek: { sec: number; at: number } | null = null;

/** expo-audio state listener: progress, play/pause and track end. */
// ── Server-down detection during playback ───────────────────────────────────
// autoUrl reacts to the network changing and to Home failing, so a server going
// down mid-track goes unnoticed. A stall says it: a stream stuck buffering with
// the position not moving asks for a probe.
//
// It is also the shape a bad connection takes when it does not fail outright,
// the socket open and nothing arriving, so past `STALL_FALLBACK_MS` the
// downloaded file takes over (see `onPlaybackError` for the failing case).
const STALL_PROBE_MS = 6000;
const STALL_FALLBACK_MS = 15000;
let stallSince = 0;
let stallPos = -1;
let stallProbed = false;
let stallFellBack = false;

function maybeDetectStall(intendPlay: boolean, buffering: boolean, positionSec: number): void {
  const st = usePlayerStore.getState();
  const song = st.queue[st.index];
  // Only applies online and to tracks coming from the server via streaming
  // (what plays from disk does not depend on the server).
  const streamed = !!song && !song.url && !localSourceFor(song);
  if (useAuthStore.getState().offline || !intendPlay || !streamed || !buffering) {
    stallSince = 0;
    stallProbed = false;
    stallFellBack = false;
    stallPos = positionSec;
    return;
  }
  // If the position advances, it's a normal rebuffer, not a stall.
  if (Math.abs(positionSec - stallPos) > 0.5) {
    stallSince = 0;
    stallProbed = false;
    stallFellBack = false;
    stallPos = positionSec;
    return;
  }
  const now = Date.now();
  if (stallSince === 0) {
    stallSince = now;
    return;
  }
  if (!stallProbed && now - stallSince >= STALL_PROBE_MS) {
    stallProbed = true; // once per stall; autoUrl already retries
    checkAutoUrlNow();
  }
  // Fifteen seconds of a stream that is not arriving, with the song sitting on
  // the disk: play that instead, from where it stopped. Only once per stall, and
  // only for a song that has a file. For the rest there is nothing to move to,
  // and the probe above is already asking whether the server is there at all.
  if (!stallFellBack && now - stallSince >= STALL_FALLBACK_MS && song && copyOnPhone(song)) {
    stallFellBack = true;
    bump('player · fell back to the file after a stall');
    failedSource.set(song.id, 'stream');
    void reloadCurrent(positionSec, true);
    return;
  }
  if (!stallFellBack && now - stallSince >= STALL_FALLBACK_MS && song && AppState.currentState !== 'active') {
    stallFellBack = true;
    saveQueueLocal(true);
    rememberPlaybackOutage(song.id, positionSec, true);
  }
}

// ── When the player cannot play what it was given ────────────────────────────
// media3 reports it (`error` on the status), and nothing here used to read it:
// the app kept its playing state, the position stopped moving, and that was the
// whole of it. A stream cut off by a bad connection and a downloaded file that
// is no longer readable both ended the same way, as silence waiting for
// somebody to press the next track.

/** Which track the attempts below belong to, and how many it has had. */
let errorTrackId: string | null = null;
let errorAttempts = 0;
/** Two: enough to ride out a hiccup, few enough not to retry a dead source. */
const MAX_ERROR_ATTEMPTS = 2;

const playbackOutage = new PlaybackOutage();
let backgroundRetryTimer: ReturnType<typeof setTimeout> | null = null;
let stoppingFailedPlayback = false;

function recoveryTargetIndex(ticket: PlaybackRecoveryTicket) {
  return playbackOutage.targetIndex(ticket, usePlayerStore.getState(), !!remoteKind());
}

/** This stop records a failed connection; a later network edge may resume it. */
function stopFailedPlayback() {
  cancelSpeculativePriority();
  stoppingFailedPlayback = true;
  try {
    usePlayerStore.setState({ isPlaying: false, isBuffering: false });
  } finally {
    stoppingFailedPlayback = false;
  }
}

function clearBackgroundRetryTimer() {
  if (backgroundRetryTimer) clearTimeout(backgroundRetryTimer);
  backgroundRetryTimer = null;
}

/** Explicit controls own playback, including an already pending async reload. */
let silentResumeTimer: ReturnType<typeof setTimeout> | null = null;
let silentResumeGeneration = 0;

function cancelSilentResume() {
  silentResumeGeneration++;
  if (silentResumeTimer) clearTimeout(silentResumeTimer);
  silentResumeTimer = null;
}

function checkSilentResume(player: AudioPlayer, previousPosition: number) {
  const initial = usePlayerStore.getState(), song = currentSong(initial);
  if (!song || (song.url && !song.cueSourceId) || pendingSeek) return;
  const owner = queueRequestOwner(), intent = listeningIntent, generation = ++silentResumeGeneration;
  const sameRequest = () => generation === silentResumeGeneration && listeningIntent === intent
    && owner.seek === resumeSeekGeneration && owner.auth === useAuthStore.getState().auth
    && owner.offline === useAuthStore.getState().offline && owner.offlineSource === useAuthStore.getState().offlineSource
    && profileScopeId() === owner.scope && usePlayerStore.getState().index === owner.index
    && usePlayerStore.getState().queue[owner.index] === song && activePlayer() === player && !remoteKind();
  silentResumeTimer = setTimeout(() => {
    silentResumeTimer = null;
    if (!sameRequest() || loadToken !== owner.load || pendingSeek || playbackOutage.pending) return;
    try {
      const now = player.currentStatus;
      if (playbackIsRunning(now) || now.isBuffering || !now.isLoaded || now.didJustFinish || now.error
        || Math.abs(streamOffsetSec + now.currentTime - previousPosition) >= 0.25) return;
    } catch { return; }
    bump('player · recovering silent resume');
    const recoveryLoad = owner.load + 1;
    const stillCurrent = () => sameRequest() && (loadToken === owner.load || loadToken === recoveryLoad);
    void loadIndex(owner.index, true, undefined, {
      seconds: previousPosition, requestOffset: needsOffsetSeek(song), current: stillCurrent,
    }).catch(() => {});
  }, 1500);
}

function cancelPlaybackRecovery() {
  if (openListLoad) { openListLoad.abort(); loadToken++; }
  cancelSilentResume();
  if (playbackOutage.pending) loadToken++;
  playbackOutage.cancel();
  clearBackgroundRetryTimer();
}

function recoveryContext() {
  const st = usePlayerStore.getState();
  return {
    songId: st.queue[st.index]?.id ?? null,
    isPlaying: st.isPlaying,
    background: AppState.currentState !== 'active' || isLiveRadio(currentSong(st)),
    remote: !!remoteKind(),
  };
}

function reconnectRadio(song: Song, wasPlaying: boolean): boolean {
  if (!wasPlaying || !isLiveRadio(song) || remoteKind() || isManualOffline()) return false;
  if (playbackOutage.remember(song.id, 0, Date.now(), true, RADIO_RECONNECT_DELAYS.length)) {
    scheduleBackgroundRetry(RADIO_RECONNECT_DELAYS[0]);
  }
  usePlayerStore.setState({ isPlaying: true, isBuffering: true });
  return true;
}

function rememberPlaybackOutage(songId: string, positionSec: number, background: boolean) {
  if (playbackOutage.remember(songId, positionSec, Date.now(), background)) {
    scheduleBackgroundRetry(BACKGROUND_RETRY_FIRST_MS);
  }
}

function scheduleBackgroundRetry(delay: number) {
  clearBackgroundRetryTimer();
  backgroundRetryTimer = setTimeout(() => {
    backgroundRetryTimer = null;
    void retryInBackground();
  }, delay);
}

async function retryInBackground() {
  const wasWaiting = playbackOutage.waiting;
  const context = recoveryContext();
  if (isLiveRadio(currentSong(usePlayerStore.getState())) && isManualOffline()) {
    cancelPlaybackRecovery();
    stopFailedPlayback();
    return;
  }
  const ticket = playbackOutage.retry(context);
  if (!ticket) {
    if (wasWaiting && playbackOutage.pending && context.background && context.isPlaying && !context.remote) {
      stopFailedPlayback();
      if (isLiveRadio(currentSong(usePlayerStore.getState()))) useToast.getState().show(tg("Couldn't play the song"));
    }
    return;
  }
  bump('player · retrying the track in background');
  try {
    await reloadCurrent(ticket.positionSec, true, ticket);
  } catch {
    // A later round can retry; explicit controls invalidate this ticket.
  }
  if (playbackOutage.waiting && playbackOutage.owns(ticket)) {
    const delay = isLiveRadio(currentSong(usePlayerStore.getState()))
      ? RADIO_RECONNECT_DELAYS[playbackOutage.rounds] ?? RADIO_RECONNECT_DELAYS[3]
      : BACKGROUND_RETRY_MS;
    scheduleBackgroundRetry(delay);
  }
}

async function resumeAfterNetworkReturn() {
  if (isLiveRadio(currentSong(usePlayerStore.getState())) && isManualOffline()) return;
  const ticket = playbackOutage.networkReturned(recoveryContext(), Date.now());
  if (!ticket) return;
  clearBackgroundRetryTimer();
  bump('player · resuming after the network came back');
  try {
    await reloadCurrent(ticket.positionSec, true, ticket);
  } catch {
    // Another native error can enter the bounded wait again.
  }
}

/**
 * The error in its own words, with anything that looks like an address taken
 * out: this is counted, and counts are what the Diagnostics report is made of.
 * A stream URL carries the credentials, so none of them can go in it.
 */
function errorTag(message: string): string {
  const clean = message
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, 'url')
    .replace(/\/[\w./-]{16,}/g, 'path')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
}

/**
 * Answers a playback failure: the other copy of the song if it has one, a
 * second go at the same one if it does not, and the truth if neither sounds.
 *
 * Deliberately not the next track. A failure that skips walks a whole album in
 * silence, and the one thing the person watching needs to know is that this
 * song is not playing, which a toast says and an advancing queue hides.
 */
function onPlaybackError(message: string, wasPlaying: boolean): void {
  const st = usePlayerStore.getState();
  const song = st.queue[st.index];
  bump(`player · playback error (${errorTag(message)})`);
  if (!song) return;
  if (retryableRadioError(message) && reconnectRadio(song, wasPlaying)) return;
  if (isLiveRadio(song) && (isManualOffline() || !retryableRadioError(message))) {
    cancelPlaybackRecovery();
    stopFailedPlayback();
    useToast.getState().show(tg("Couldn't play the song"));
    return;
  }
  if (errorTrackId !== song.id) {
    errorTrackId = song.id;
    errorAttempts = 0;
  }
  note(
    `playback error: ${errorTag(message)} · ${song.id} · ${localSourceFor(song) ? 'file' : 'stream'} · attempt ${errorAttempts + 1}`,
  );
  if (errorAttempts >= MAX_ERROR_ATTEMPTS) {
    bump('player · gave up on the track');
    cancelSpeculativePriority();
    saveQueueLocal(true);
    // A paused/local/broken file is not a network outage. Leave automatic
    // recovery only to an online stream the user actually wanted to hear.
    if (wasPlaying && !remoteKind() && !useAuthStore.getState().offline && !song.url && !localSourceFor(song)) {
      const background = AppState.currentState !== 'active';
      rememberPlaybackOutage(song.id, st.positionSec, background);
      if (background) return;
    }
    stopFailedPlayback();
    useToast.getState().show(tg("Couldn't play the song"));
    return;
  }
  errorAttempts++;
  if (song.podcastChannelId && podcastFile(song)) {
    const token = loadToken, scope = profileScopeId();
    void usePodcastDownloads.getState().forgetIfMissing(song).catch(() => false).then(() => {
      if (token !== loadToken || scope !== profileScopeId() || currentSong(usePlayerStore.getState())?.id !== song.id) return;
      void reloadCurrent(st.positionSec, wasPlaying);
    });
    return;
  }
  // The other copy, and only the first time round: once it is marked, what just
  // failed IS the other copy, and swapping back would be a loop.
  if (!failedSource.has(song.id) && !song.url) {
    const { auth, offline } = useAuthStore.getState();
    if (localSourceFor(song)) {
      // The phone's own library has no stream behind it, and neither has a
      // download with no connection: the mark is only worth putting on when
      // there is somewhere else to play from. A song of the phone's own is the
      // one with a `localUri` and no download: the mark of a download built
      // offline is that same field (see `markUnplayableOffline`), and behind
      // that one there is a server.
      const phoneOnly = !!song.localUri && !copyOnPhone(song);
      if (!phoneOnly && auth && !offline) failedSource.set(song.id, 'file');
      // And a download whose file is not there at all should stop being
      // promised, by its badge and by the catalog behind it.
      void useDownloads.getState().forgetIfMissing(song.id);
      void useSongCache.getState().forgetIfMissing(song.id);
    } else if (copyOnPhone(song)) {
      failedSource.set(song.id, 'stream');
    }
  }
  void reloadCurrent(isLiveRadio(song) ? 0 : st.positionSec, wasPlaying);
}

/** Installs the current track again, at the second it had got to. */
async function reloadCurrent(atSec: number, autoplay: boolean, recoveryTicket?: PlaybackRecoveryTicket): Promise<void> {
  const { index, queue } = usePlayerStore.getState();
  const song = queue[index];
  if (!song) return;
  if (!(await loadIndex(index, autoplay, recoveryTicket))) return;
  // `loadIndex` starts the song at zero, which is right for everything else
  // that calls it: what failed here was in the middle of one. And only if it is
  // still the same song, since anything the person did while this loaded owns
  // the player now.
  const now = usePlayerStore.getState();
  if (recoveryTicket && recoveryTargetIndex(recoveryTicket) === null) return;
  if (now.queue[now.index]?.id !== song.id) return;
  if (atSec > 0) {
    seekActive(atSec, recoveryTicket ? () => recoveryTargetIndex(recoveryTicket) !== null : undefined);
    usePlayerStore.setState({ positionSec: atSec });
  }
}

/** When the last status was taken in, and how close a next one means a pile. */
let lastStatusAt = 0;
const BACKLOG_GAP_MS = 200;
const BACKGROUND_POSITION_PUSH_MS = 5000;
let lastBackgroundPositionPush = 0;

let longFormOwner: { songId: string; scope: string; bookScope: string; version: number; pendingResume: boolean } | undefined;
let resumeSeekGeneration = 0;
let longFormInitialized = false;
let lastPodcastSample: { song: Song; position: number; duration: number; playing: boolean; scope: string; version: number } | undefined;
/** Actual installed/selected sources only; historical queue entries may be cleaned. */
export function getPodcastStoragePlaybackSongs(): Song[] {
  const state = usePlayerStore.getState(), found = new Map<string, Song>();
  const add = (song: Song | null | undefined) => { if (song?.podcastChannelId) found.set(song.id, song); };
  add(currentSong(state));
  if (queuedNext) add(state.queue.find((song) => song.id === queuedNext!.id));
  if (longFormOwner?.scope === profileScopeId()) {
    add(state.queue.find((song) => song.id === longFormOwner!.songId));
    if (lastPodcastSample?.scope === longFormOwner.scope && lastPodcastSample.song.id === longFormOwner.songId)
      add(lastPodcastSample.song);
  }
  return [...found.values()];
}
/** Only an accepted source may supply user bookmarks; a speculative queue's zero is not playback. */
export function longAudioPlaybackSample() {
  const state = usePlayerStore.getState(), song = currentSong(state), owner = longFormOwner;
  if (!song || song.url || song.vod || song.podcastChannelId || !owner || owner.pendingResume
    || owner.songId !== song.id || owner.scope !== profileScopeId() || owner.bookScope !== audiobookProfileScope()) return undefined;
  return { song, scope: owner.bookScope, position: state.positionSec, duration: state.durationSec,
    playing: state.isPlaying, buffering: state.isBuffering };
}
export function playbackUserSeekVersion() { return resumeSeekGeneration; }
const audiobookTracker = new AudiobookProgressTracker({
  remember: (...args) => useAlbumProgress.getState().remember(...args),
  clearAlbum: (...args) => useAlbumProgress.getState().clearAlbum(...args),
  flush: () => useAlbumProgress.getState().flush(),
});
function flushPodcastSample() {
  const previous = lastPodcastSample;
  if (previous) void writePodcastProgress(previous.song, previous.position, previous.duration, previous.scope, previous.version, true).catch(() => {});
}
function beginLongFormTrack(song: Song, scope = profileScopeId(), version = podcastProgressVersion(song, scope), pendingResume = false) {
  audiobookTracker.begin(); flushPodcastSample(); lastPodcastSample = undefined;
  longFormOwner = { songId: song.id, scope, bookScope: audiobookProfileScope(), version, pendingResume };
}
function parkLongFormSource() {
  void audiobookTracker.flush().catch(() => {}); flushPodcastSample();
  const previous = longFormOwner; longFormOwner = undefined;
  return previous;
}
function currentAudiobookSample(): AudiobookSample {
  const state = usePlayerStore.getState(), song = currentSong(state), owner = longFormOwner;
  const owned = !!song && owner?.songId === song.id && owner.scope === profileScopeId();
  return { scope: owner?.bookScope ?? audiobookProfileScope(), albumId: owned ? song.albumId : undefined,
    trackId: owned ? song.id : undefined, positionSec: state.positionSec, playing: owned && state.isPlaying,
    enabled: useSettings.getState().saveAudiobookProgress, audiobook: owned && isAudiobookTrack(song) };
}
function observeLongFormState() {
  if (!longFormInitialized) return;
  audiobookTracker.observe(currentAudiobookSample());
  const state = usePlayerStore.getState(), song = currentSong(state), owner = longFormOwner;
  const previous = lastPodcastSample;
  const owned = !!song?.podcastChannelId && owner?.songId === song.id && owner.scope === profileScopeId() && !owner.pendingResume;
  if (previous && (!owned || previous.song.id !== song.id || previous.scope !== owner.scope || previous.version !== owner.version)) flushPodcastSample();
  lastPodcastSample = owned ? { song, position: state.positionSec, duration: state.durationSec,
    playing: state.isPlaying, scope: owner.scope, version: owner.version } : undefined;
  if (previous?.playing && !state.isPlaying && lastPodcastSample) flushPodcastSample();
  if (lastPodcastSample && state.isPlaying) void writePodcastProgress(song!, state.positionSec, state.durationSec,
    owner!.scope, owner!.version).catch(() => {});
}
/** Root calls once. Writes run on status events; no foreground-only save timer. */
export function initAudiobookProgressTracking() {
  if (longFormInitialized) return;
  longFormInitialized = true;
  void useAlbumProgress.getState().hydrate().catch(() => {});
  usePlayerStore.subscribe(observeLongFormState);
  useSettings.subscribe(observeLongFormState);
  useAuthStore.subscribe(observeLongFormState);
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') {
      void audiobookTracker.flush().catch(() => {}); flushPodcastSample();
    }
  });
  observeLongFormState();
}
function clearFinishedAudiobookProgress() {
  const state = usePlayerStore.getState(), song = currentSong(state), sample = currentAudiobookSample();
  if (!song?.albumId || !state.sourceHref?.startsWith('/album/') || state.index !== state.queue.length - 1) return;
  const cached = queryClient.getQueryData<{ songs: Song[] }>(['album', song.albumId]);
  // An offline-filtered queue may stop before the real final chapter.
  if (cached?.songs.at(-1)?.id === song.id) audiobookTracker.complete(sample);
}

/** `live`: read from the player just now, never part of a pile. */
function onStatus(status: AudioStatus & { playWhenReady?: boolean }, live = false) {
  const section = useRepeatSection.getState().section;
  if (section && (section.profile !== profileScopeId() || section.songId !== currentSong(usePlayerStore.getState())?.id || status.abRepeat === null && (live || activePlayer()?.currentStatus?.abRepeat === null))) {
    useRepeatSection.setState({ section: null }); applyLoop(activePlayer()); scheduleNextSource(true);
  }

  // Before anything can decide not to use it. This beat is the only clock that
  // survives the app being minimized, so whether it arrives is the first thing
  // worth knowing about the minutes nobody was watching (see `beat`).
  beat(status.playing, expectedAudioBeatIntervalMs);
  // With remote output (UPnP/DLNA) the local player is paused and its
  // states should not override those coming from the remote device.
  if (remoteKind()) return;
  if (chapterStoppedLoad === loadToken) {
    // A queued finish/playing sample cannot undo an explicit chapter stop.
    // Only a user play/seek or another accepted load clears this latch.
    if (status.playing) activePlayer()?.pause();
    if (usePlayerStore.getState().isPlaying) usePlayerStore.setState({ isPlaying: false });
    return;
  }
  // Android's isPlaying was already false while buffering, so a headset or
  // system pause has no new isPlaying transition. The patched native listener
  // marks that explicit pause; a network stall and source replacement do not.
  const nativePaused = status.playWhenReady === false;
  if (nativePaused) {
    if (!nativePauseIsCurrent()) return;
    cancelSpeculativePriority();
    if (!stoppingFailedPlayback) cancelPlaybackRecovery();
  }
  // Sleep timer fallback: if setTimeout got frozen in background, the
  // native player heartbeat fires it here.
  const endsAt = sleepDeadline();
  if (endsAt && Date.now() >= endsAt) {
    fireSleepTimer();
    return;
  }
  // Same fallback for the fade: if its timer got frozen, or if an
  // intervention released it and expiry is still within the window, the
  // player heartbeat re-arms it with whatever is left.
  if (endsAt && !sleepFadeTimer) {
    const left = endsAt - Date.now();
    if (left <= SLEEP_FADE_MS) startSleepFade(left);
  }
  // Crossfade fallback: its setInterval freezes in background, but
  // this native heartbeat stays alive, so the volume ramp advances anyway and
  // the incoming song stops staying silent at volume 0 on minimize.
  if (fadeState) tickFade();
  const prev = usePlayerStore.getState();
  // A backlog, not a beat (#192). Where the system freezes the app in the
  // background (Android Go does), the beats of the whole time away wait in line
  // and arrive back to back on the way in, each one redrawing the bar, the mini
  // player and the lyrics: four minutes away was eight seconds of the player
  // showing the song from before, on a phone slow enough to freeze it. The
  // live beats are half a second apart, so one that lands right on the last is
  // part of a pile, and one that changes nothing but the position is dropped.
  // The return itself reads the player's live status (see `attachAppState`).
  const now = Date.now();
  const routine =
    !status.didJustFinish &&
    !status.error &&
    status.isLoaded &&
    !status.isBuffering &&
    status.playing === prev.isPlaying &&
    !prev.isBuffering &&
    !pendingSeek &&
    !fadeState;
  if (routine && !live && now - lastStatusAt < BACKLOG_GAP_MS) {
    bump('player · piled-up beat dropped');
    return;
  }
  lastStatusAt = now;
  // Buffering if we want to play but audio isn't flowing yet (initial load,
  // streaming rebuffer, seek…). If paused, it's not buffering.
  const intendPlay = !nativePaused && (status.playing || prev.isPlaying);
  // The player could not play what it was handed. Nothing below this applies:
  // the status that comes with a failure is a stopped player at a position that
  // is not going to move, and what to do about that is its own question.
  if (status.error) {
    onPlaybackError(status.error, intendPlay);
    return;
  }
  const liveStation = currentSong(prev);
  if (status.didJustFinish && liveStation && reconnectRadio(liveStation, intendPlay)) return;
  if (status.didJustFinish) {
    // An end event can have been enqueued before a newer source was installed.
    // On Android the synchronous state can tell which item actually ended.
    const native = activePlayer()?.currentStatus;
    if (finishedSourceGeneration === activeSourceGeneration ||
      (!live && Platform.OS === 'android' && native?.playbackState && native.playbackState !== 'ended')) return;
    finishedSourceGeneration = activeSourceGeneration;
  } else if (status.playing) {
    finishedSourceGeneration = -1;
  }
  releaseLoadedSpeculation(status);
  // Sound: whatever it took, this track is not the failing one any more.
  if (playbackIsRunning(status) && errorTrackId) {
    errorTrackId = null;
    errorAttempts = 0;
  }
  const buffering =
    intendPlay && !status.didJustFinish && (status.isBuffering || !status.isLoaded);
  // Only once loaded: while buffering the duration is still unknown and would
  // pass for a stream generated on the fly (see `sourceHasLength`).
  if (status.isLoaded) {
    const hasLength = (status.duration ?? 0) > 0;
    const song = currentSong(usePlayerStore.getState());
    if (sourceHasLength === null && !hasLength && song && !song.url && !localSourceFor(song)) {
      bump('player · stream with no length');
      note(`stream with no length: ${song.id}${isTranscoded(song) ? ' · transcoding asked' : ''}`);
    }
    sourceHasLength = hasLength;
  }
  // With a stream re-requested with timeOffset, the native player counts from 0:
  // the real position is the offset plus its time.
  const nativePositionSec = streamOffsetSec + (status.currentTime ?? 0);
  let positionSec = nativePositionSec;
  if (pendingSeek) {
    if (Math.abs(positionSec - pendingSeek.sec) < 1 || Date.now() - pendingSeek.at > 2000) {
      pendingSeek = null; // the player reached the target (or we gave up)
    } else {
      positionSec = pendingSeek.sec;
    }
  }
  if (playbackOutage.observeStatus(prev.queue[prev.index]?.id ?? null, status, nativePositionSec)) {
    clearBackgroundRetryTimer();
  }
  const nextDurationSec = streamOffsetSec > 0
    ? prev.durationSec
    : plausibleDuration(status.duration, prev.durationSec, currentSong(prev)?.duration);
  if (maybeFinishChapterStop(positionSec, !!status.didJustFinish)) return;
  // An unattended retry remains wanted while its replacement source loads.
  // A loaded, paused native player still ends that intent (headset/lock screen).
  const nextIsPlaying = nativePaused ? false
    : pauseFadeTimer || (playbackOutage.pending && buffering)
      ? prev.isPlaying
      : status.playing;
  const material = AppState.currentState === 'active' ||
    nextIsPlaying !== prev.isPlaying || buffering !== prev.isBuffering ||
    nextDurationSec !== prev.durationSec || status.didJustFinish;
  if (material || now - lastBackgroundPositionPush >= BACKGROUND_POSITION_PUSH_MS) {
    lastBackgroundPositionPush = now;
    usePlayerStore.setState({ positionSec, durationSec: nextDurationSec, isPlaying: nextIsPlaying, isBuffering: buffering });
  }
  if (status.playing && listeningCheckpointEnabled && now - lastListeningCheckpoint >= 30_000) {
    lastListeningCheckpoint = now;
    const snapshot = snapshotListeningState({ ...usePlayerStore.getState(), positionSec });
    const owner = queueRequestOwner();
    if (snapshot) void checkpointListeningSession(snapshot, () => ownsQueueRequest(owner)).catch(() => {});
  }
  maybeScrobbleThreshold(positionSec);
  maybeDetectStall(intendPlay, buffering, positionSec);
  // Queue sync with the server.
  if (status.playing) {
    // Something is actually coming out of the speaker: from here on this
    // device has an opinion worth sending (see `playedHere`).
    markPlayedHere();
    startPeriodicSync();
  } else {
    stopPeriodicSync();
    if (prev.isPlaying) scheduleSync(); // just paused
  }
  if (!pendingSeek) maybeStartCrossfade(status);
  if (!pendingSeek && status.playing && !status.didJustFinish && maybeFinishPodcastOutro(positionSec, nextDurationSec)) return;
  if (status.didJustFinish) {
    if (finishSongCount(status)) return;
    // Repeating one song is normally the native `loop` and never gets here. A
    // source that only holds part of the song (re-requested with `timeOffset`)
    // cannot be looped, though — it would replay that part — so it ends for
    // real and the song is asked for again from the beginning, which restores
    // the native loop for the plays after this one.
    const st = usePlayerStore.getState();
    if (st.repeat === 'one') {
      void loadIndex(st.index, true);
      return;
    }
    if (currentSong(st)?.podcastChannelId && !getPodcastPreferences(currentSong(st)!.podcastChannelId!).continuous) {
      usePlayerStore.setState({ isPlaying: false });
      return;
    }
    const ni = nextIndex(false);
    if (ni == null) {
      cancelSongCountSleep();
      clearFinishedAudiobookProgress();
      usePlayerStore.setState({ isPlaying: false });
    } else {
      pushHistory();
      void loadIndex(ni, true);
    }
  }
}

let podcastOutroLoad = -1;
function maybeFinishChapterStop(position: number, finished: boolean): boolean {
  const state = usePlayerStore.getState(), stop = state.chapterStop;
  if (!stop || remoteKind() || !chapterStopReached(stop, currentSong(state)?.id ?? '', position, finished)) return false;
  // Do not arm a native next source on a player that has just ended: it can
  // immediately jump to it even though this explicit boundary asked to stop.
  chapterStoppedLoad = loadToken;
  cutCrossfade(); cancelPlaybackRecovery(); activePlayer()?.pause();
  usePlayerStore.setState({ chapterStop: null, isPlaying: false, positionSec: stop.end ?? position });
  scheduleNextSource(true); return true;
}

function maybeFinishPodcastOutro(position: number, duration: number): boolean {
  const state = usePlayerStore.getState(), song = currentSong(state), owner = longFormOwner;
  if (state.chapterStop || !song?.podcastChannelId || !owner || owner.pendingResume || owner.songId !== song.id
    || owner.scope !== profileScopeId() || podcastOutroLoad === loadToken || remoteKind()
    || !podcastOutroReached(position, duration, getPodcastPreferences(song.podcastChannelId))) return false;
  // One accepted load can finish once, even if several native status events were queued.
  podcastOutroLoad = loadToken;
  void writePodcastProgress(song, duration, duration, owner.scope, owner.version, true).catch(() => {});
  cutCrossfade(); activePlayer()?.pause();
  usePlayerStore.setState({ positionSec: duration, isPlaying: false });
  if (handleSleepAtSongEnd()) return true;
  if (state.repeat === 'one') { void loadIndex(state.index, true); return true; }
  if (!getPodcastPreferences(song.podcastChannelId).continuous) return true;
  const next = nextIndex(false);
  if (next != null) { pushHistory(); void loadIndex(next, true); }
  return true;
}

/**
 * "At end of song" timer: if active, stops here and leaves the next track
 * loaded but paused. Returns true if it consumed the track end.
 */
function songCountSleepState(left: number) {
  return { sleepSongsLeft: left, sleepAtSongEnd: left === 1 };
}

let songCountGeneration = 0;
let sleepFinishedSource = -1;
let songCountLocalOnly = false;

function cancelSongCountSleep() {
  if (!songCountLocalOnly) return;
  songCountGeneration++;
  songCountLocalOnly = false;
  usePlayerStore.setState(songCountSleepState(0));
}

function finishSongCount(status: AudioStatus): boolean {
  if (sleepFinishedSource === activeSourceGeneration) return true;
  const left = usePlayerStore.getState().sleepSongsLeft;
  if (left === 0) return false;
  // A finish queued by the outgoing source can arrive just after installing
  // the next one. Only the current source's near-end clock can spend a count.
  try {
    const native = activePlayer()?.currentStatus;
    if (native && status.currentTime > 1 && native.currentTime + 1 < status.currentTime) return true;
  } catch { /* no live clock on this runtime */ }
  sleepFinishedSource = activeSourceGeneration;
  if (left > 1) {
    usePlayerStore.setState(songCountSleepState(left - 1));
    return false;
  }
  return handleSleepAtSongEnd();
}

function handleSleepAtSongEnd(): boolean {
  const { sleepAtSongEnd, repeat } = usePlayerStore.getState();
  if (!sleepAtSongEnd) return false;
  usePlayerStore.setState({ isPlaying: false });
  cutCrossfade();
  activePlayer()?.pause();
  const ni = nextIndex(false);
  // The timer stays on until the next track is in the player. Turning it off
  // first brought the gapless queue back to life for the length of this
  // handler, and queueing a source behind a track that has already ended does
  // not queue anything: the player takes it as the one to play now and
  // announces the move, late enough for that announcement to be read as a jump
  // to whatever had been queued after it (#177).
  const generation = songCountGeneration;
  const clear = () => {
    if (generation !== songCountGeneration) return;
    songCountLocalOnly = false;
    usePlayerStore.setState(songCountSleepState(0));
  };
  if (ni == null || repeat === 'one') clear();
  else void loadIndex(ni, false).finally(clear);
  return true;
}

// ── Local queue persistence (resume on app reopen) ──────────────────────────
// Complements server sync: works in local/offline mode too and preserves
// downloaded songs and radios, which the server doesn't accept in
// savePlayQueue.

// SecureStore only accepts keys with [A-Za-z0-9._-] (same criterion as
// playHistory); sanitize serverUrl/username.
function safeKey(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, '_');
}

function serverQueueKey(auth: SubsonicAuth): string {
  return `resonus.queue.server.${safeKey(primaryUrl(auth))}.${safeKey(auth.username)}`;
}

/** Per-profile key, or null if no active profile. */
function queueStorageKey(): string | null {
  const { auth, offline } = useAuthStore.getState();
  if (offline) return 'resonus.queue.offline';
  // The profile's own name (not the active URL): so the queue is not lost on a
  // network switch, which changes the active URL. See auth store.
  return auth ? serverQueueKey(auth) : null;
}

/** Disk/server answers belong to the queue intent that asked for them. */
let speedIntentGeneration = 0;
function queueRequestOwner() {
  const { auth, offline, offlineSource } = useAuthStore.getState();
  const { queue, index } = usePlayerStore.getState();
  return { auth, offline, offlineSource, scope: profileScopeId(), queue, index,
    load: loadToken, seek: resumeSeekGeneration };
}
function ownsQueueRequest(owner: ReturnType<typeof queueRequestOwner>): boolean {
  const auth = useAuthStore.getState(), state = usePlayerStore.getState();
  return auth.auth === owner.auth && auth.offline === owner.offline && auth.offlineSource === owner.offlineSource
    && profileScopeId() === owner.scope && loadToken === owner.load && resumeSeekGeneration === owner.seek
    && state.queue === owner.queue && state.index === owner.index;
}

interface StoredQueue {
  queue: Song[];
  savedQueueId?: string;
  savedQueueScope?: string;
  index: number;
  positionSec: number;
  /** The queue was a radio: when restoring it must keep extending itself. */
  radioMode?: boolean;
  /** Track the radio was started from, so it keeps extending from the same
   *  place after a restart. Absent in queues saved by older versions: those
   *  fall back to seeding off the tail. */
  radioSeed?: Song | null;
  /** Where the queue came from, for the player's "playing from" header. */
  source?: string | null;
  /** Route of that origin, so tapping the header still navigates there. */
  sourceHref?: string | null;
  /**
   * Shuffle and repeat as they were left (#102). Both are how someone listens
   * rather than something they set up once, and finding them off after every
   * cold start meant turning them on again each morning. `originalQueue` is
   * NOT saved: it would double what a queue weighs, and turning shuffle off
   * without it keeps the order that is playing instead of restoring the
   * album's, which is a fair price for a session that already ended.
   */
  shuffle?: boolean;
  repeat?: RepeatMode;
  /** Playback speed survives closing the app; pitch correction remains enabled. */
  speed?: number;
  /** Old offline queue keys are shared; never inherit another source's speed. */
  speedScope?: string;
  /** The queue was dealt when it was started (see `queueDealt`). */
  dealt?: boolean;
  /**
   * When this device last wrote it (ms). Only read to compare against the
   * server's copy: what is newer decides which of the two is somebody's last
   * word, and a phone that listened all afternoon with no connection must not
   * be handed yesterday's queue from another player on reconnecting.
   */
  savedAt?: number;
  /** Binds a tiny position checkpoint to this exact persisted queue. */
  checkpointId?: string;
}

/** Guards what comes back from disk: the file is ours, but an older version's
 *  (or a hand-edited one's) is not worth trusting into the player. */
function isRepeatMode(v: unknown): v is RepeatMode {
  return v === 'off' || v === 'one' || v === 'all';
}

/**
 * Something other than the position changed since the last write. Set by the
 * store subscription at the end of this file.
 *
 * The periodic sync runs every twenty seconds while playing, and rewriting up
 * to 500 whole songs into SecureStore, which encrypts them, to move one number
 * is exactly the kind of work that shows up as a dropped tap (#50). In the
 * foreground it writes only when the queue itself moved. Position-only writes
 * use a small profile-owned checkpoint in either lifecycle state.
 */
let queueDirty = true;
let queueContentVersion = 0;
interface QueueSaveContext {
  key: string; profile: string; snapshot: PlayerState; version: number;
  identity?: PlaybackCheckpointIdentity; committed: Promise<boolean>; current(): boolean;
}
let queueSaveContext: QueueSaveContext | undefined;
const queueWriteTails = new Map<string, Promise<unknown>>();
let lastPositionCheckpointAt = 0;

export async function clearPlayerQueueProfile(auth: SubsonicAuth): Promise<void> {
  const key = serverQueueKey(auth);
  await queueWriteTails.get(key);
  await deleteItem(key);
}

function queueSnapshotMatches(before: PlayerState, now: PlayerState): boolean {
  return before.queue === now.queue && before.index === now.index && before.radioMode === now.radioMode
    && before.radioSeed === now.radioSeed && before.source === now.source && before.sourceHref === now.sourceHref
    && before.shuffle === now.shuffle && before.queueDealt === now.queueDealt && before.repeat === now.repeat
    && before.speed === now.speed;
}

/** Serialize full writes too: an old native KeyStore write cannot finish last. */
function commitQueuePayload(key: string, profile: string, payload: StoredQueue, snapshot: PlayerState) {
  const owns = captureLyricOwner(profile), version = queueContentVersion;
  const context: QueueSaveContext = { key, profile, snapshot, version, identity: playbackCheckpointIdentity(payload),
    committed: Promise.resolve(false), current: () => owns() && queueSaveContext === context
      && queueContentVersion === version && profileScopeId() === profile && queueStorageKey() === key
      && queueSnapshotMatches(snapshot, usePlayerStore.getState()) };
  queueSaveContext = context;
  const work = (queueWriteTails.get(key) ?? Promise.resolve()).then(async () => {
    if (!context.current()) return false;
    await setItemStrict(key, JSON.stringify(payload));
    if (!context.current()) return false;
    localSavedAt = payload.savedAt ?? 0;
    return true;
  }).catch(() => { if (context.current()) queueDirty = true; return false; });
  context.committed = work;
  queueWriteTails.set(key, work);
  void work.finally(() => { if (queueWriteTails.get(key) === work) queueWriteTails.delete(key); });
  return context;
}

function savePositionCheckpoint(context: QueueSaveContext, positionSec: number) {
  if (!context.identity || !context.current()) return;
  lastPositionCheckpointAt = Date.now();
  void context.committed.then(async (saved) => {
    if (!saved || !context.identity || !context.current()) return;
    if (await writePlaybackCheckpoint(context.profile, context.key, context.identity, positionSec, { current: context.current })
      && context.current()) localSavedAt = Date.now();
  }).catch(() => { if (context.current()) lastPositionCheckpointAt = 0; });
}

/** When this device's queue was last written, for the comparison in
 *  `adoptNewerServerQueue`. Zero until something is saved or restored. */
let localSavedAt = 0;

/**
 * Rewrites the ids in the queue, in memory and on disk.
 *
 * Without it, the first thing a migrated server does is a queue that will not
 * start: it is restored on launch from songs whose ids the server has
 * forgotten. Nothing is lost, and one tap on anything else gets out of it, but
 * it is the most visible thing left after a migration.
 *
 * `sourceHref` is not touched. It is a route with an id inside it, and picking
 * that apart means knowing every route shape; getting it wrong sends the
 * "playing from" header somewhere that does not exist, which is worse than the
 * header being right and its link stale.
 */
export function remapQueueIds(f: Remap) {
  const { queue, originalQueue, radioSeed } = usePlayerStore.getState();
  if (queue.length === 0 && !radioSeed) return;
  usePlayerStore.setState({
    queue: queue.map((s) => remapSong(s, f)),
    originalQueue: originalQueue?.map((s) => remapSong(s, f)) ?? null,
    radioSeed: radioSeed ? remapSong(radioSeed, f) : radioSeed,
  });
  saveQueueLocal(true);
}

function saveQueueLocal(force = false) {
  if (force) rememberListeningState(usePlayerStore.getState());
  const key = queueStorageKey();
  if (!key) return;
  const snapshot = usePlayerStore.getState();
  const {
    queue,
    index,
    positionSec,
    radioMode,
    radioSeed,
    source,
    sourceHref,
    shuffle,
    queueDealt,
    repeat,
    speed,
  } = snapshot;
  if (queue.length === 0) return;
  if (playedSavedQueueId === snapshot.savedQueueId) void archiveSavedQueue(snapshot, false, force).catch(() => {});
  const context = queueSaveContext;
  if (!queueDirty && context?.identity && context.key === key && context.current()) {
    const interval = AppState.currentState === 'active' ? 20_000 : 120_000;
    if (!force && Date.now() - lastPositionCheckpointAt < interval) return;
    savePositionCheckpoint(context, positionSec);
    return;
  }
  queueDirty = false;
  // Retain the current occurrence in the bounded window, even beyond song500.
  const start = Math.max(0, index - 250);
  const payload: StoredQueue = {
    queue: queue.slice(start, start + 500),
    index: index - start,
    positionSec,
    radioMode,
    radioSeed,
    source,
    sourceHref,
    shuffle,
    dealt: queueDealt,
    repeat,
    speed,
    speedScope: profileScopeId(),
    savedAt: Date.now(),
    checkpointId: newPlaybackQueueGeneration(),
    savedQueueId: snapshot.savedQueueId,
    savedQueueScope: savedQueueScope() ?? undefined,
  };
  lastPositionCheckpointAt = payload.savedAt ?? 0;
  commitQueuePayload(key, profileScopeId(), payload, snapshot);
}

/**
 * Forgets the active profile's saved queue (the user emptied it on purpose).
 * An empty queue is saved instead of deleting the key: it's the "tombstone"
 * that prevents restoreQueue from resurrecting the server copy on the next
 * startup (the server offers no reliable way to delete its own).
 */
function clearQueueLocal() {
  const key = queueStorageKey();
  if (!key) return;
  // The tombstone carries how the person was listening, because that is not
  // part of the queue that was emptied. Left out, shuffle and repeat were
  // written over with nothing the moment the queue was cleared, and nothing
  // put them back: `saveQueueLocal` gives up on an empty queue, so the next
  // cold start read them as off. Kept on while the app is open and gone after
  // a restart is the kind of difference nobody can explain to themselves
  // (reported by @ztx-lyghters).
  const snapshot = usePlayerStore.getState(), { shuffle, repeat, speed } = snapshot;
  const profile = profileScopeId();
  queueContentVersion++;
  queueDirty = true;
  queueSaveContext = undefined;
  void clearPlaybackCheckpoint(profile, key).catch(() => {});
  // Dated like any other write: emptying the queue is this device's last word
  // on it, and what decides whether another player's is newer.
  const empty: StoredQueue = {
    queue: [],
    index: 0,
    positionSec: 0,
    shuffle,
    repeat,
    speed,
    speedScope: profileScopeId(),
    savedAt: Date.now(),
    checkpointId: newPlaybackQueueGeneration(),
  };
  commitQueuePayload(key, profile, empty, snapshot);
}

/**
 * The queue from another player, when it is the newer of the two.
 *
 * The copy on this device is the faithful one — it knows about downloads,
 * radios and how the queue was started, none of which fits in a Subsonic queue
 * — so it is what comes back on a cold start and the server's is only a backup
 * for a device that has none. That left no way in for the thing people
 * actually want from this: leaving an album half played on the computer and
 * finding it here.
 *
 * Two conditions, and both matter. `changedBy` says who wrote the server's copy
 * last, and if it was us there is nothing there we do not already have. The
 * timestamps say whether their copy is newer than this device's last word,
 * which is what protects an afternoon of listening with no connection —
 * nothing was pushed, but the queue here was still being written down.
 */
let lastAdoptCheck = 0;
/** When the app last left the foreground, so a quick trip to another app is
 *  not treated as somebody coming back from a different player. */
let wentAway = 0;

async function adoptNewerServerQueue(): Promise<void> {
  if (!useSettings.getState().syncQueueFromServer) return;
  const { auth, offline } = useAuthStore.getState();
  if (!auth || offline) return;
  const before = usePlayerStore.getState();
  const owner = queueRequestOwner();
  // Somebody is already listening: their queue is not up for replacing.
  if (before.isPlaying) return;
  // Coming back to the app is a common thing to do, and what this asks for is
  // the whole queue with the metadata of every song in it — a few hundred
  // kilobytes of JSON parsed on the thread that draws. Once a minute, and only
  // after a while away, is as often as anybody changes players.
  if (Date.now() - lastAdoptCheck < 60_000) return;
  lastAdoptCheck = Date.now();
  let saved;
  try {
    saved = await getPlayQueue(auth);
  } catch {
    return;
  }
  if (!ownsQueueRequest(owner)) return;
  if (!saved || saved.entries.length === 0) return;
  // Same answer the push guard asks for, already paid for here.
  lastOwnerCheck = { at: Date.now(), theirs: !!saved.changedBy && saved.changedBy !== CLIENT_NAME, owner: auth };
  if (!saved.changedBy || saved.changedBy === CLIENT_NAME) return;
  // A server that does not date its queue cannot be shown to be newer, and
  // guessing here is how somebody loses what they were listening to.
  if (!saved.changed || !localSavedAt || saved.changed <= localSavedAt) return;
  const now = usePlayerStore.getState();
  // Anything that happened while the server was answering wins: a tap, a track
  // change, the queue being emptied.
  if (now.isPlaying || now.queue !== before.queue || now.index !== before.index) return;
  await usePlayerStore.getState().restoreFromServer(true);
}

// ── Queue sync with server (savePlayQueue/getPlayQueue) ─────────────────────
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInterval: ReturnType<typeof setInterval> | null = null;
let appStateAttached = false;

/**
 * Whether anything has actually been listened to here since this queue arrived.
 *
 * A queue that came off the disk or off the server and has not been played is
 * not this device's opinion about anything, and pushing it says otherwise. The
 * plainest way to see why that matters: open the app, let it restore what you
 * were on yesterday, do not press play, leave. That used to write yesterday's
 * queue over whatever another player had left there since (#188).
 */
let playedHere = false;

/** Called when a track actually starts on this device. */
function markPlayedHere(): void {
  playedHere = true;
  const state = usePlayerStore.getState();
  if (!state.savedQueueId || state.savedQueueId === playedSavedQueueId || state.savedQueueId === installingSavedQueueId) return;
  playedSavedQueueId = state.savedQueueId;
  void archiveSavedQueue(state).catch(() => {});
}

/** And when the queue is somebody else's word rather than ours. */
function clearPlayedHere(): void {
  playedHere = false;
}

let lastOwnerCheck = { at: 0, theirs: false, owner: null as SubsonicAuth | null };

/** A push of our own makes this device the last writer, which is the same
 *  answer the check below would come back with, one request later. */
function markWeOwnServerQueue(): void {
  lastOwnerCheck = { at: Date.now(), theirs: false, owner: useAuthStore.getState().auth };
}

/** How long that answer is worth reusing. Pausing and then leaving the app is
 *  two pushes moments apart, and this asks for the whole queue's worth of JSON. */
const OWNER_CHECK_TTL = 10_000;

/**
 * Is the copy on the server somebody else's latest word?
 *
 * Asked before a push that is not backed by playback. Subsonic has no
 * conditional save (no if-match, no revision), so the only way not to trample
 * a newer queue is to look first. `changedBy` alone answers it: if the last
 * client to write was not this one, then whoever it was spoke after us, and a
 * paused queue here has no business overruling that.
 *
 * A server that sends no `changedBy` can never be shown to belong to somebody
 * else, and then this says no and the push goes ahead, which is the behaviour
 * every version before this one had.
 */
async function serverQueueIsSomeoneElses(auth: SubsonicAuth): Promise<boolean> {
  if (lastOwnerCheck.owner === auth && Date.now() - lastOwnerCheck.at < OWNER_CHECK_TTL) return lastOwnerCheck.theirs;
  const owner = queueRequestOwner(), check = lastOwnerCheck;
  let theirs = false;
  try {
    const saved = await getPlayQueue(auth);
    theirs = !!saved && saved.entries.length > 0 && !!saved.changedBy && saved.changedBy !== CLIENT_NAME;
  } catch {
    // Unreachable, timed out, or a server with no getPlayQueue at all: not an
    // answer, and refusing to push on a failed request would quietly stop the
    // queue syncing for those servers. Not cached either, so the next push
    // asks again rather than inheriting a guess.
    return false;
  }
  // A later push already answered this question, or this reply left its
  // account/queue while waiting. It cannot replace that newer answer.
  if (ownsQueueRequest(owner) && lastOwnerCheck === check) lastOwnerCheck = { at: Date.now(), theirs, owner: auth };
  return theirs;
}

/** Saves the queue on this device and, if there is a session, on the server. */
function syncQueueNow(force = false, syncRemote = true) {
  saveQueueLocal(force);
  const owner = queueRequestOwner();
  // The local copy above is the one that matters offline, and it is the only
  // one written there: the server's copy is a request, and offline mode makes
  // none. Without this the queue was pushed every twenty seconds and on every
  // trip to the background, which is a phone using data its owner said not to.
  const { auth, offline } = useAuthStore.getState();
  const { queue, index, positionSec, isPlaying } = usePlayerStore.getState();
  const current = queue[index];
  if (auth && !offline && current && !current.url && !current.localUri) {
    const ids = queue.filter((s) => !s.url && !s.localUri).map((s) => s.id);
    if (ids.length > 0) {
      const positionMs = Math.floor(positionSec * 1000);
      if (isPlaying) {
        // Sounding here: this queue is the newest one there is by definition,
        // and the twenty-second tick must not turn into two requests. Marked
        // from the store's own state and not only from the native status, so
        // that a queue playing on a speaker counts the same as one playing on
        // the phone: the native player is silent during a cast.
        markPlayedHere();
        markWeOwnServerQueue();
        void savePlayQueue(auth, ids, current.id, positionMs);
      } else if (playedHere) {
        // Paused, or on the way to the background. One look before writing.
        void (async () => {
          if (await serverQueueIsSomeoneElses(auth)) return;
          // Playback may have resumed while the server answered, and then the
          // ids and the second gathered above are already out of date; the
          // tick that comes with playing will push the current ones.
          if (!ownsQueueRequest(owner) || !playedHere || usePlayerStore.getState().isPlaying) return;
          markWeOwnServerQueue();
          await savePlayQueue(auth, ids, current.id, positionMs);
        })();
      }
    }
  }
  if (syncRemote) syncJukeboxUpcoming();
  if (syncRemote && remoteKind() === 'upnp') {
    void syncUpnpRemoteQueue(
      {
        queue,
        index,
        positionSec,
        isPlaying: usePlayerStore.getState().isPlaying,
        shuffle: usePlayerStore.getState().shuffle,
        repeat: usePlayerStore.getState().repeat,
      },
      force,
    );
  }
}

function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(syncQueueNow, 2500);
}

/**
 * Every so often while a song plays: the queue, and where in the song it is.
 *
 * The server shows the position it was last told, and it is only told when
 * something changes — so a song nobody touches sits at the second it started
 * on, which is what the panel of a server that has been playing for a minute
 * was showing (00:00 while the phone was at 1:20). Saying it again also keeps
 * the entry alive, which is the other half of what a Now Playing list is.
 */
function periodicSync() {
  syncQueueNow();
  const st = usePlayerStore.getState();
  if (st.isPlaying) reportState('playing', st.queue[st.index], st.positionSec);
}

let syncWanted = false;

function armPeriodicSync() {
  if (syncInterval) clearInterval(syncInterval);
  syncInterval = syncWanted
    ? setInterval(periodicSync, AppState.currentState === 'active' ? 20_000 : 120_000)
    : null;
}

function startPeriodicSync() {
  if (syncWanted && syncInterval) return;
  syncWanted = true;
  armPeriodicSync();
}

function stopPeriodicSync() {
  syncWanted = false;
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
  }
}

function attachAppState() {
  if (appStateAttached) return;
  appStateAttached = true;
  let networkUp = true;
  Network.addNetworkStateListener((state) => {
    const up = !!state.isConnected && state.isInternetReachable !== false;
    if (!up) networkUp = false;
    else if (!networkUp) {
      networkUp = true;
      void resumeAfterNetworkReturn();
    }
  });
  AppState.addEventListener('change', (st) => {
    syncPlaybackPowerPolicy();
    if (syncWanted) armPeriodicSync();
    if (st !== 'active') {
      // A ramp started an instant ago is about to lose its timer, and with it
      // whatever was waiting on the end of it (the pause, most of all). This is
      // the last moment anything of ours is certain to run, so it is closed out
      // here rather than left hanging (#140).
      settleFade();
      // Leaving the foreground is the last chance to write down where playback
      // was, so this one is not up for skipping. For remote playback this must
      // not force a queue rewrite: minimizing the app should not touch the
      // current Sonos transport state.
      syncQueueNow(true, false);
      wentAway = Date.now();
      return;
    }
    // Back to foreground. The native `playbackStatusUpdate` heartbeat that feeds
    // `positionSec`/`durationSec` can stall while backgrounded — especially right
    // after a background auto-advance, where the freshly `replace()`d track never
    // gets a tick until a manual pause/resume. Discrete events (track metadata,
    // play/pause) still arrive, so the cover/title update but the scrubber stays
    // frozen/empty. Pull the current status once here so position and duration
    // are correct the instant the screen is shown; the heartbeat resumes on its
    // own from now on.
    const p = activePlayer();
    if (p && !remoteKind()) {
      try {
        onStatus(p.currentStatus, true);
      } catch {
        // A stale native player can throw on read; the next heartbeat recovers.
      }
      // And say again what is playing. The notification's metadata is only ever
      // pushed from here —nothing native refreshes it when the player moves on
      // by itself— so a push that was missed while nobody was looking stayed
      // missed, with the notification, the car and the watch describing an
      // earlier track for as long as it kept playing. Coming back is the one
      // moment we know the queue is being read again, and re-asserting it costs
      // a single call.
      const song = currentSong(usePlayerStore.getState());
      if (song && lockOwner === p) applyLockScreen(p, song);
    }
    // And whatever was left on another player while this one was in a pocket.
    // Coming back is the moment that matters for it: a phone rarely starts
    // cold, so leaving this to the opening would mean it almost never ran.
    // Not for a trip to another app and back, though: changing players takes
    // longer than that, and this is a request.
    if (Date.now() - wentAway > 30_000) void adoptNewerServerQueue();
    if (!isLiveRadio(currentSong(usePlayerStore.getState())) && playbackOutage.leaveBackground()) {
      clearBackgroundRetryTimer();
      stopFailedPlayback();
      useToast.getState().show(tg("Couldn't play the song"));
    }
  });
}

/**
 * Attaches remote output events (UPnP/DLNA) to the queue; see
 * src/store/upnp.ts. Call once on startup.
 */
export function initRemoteIntegration() {
  const events: RemoteEvents = {
    onConnected: () => {
      cancelSongCountSleep();
      cancelPlaybackRecovery();
      // Transfers the current track to the device and silences the local player.
      const { queue, index, positionSec, isPlaying, sleepEndsAt } = usePlayerStore.getState();
      cutCrossfade();
      try {
        activePlayer()?.pause();
      } catch {
        // ignore
      }
      resetUpnpRemoteSyncState();
      clearLockScreen();
      if (sleepEndsAt) {
        const remainingSec = Math.max(0, Math.round((sleepEndsAt - Date.now()) / 1000));
        void upnpSetSleepTimer(remainingSec);
      }
      const { crossfadeSec } = useSettings.getState();
      void upnpSetCrossfade(crossfadeSec > 0);
      if (queue[index]) void remoteLoadIndex(index, isPlaying, positionSec);
    },
    onTrackChanged: (reportedIndex, positionSec, durationSec, id) => {
      const state = usePlayerStore.getState();
      // Native owns remote progression while JS may be asleep. Its earlier
      // queue index must not select a different song after a local reorder.
      let index = reportedIndex;
      if (id) {
        if (state.queue[index]?.id !== id) index = state.queue.findIndex((s) => s.id === id);
        if (index < 0 || index === state.index) return;
      }
      const song = state.queue[index];
      if (!song) return;
      pushHistory();
      consumeQueuedOnIndexChange(index);
      scrobbledThisTrack = false;
      usePlayerStore.setState({
        index,
        positionSec,
        durationSec: plausibleDuration(durationSec, song.duration || state.durationSec, song.duration),
      });
      onTrackChanged(song);
    },
    onLost: (reason, deviceName) => {
      const name = deviceName || 'UPnP';
      useToast.getState().show(reason === 'replaced'
        ? tg('{name} is playing something else', { name })
        : tg('Lost the connection to {name}', { name }));
    },
    onDisconnected: (lastPositionSec) => {
      // The casting media session is already closed by `upnpDisconnect` (covers
      // silent disconnects too). Here we just return to the local player.
      const { queue, index } = usePlayerStore.getState();
      resetUpnpRemoteSyncState();
      if (!queue[index]) return;
      void (async () => {
        await loadIndex(index, false);
        if (lastPositionSec > 0) seekActive(lastPositionSec);
        usePlayerStore.setState({ positionSec: lastPositionSec, isPlaying: false });
      })();
    },
    onProgress: (positionSec, durationSec) => {
      const current = usePlayerStore.getState();
      usePlayerStore.setState({
        positionSec,
        durationSec: plausibleDuration(durationSec, current.durationSec, currentSong(current)?.duration),
      });
      const st = usePlayerStore.getState();
      maybeScrobbleThreshold(positionSec);
      // Updates the casting notification/lock screen scrubber.
      if (isUpnpConnected()) castSetState(st.isPlaying, positionSec * 1000);
    },
    onPlayingChanged: (isPlaying, isBuffering) => {
      usePlayerStore.setState({ isPlaying, isBuffering });
      if (isPlaying && !isBuffering) markPlayedHere();
      if (isPlaying) startPeriodicSync();
      else {
        stopPeriodicSync();
        scheduleSync();
      }
      // Reflects play/pause in the casting media session.
      if (isUpnpConnected()) castSetState(isPlaying, usePlayerStore.getState().positionSec * 1000);
    },
    onRepeatChanged: (repeat) => {
      const current = usePlayerStore.getState().repeat;
      if (repeat === current) return;
      usePlayerStore.setState({ repeat });
      applyLoop(activePlayer());
      scheduleSync();
    },
    onVolumeChanged: (volume) => {
      const current = usePlayerStore.getState().volume;
      const rounded = Math.round(volume * 100) / 100;
      if (Math.abs(rounded - current) >= 0.01) {
        usePlayerStore.setState({ volume: rounded });
        castSetVolumeLevel(rounded);
      }
    },
    onFinished: () => {
      if (handleSleepAtSongEnd()) return;
      const { repeat, index } = usePlayerStore.getState();
      if (repeat === 'one') {
        void remoteLoadIndex(index, true);
        return;
      }
      const ni = nextIndex(false);
      if (ni == null) {
        clearFinishedAudiobookProgress();
        usePlayerStore.setState({ isPlaying: false });
      }
      else void loadIndex(ni, true);
    },
  };
  initUpnp(events);
  initJukebox(events);
  // The speaker is on the phone's own network, so casting goes back to the
  // phone when the phone leaves it (#220). Only once that has lasted a moment,
  // since hopping between access points passes through mobile data, and never
  // for the internet dropping: the store's `connected` is about that, and a
  // server and a speaker on the same LAN go on working without it.
  const LEFT_LAN_GRACE_MS = 8000;
  let leftLanTimer: ReturnType<typeof setTimeout> | undefined;
  useNetworkType.subscribe(() => {
    if (!isUpnpConnected()) return;
    clearTimeout(leftLanTimer);
    leftLanTimer = setTimeout(() => {
      void offLocalNetwork().then((off) => {
        if (off && isUpnpConnected()) void upnpDisconnect();
      });
    }, LEFT_LAN_GRACE_MS);
  });
  // Sync crossfade toggle to Sonos whenever the setting changes.
  let lastCrossfadeSec = useSettings.getState().crossfadeSec;
  useSettings.subscribe((s) => {
    if (s.crossfadeSec !== lastCrossfadeSec) {
      lastCrossfadeSec = s.crossfadeSec;
      if (isUpnpConnected()) void upnpSetCrossfade(s.crossfadeSec > 0);
    }
  });
  // Controls pressed in the notification/lock screen or volume buttons during
  // casting: the store actions are already routed to the renderer (remoteKind()).
  initCastMedia((action, value) => {
    if (!isUpnpConnected()) return;
    const st = usePlayerStore.getState();
    switch (action) {
      case 'play':
        if (!st.isPlaying) st.toggle();
        break;
      case 'pause':
      case 'stop':
        if (st.isPlaying) st.toggle();
        break;
      case 'next':
        st.next();
        break;
      case 'previous':
        st.previous();
        break;
      case 'seek':
        if (value != null) st.seekTo(value / 1000);
        break;
      case 'volume':
        // The system sends +1 / -1 per press; we move volume in steps.
        st.setVolume(st.volume + (value ?? 0) * 0.05);
        break;
      default:
        break;
    }
  });
}

export interface PlayerState {
  queue: Song[];
  /** Stable local history identity, kept across track changes and process restarts. */
  savedQueueId?: string;
  index: number;
  /**
   * Songs put straight after the current one by "Play next", still pending;
   * they occupy positions index+1..index+queuedCount and are what the queue
   * screen heads "Next in queue". "Add to queue" does not join them: it goes
   * to the end of the whole queue (#184).
   */
  queuedCount: number;
  isPlaying: boolean;
  /** Audio is loading/buffering and not yet playing. */
  isBuffering: boolean;
  positionSec: number;
  durationSec: number;
  volume: number;
  /**
   * How fast what is playing runs, 1 being as recorded. Carries from one track
   * to the next, which is the point of it (#151): you set it once and practise
   * over a whole album.
   *
   * Saved with the queue, like shuffle and repeat. While it is not 1 the
   * player says so. Changing profiles resets it before the new queue restores.
   */
  speed: number;
  shuffle: boolean;
  /**
   * What is playing was dealt when it was started: the Shuffle button of an
   * album or a playlist, which hands its list over shuffled once without
   * turning the shuffle MODE on (see `playQueue`). The mode is the only thing
   * that used to be known, so that button lit nothing and looked broken to
   * whoever had just pressed it.
   */
  queueDealt: boolean;
  repeat: RepeatMode;
  originalQueue: Song[] | null;
  /** When the sleep timer expires (ms epoch), or null if none. */
  sleepEndsAt: number | null;
  /** Pause at the end of the current track ("end of song" timer). */
  sleepAtSongEnd: boolean;
  /** Natural track endings left until the timer pauses playback. */
  sleepSongsLeft: number;
  /** Explicit chapter boundary, checked by the existing native status heartbeat. */
  chapterStop: ChapterStop | null;
  /** Where the current queue came from (album, playlist, artist…), if known. */
  source: string | null;
  /** Origin path so we can navigate to it from the player. */
  sourceHref: string | null;
  /**
   * The queue is a radio: it extends itself with similar tracks even if the
   * autoplay setting is off, because you started it manually. Turned on by
   * `startRadio`; any other queue (album, playlist…) turns it off.
   */
  radioMode: boolean;
  /**
   * The track the current mix was started from. Every extension is seeded from
   * it, so the mix stays about that song instead of drifting batch by batch.
   * Saved history can also carry the original label for the leading
   * autoplay block when its seed fell outside the saved queue window.
   */
  radioSeed: Song | null;
  /**
   * Track the internet radio playing right now says it is on, or null when
   * there is no radio or the stream doesn't say. It changes on its own, without
   * the queue changing (see `onStreamMetadata`).
   */
  streamInfo: StreamInfo | null;
  playQueue: (
    songs: Song[],
    startIndex?: number,
    source?: string,
    sourceHref?: string,
    opts?: {
      /**
       * What every "Shuffle" button asks for: this list dealt once, played in
       * that order from the top (`startIndex` no longer means anything). It is
       * NOT the shuffle mode, which is left exactly as it was found: the button
       * used to turn it on, and since the mode survives restarts that made the
       * next album you pressed play on come out shuffled too.
       */
      shuffled?: boolean;
      /** Keep a filtered list within its displayed tracks, even when shuffle links are configured. */
      restrictToSource?: boolean;
      /** Reopening a saved queue preserves its identity and can keep its saved order and mode. */
      savedQueueId?: string;
      savedSession?: Pick<ListeningSession, 'shuffle' | 'repeat' | 'speed' | 'queueDealt' | 'position' | 'space'>
        & { queuedCount?: number; radioMode?: true; radioSeed?: Song };
      /** Resume a book in chapter order, regardless of the music shuffle mode. */
      ordered?: boolean;
    },
  ) => Promise<boolean>;
  /**
   * Starts a radio from a song: plays it immediately and the queue keeps
   * filling itself with similar tracks, endlessly.
   *
   * Resolves once the first batch has been asked for, to whether the mix
   * actually got tracks: a mix that found nothing must not be announced as
   * started.
   */
  startRadio: (seed: Song, source: string) => Promise<boolean>;
  /** Stops extending the queue. Doesn't touch it: finishes when it finishes. */
  stopRadio: () => void;
  /** At the very end of the queue, after everything (#184). */
  addToQueue: (song: Song) => void;
  /** Straight after the current song, at the front of the "queued" block. */
  playNext: (song: Song) => void;
  /** Play this exact recommendation through the current output, then continue the old queue. */
  playSuggestedNow: (song: Song) => Promise<boolean>;
  /**
   * A whole record's worth at once, in the order given.
   *
   * Not the same as calling the two above in a loop: `playNext` puts each song
   * where the last one went, so an album handed over song by song comes out
   * backwards, and either way a queue of a hundred is a hundred separate
   * changes for whatever is listening to them (the remote players sync on
   * every one).
   */
  queueMany: (songs: Song[], where: 'next' | 'end') => void;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (sec: number) => void;
  setVolume: (v: number) => void;
  /** Sets the playback speed (see `speed`). Heard right away, without
   *  reloading anything. */
  setSpeed: (v: number) => void;
  jumpTo: (index: number, kind?: JumpKind) => void;
  /** Removes the song at `index`. Returns a function that reinserts it in its
   *  place (for the "Undo" toast), except when removing the current one or
   *  emptying. */
  removeAt: (index: number) => Promise<(() => void) | undefined>;
  moveTrack: (from: number, to: number) => void;
  /** Saves the rating (1-5; 0 = unrated) in the queue copies. */
  rateSong: (id: string, rating: number) => void;
  /** Empties the queue leaving only the current song (keeps playing). Returns
   *  a function that undoes the clear (for the "Undo" toast), or nothing if
   *  there was no queue. */
  clearQueue: () => (() => void) | undefined;
  /** Real stop (long-press on play): stops and removes queue, mini player and
   *  notification. Returns a function that undoes it (queue and position back,
   *  paused), or nothing if nothing was playing. */
  stopAndClear: () => Promise<(() => void) | undefined>;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setSleepTimer: (minutes: number) => void;
  setSleepAtSongEnd: (songs?: number) => boolean;
  cancelSleepTimer: () => void;
  /**
   * Restores the queue saved on the server (without playing).
   *
   * On a cold start it only fills a gap, since the copy on this device is the
   * faithful one. `replace` is somebody asking for it on purpose — the queue
   * they left on another player, brought over here — and then whatever is
   * playing gives way to it. False when the server had nothing to give.
   */
  restoreFromServer: (replace?: boolean) => Promise<boolean>;
  /** Restores the queue saved on this device (without playing).
   *  Returns true if there was a local copy (even an intentionally emptied
   *  queue): in that case the server backup should not enter. */
  restoreFromStorage: (onRestored?: () => void) => Promise<boolean>;
  /** Resumes the last queue: first the local copy; if none, the server's. */
  restoreQueue: () => Promise<void>;
  /** Reloads the current track against the active server URL, preserving
   *  position and playback state. Called on network URL switch (the old
   *  source stopped responding). Doesn't affect radio/local/downloaded. */
  reloadCurrent: () => void;
  /**
   * Empties the queue and lets the player go. `forProfile` is the harder
   * version, for when the account itself is changing: it also forgets shuffle
   * and repeat, which belong to the profile that is leaving.
   */
  reset: (forProfile?: boolean) => Promise<void>;
}

/** What a stream announced it is playing. Its artist is often folded into the
 *  title by the station, in which case it comes out of the split. */
export interface StreamInfo {
  title: string;
  artist?: string;
}

/** Song currently playing, or null if the queue is empty. */
/** Deal only music. Explicit chapter ordering and casting's fixed head remain caller-owned. */
export function dealPlayerSongs(songs: Song[], lead?: Song, leadIndex?: number): Song[] {
  const mode = getShuffleMode();
  if (songs.some((song) => !!song.podcastChannelId || !!song.url || isAudiobookTrack(song))) return dealt(songs);
  const recent = new Map<string, number>();
  if (mode === 'smart' && playHistoryMatchesProfile()) for (const { song, playedAt } of usePlayHistory.getState().entries) recent.set(song.id, playedAt);
  const shuffle = (items: Song[]) => mode === 'smart' ? shuffleByRecentListening(items, recent, recentSkips())
    : mode === 'uniform' ? dealt(items) : weightedShuffle(items, mode, ownedPlayCounts());
  const explicitLinks = currentListeningSource()?.links ?? [];
  const adaptations = !remoteKind() ? scopedPlaybackAdaptations() : undefined;
  const automaticLinks = adaptations?.followTransitionsOnShuffle
    ? savedShuffleTransitions(songs, adaptations.transitions,
      (song) => !song.unavailable && !adaptations.disliked.has(song.id) && transitionMusic(song))
    : [];
  // Explicit queue preferences take a conflicting slot before an inferred link.
  return shuffleLinkedGroups(songs, [...explicitLinks, ...automaticLinks], shuffle, lead, leadIndex,
    mode === 'smart' ? spreadShuffleGroups : undefined);
}

let playedSavedQueueId: string | undefined;
let installingSavedQueueId: string | undefined;
let savedQueuePlayerScope = savedQueueScope();
let savedQueueCheckpoint: {
  id: string; queue: Song[]; index: number; position: number; at: number; group: string;
  source: string | null; href: string | null; shuffle: boolean; repeat: RepeatMode; speed: number; dealt: boolean;
  queuedCount: number; radioMode: boolean; radioSeed: Song | null;
} | undefined;

async function archiveSavedQueue(state: PlayerState, explicit = false, force = false): Promise<boolean> {
  const scope = savedQueueScope(), id = state.savedQueueId, song = currentSong(state);
  if (!scope || scope !== savedQueuePlayerScope || !id || !song || id === installingSavedQueueId) return false;
  const before = savedQueueCheckpoint, now = Date.now();
  const space = sessionSpace(song, isAudiobookTrack(song));
  const position = space === 'radio' ? 0 : Math.round(Math.max(0, Math.min(604800, state.positionSec || 0)));
  const sameSession = before?.id === id && before.queue === state.queue && before.index === state.index
    && before.source === state.source && before.href === state.sourceHref && before.shuffle === state.shuffle
    && before.repeat === state.repeat && before.speed === state.speed && before.dealt === state.queueDealt
    && before.queuedCount === state.queuedCount && before.radioMode === state.radioMode && before.radioSeed === state.radioSeed;
  if (!explicit && sameSession && (!force && now - before.at < 60_000 || Math.abs(before.position - position) < 2)) return true;
  const group = before?.id === id ? before.group : state.sourceHref ?? id;
  const checkpoint = { id, queue: state.queue, index: state.index, position, at: now, group,
    source: state.source, href: state.sourceHref, shuffle: state.shuffle, repeat: state.repeat, speed: state.speed, dealt: state.queueDealt,
    queuedCount: state.queuedCount, radioMode: state.radioMode, radioSeed: state.radioSeed };
  savedQueueCheckpoint = checkpoint;
  try {
    if (!explicit && sameSession) {
      await writeSavedQueuePosition(scope, id, position);
      return true;
    }
    const snapshot = savedQueueSnapshot({ ...state, positionSec: position, space });
    return !!snapshot && await writeSavedQueue(scope, id, group, snapshot, explicit);
  } catch (error) {
    if (savedQueueCheckpoint === checkpoint) savedQueueCheckpoint = undefined;
    throw error;
  }
}

export async function saveCurrentQueueToHistory(): Promise<boolean> {
  return archiveSavedQueue(usePlayerStore.getState(), true);
}

export async function resumeSavedQueue(id: string): Promise<boolean> {
  const scope = savedQueueScope(), before = queueRequestOwner(), intent = listeningIntent;
  const owns = captureLyricOwner(before.scope);
  const current = () => !!scope && savedQueueScope() === scope && owns() && ownsQueueRequest(before)
    && intent === listeningIntent && !remoteKind();
  if (!current()) return false;
  const session = await readSavedQueue(id);
  if (!session || !current()) return false;
  const playableIndices: number[] = [];
  const resolved = await prepareListeningSession(session, current, (song, savedIndex) => {
    playableIndices.push(savedIndex);
    const origin = session.trackOrigins?.[savedIndex];
    if (origin === 'mix') return { ...song, fromMix: true, queued: undefined };
    if (origin === 'queued') return { ...song, queued: true, fromMix: undefined };
    if (origin === null && (song.fromMix || song.queued)) return unmarked(song);
    return song;
  }, true);
  if (!current()) return false;
  if (!resolved) {
    if (useAuthStore.getState().offline) useToast.getState().show(tg('Nothing here is downloaded'));
    return false;
  }
  const queuedCount = playableIndices.filter((at) => at > resolved.savedIndex && at <= session.index + (session.nextCount ?? 0)).length;
  const position = resolved.savedIndex === session.index ? session.position : 0;
  const playing = usePlayerStore.getState().playQueue(resolved.songs, resolved.index, session.source, session.href,
    { ordered: true, savedQueueId: id, savedSession: { ...session, position, queuedCount } });
  const resumed = queueRequestOwner(), resumedIntent = listeningIntent;
  const ok = await playing;
  if (!ok || !owns() || !ownsQueueRequest(resumed) || resumedIntent !== listeningIntent || remoteKind()) return false;
  return true;
}

function snapshotListeningState(state: PlayerState): ListeningSession | undefined {
  if (!currentListeningSource()?.separateSessions || listeningQueueScope !== `${profileScopeId()}:${listeningSourceKey()}`) return;
  const song = currentSong(state); if (!song) return;
  const start = Math.max(0, state.index - 250), queue = state.queue.slice(start, start + 500);
  const songs = queue.map(savedListeningSong); if (songs.some((item) => !item)) return;
  const originalAt = state.originalQueue ? Math.max(0, state.originalQueue.findIndex((item) => item.id === song.id) - 250) : 0;
  const originalSongs = state.originalQueue?.slice(originalAt, originalAt + 500).map(savedListeningSong).filter((item): item is NonNullable<typeof item> => !!item);
  return { space: sessionSpace(song, isAudiobookTrack(song)), songs: songs as NonNullable<typeof songs[number]>[],
    index: state.index - start, position: song.url && !song.vod ? 0 : Math.max(0, state.positionSec),
    shuffle: state.shuffle, repeat: state.repeat, speed: state.speed,
    ...(originalSongs?.length ? { originalSongs } : {}), queueDealt: state.queueDealt,
    ...(state.source ? { source: state.source } : {}), ...(state.sourceHref ? { href: state.sourceHref } : {}), savedAt: Date.now() };
}
export function playerOwnsListeningSource(): boolean {
  return listeningQueueScope === `${profileScopeId()}:${listeningSourceKey()}`;
}
function rememberListeningState(state: PlayerState): void {
  const snapshot = snapshotListeningState(state); if (!snapshot) return;
  void mutateListeningSource((value) => ({ ...value, sessions: { ...value.sessions, [snapshot.space]: snapshot } })).catch(() => {});
}
export async function rememberCurrentListeningSession(): Promise<boolean> {
  await useListeningTools.getState().load();
  listeningQueueScope = `${profileScopeId()}:${listeningSourceKey()}`;
  const snapshot = snapshotListeningState(usePlayerStore.getState()); if (!snapshot) return false;
  return mutateListeningSource((value) => ({ ...value, sessions: { ...value.sessions, [snapshot.space]: snapshot } }));
}
/** Only this explicit user action restores and starts a parked listening space. */
export async function resumeListeningSpace(space: ListeningSpace): Promise<boolean> {
  const profile = profileScopeId(), owns = captureLyricOwner(profile), before = queueRequestOwner(), intent = listeningIntent;
  const current = () => owns() && ownsQueueRequest(before) && intent === listeningIntent;
  await useListeningTools.getState().load();
  const session = currentListeningSource()?.sessions[space];
  if (!session || !current() || remoteKind()) return false;
  const resolved = await prepareListeningSession(session, current);
  if (!resolved || !current()) return false;
  rememberListeningState(usePlayerStore.getState());
  usePlayerStore.setState({ shuffle: session.shuffle, repeat: session.repeat, speed: session.speed });
  const start = usePlayerStore.getState().playQueue(resolved.songs, resolved.index, session.source, session.href, { ordered: true });
  const queue = usePlayerStore.getState().queue, seek = resumeSeekGeneration, acceptedIntent = listeningIntent;
  const played = await start;
  if (!played || !owns() || usePlayerStore.getState().queue !== queue || resumeSeekGeneration !== seek || acceptedIntent !== listeningIntent) return false;
  usePlayerStore.setState({ originalQueue: resolved.originalSongs?.length ? resolved.originalSongs : null, queueDealt: session.queueDealt ?? session.shuffle });
  if (session.position > 0 && space !== 'radio') usePlayerStore.getState().seekTo(session.position);
  return true;
}
function isCountableSong(song: Song | null): boolean {
  return !!song && !isSpokenContent(song) && (!song.url || !!song.cueSourceId);
}

export function canSetSleepSongCount(state = usePlayerStore.getState()): boolean {
  const song = currentSong(state);
  return !remoteKind() && isCountableSong(song) && ((song?.duration || state.durationSec) > 0);
}

export function cancelChapterStop(): void {
  if (!usePlayerStore.getState().chapterStop) return;
  usePlayerStore.setState({ chapterStop: null }); applyLoop(activePlayer()); scheduleNextSource(true);
}
export function stopAfterChapter(songId: string, chapters: readonly LocalChapter[], index: number): boolean {
  const state = usePlayerStore.getState(), chapter = chapters[index];
  if (!chapter || currentSong(state)?.id !== songId || remoteKind()) return false;
  const end = chapterEnd(chapters, index, state.durationSec);
  if (end !== null && end <= state.positionSec) return false;
  abortSleepFade(); if (sleepTimeout) clearTimeout(sleepTimeout); sleepTimeout = null;
  songCountGeneration++;
  songCountLocalOnly = false;
  cutCrossfade(); usePlayerStore.setState({ chapterStop: { songId, chapterStart: chapter.start, end, title: chapter.title }, sleepEndsAt: null, ...songCountSleepState(0) });
  applyLoop(activePlayer()); scheduleNextSource(true); return true;
}
export function currentSong(state: PlayerState): Song | null {
  return state.queue[state.index] ?? null;
}

/**
 * The song the mix now playing was built from, or null while what plays is
 * still the queue's own album or playlist. Once playback crosses into the block
 * autoplay appended, the header was still naming the album and linking to it
 * (#65).
 *
 * Playback inferred from the surrounding tracks uses the song before the block.
 * A bounded history snapshot may supply its original seed when the window
 * starts inside the block. An explicitly started mix keeps its own source label.
 */
export function mixSeedOf(state: Pick<PlayerState, 'queue' | 'index' | 'radioMode' | 'radioSeed'>): Song | null {
  return state.radioMode ? null : queueMixSeed(state.queue, state.index, state.radioSeed);
}

/**
 * The song playing was added to the queue by hand, so the header names the
 * queue instead of the source (#65). Unlike a mix this undoes itself: it is a
 * property of the song, and the next one that isn't yours puts the album back
 * along with the way into it.
 */
export function playingQueued(state: Pick<PlayerState, 'queue' | 'index'>): boolean {
  return !!state.queue[state.index]?.queued;
}

/**
 * What `song`'s stream says it is playing, for the screens that show it. Null
 * for anything that isn't a radio broadcasting metadata, and then the song's
 * own title and artist are the whole story.
 */
export function useLiveInfo(song: Song | null | undefined): StreamInfo | null {
  const info = usePlayerStore((s) => s.streamInfo);
  return song?.url ? info : null;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  queue: [],
  index: 0,
  queuedCount: 0,
  isPlaying: false,
  isBuffering: false,
  positionSec: 0,
  durationSec: 0,
  volume: 1,
  speed: 1,
  shuffle: false,
  queueDealt: false,
  repeat: 'off',
  originalQueue: null,
  sleepEndsAt: null,
  ...songCountSleepState(0),
  chapterStop: null,
  source: null,
  sourceHref: null,
  radioMode: false,
  radioSeed: null,
  streamInfo: null,

  playQueue: async (songs, startIndex = 0, source, sourceHref, opts) => {
    if (songs.length === 0) return false;
    if (remoteKind() && songs.some(isOpenListTrack)) {
      useToast.getState().show(tg('OpenList music plays on this device.'));
      return false;
    }
    if (songs.some(cueDeletionBlocked)) { useToast.getState().show(tg('CUE audio is being cleared')); return false; }
    listeningIntent++;
    rememberListeningState(get());
    const tools = currentListeningSource(), incoming = sessionSpace(songs[startIndex] ?? songs[0], isAudiobookTrack(songs[startIndex] ?? songs[0]));
    if (!opts?.savedSession && tools?.separateSessions && incoming !== sessionSpace(currentSong(get()), isAudiobookTrack(currentSong(get())))) {
      const mode = tools.sessions[incoming];
      set(mode ? { shuffle: mode.shuffle, repeat: mode.repeat, speed: mode.speed }
        : incoming === 'podcast' || incoming === 'audiobook' ? { shuffle: false, repeat: 'off' } : {});
    }
    set({ chapterStop: null });
    const links = tools?.links ?? [];
    if (!opts?.ordered && !opts?.restrictToSource && (opts?.shuffled || get().shuffle) && links.length && !songs.some((song) => !!song.url || !!song.podcastChannelId || isAudiobookTrack(song))) {
      songs = expandShuffleLinks(songs, links);
      if (useAuthStore.getState().offline) songs = markUnplayableOffline(songs);
    }
    // Discard offline-unavailable tracks (not downloaded): they can't be
    // played. The initial index is remapped to the tapped song within the
    // already-filtered list. Online never marks `unavailable`, so it doesn't change.
    if (songs.some((s) => s.unavailable)) {
      const tapped = songs[startIndex];
      const playable = songs.filter((s) => !s.unavailable);
      if (playable.length === 0) return false;
      startIndex = tapped && !tapped.unavailable ? Math.max(0, playable.indexOf(tapped)) : 0;
      songs = playable;
    }
    // Offline, a queue with nothing downloaded in it cannot be played at all,
    // and it used to be set anyway: the mini player then showed a song that was
    // never loaded, and pressing play resumed whatever had been loaded before
    // it. Nothing is touched, so what was playing keeps playing.
    if (useAuthStore.getState().offline && !songs.some(playableOffline)) {
      useToast.getState().show(tg('Nothing here is downloaded'));
      return false;
    }
    attachAppState();
    cancelPlaybackRecovery();
    autoplayFetchedFor = null;
    autoplayRound = null;
    // A new queue starts the artist's catalogue over, even the same artist's:
    // what was handed over before is not in this queue.
    artistFill = null;
    const warmIntent = streamWarming.beginQueue();
    const warmAuth = useAuthStore.getState().auth;
    // Before jumping to another list/album, save the current song in the
    // "back" history so we can return to it (Spotify-style). Starting the list
    // that is already playing is not a jump: there is nowhere to go back to,
    // and what it kept of this list is about to stop existing.
    const key = contextKey(source ?? null, sourceHref ?? null);
    if (key) forgetHistoryOf(key);
    if (!key || key !== contextKey(get().source, get().sourceHref)) pushHistory();
    // Mark the source as recently listened (Library "Recents" order, Home grid).
    // Its name travels with it: what was played is drawn from this alone when
    // no list from the server happens to include it.
    if (sourceHref) useLastPlayed.getState().touch(sourceHref, source);
    // Two different things end up shuffled here. The Shuffle button hands the
    // whole list over dealt, with no song picked, so nothing is pinned to the
    // front. Shuffle MODE, on the other hand, is a way of listening rather than
    // a property of one album: a list started while it is on keeps the song
    // that was tapped first and deals the rest, which is what the mode's own
    // button does, and turning the mode off afterwards puts the album back in
    // its order — that is what `originalQueue` is for. Asking for both deals
    // everything: there was no tapped song to keep.
    const dealAll = !opts?.ordered && opts?.shuffled && songs.length > 1;
    const deal = !opts?.ordered && !dealAll && get().shuffle && songs.length > 1;
    const first = songs[startIndex];
    const queued = dealAll
      ? dealPlayerSongs(songs)
      : deal
        ? dealPlayerSongs(songs, first, startIndex)
        : songs;
    const shuffledStart = dealAll ? queued.findIndex((song) => !isDislikedSong(song)) : 0;
    if (dealAll && shuffledStart < 0) {
      useToast.getState().show(tg('All songs in this shuffle are disliked'));
      return false;
    }
    const at = dealAll ? shuffledStart : deal ? 0 : startIndex;
    // What is on screen right now, kept in case the new queue never manages to
    // play. The list goes in before it is loaded on purpose, since that is what
    // makes tapping a song feel immediate, but a load that fails used to leave
    // it there: the app showing one song, the speakers still on the last one,
    // and nothing to say which was which (@ztx-lyghters). Whatever is put back
    // is what is actually playing, so the two agree again.
    const before = captureSnapshot(get());
    const savedQueueId = opts?.savedQueueId ?? newPlaybackQueueGeneration();
    if (before.savedQueueId && before.savedQueueId === playedSavedQueueId) {
      void archiveSavedQueue(get(), false, true).catch(() => {});
    }
    installingSavedQueueId = savedQueueId;
    queueOrigin = null;
    // The desired queue is published before native accepts its source. Its
    // initial zero is not an observed position of the still-audible chapter.
    const parkedLongForm = parkLongFormSource();
    set({
      queue: queued,
      savedQueueId,
      ...(opts?.ordered && !opts.savedSession ? { shuffle: false } : {}),
      index: at,
      queuedCount: opts?.savedSession?.queuedCount ?? 0,
      positionSec: 0,
      durationSec: 0,
      originalQueue: deal ? songs : null,
      // Both ways of dealing count: the Shuffle button of the list (`dealAll`)
      // and tapping a song with the mode already on.
      queueDealt: opts?.savedSession?.queueDealt ?? (dealAll || deal),
      source: source ?? null,
      sourceHref: sourceHref ?? null,
      // A new queue turns off the mix; a saved queue can restore its seed and mode.
      radioMode: opts?.savedSession?.radioMode === true,
      radioSeed: opts?.savedSession?.radioSeed ?? null,
    });
    // Only when there was something to go back to: with nothing playing before,
    // an empty queue says less than the one that failed, and the toast has
    // already said what happened.
    let ok = false;
    let releasedWarming = false;
    try {
      const session = opts?.savedSession;
      const intent = listeningIntent, seek = resumeSeekGeneration, scope = savedQueueScope();
      const accepted = loadToken + 1;
      const startPosition = session ? {
        seconds: session.space === 'radio' ? 0 : session.position,
        requestOffset: !!queued[at] && needsOffsetSeek(queued[at]),
        modes: { shuffle: session.shuffle, repeat: session.repeat, speed: session.speed },
        current: () => get().savedQueueId === savedQueueId && get().queue === queued && get().index === at
          && listeningIntent === intent && resumeSeekGeneration === seek && savedQueueScope() === scope
          && useAuthStore.getState().auth === warmAuth && !remoteKind() && (loadToken === accepted || loadToken === accepted - 1),
      } : undefined;
      ok = await loadIndex(at, true, undefined, startPosition);
    } finally {
      releasedWarming = streamWarming.release(warmIntent);
      if (installingSavedQueueId === savedQueueId) installingSavedQueueId = undefined;
    }
    // A later tap owns both playback and its warming hold. Neither a failed
    // older request nor a profile change may restore the queue it replaced.
    if (!ok && streamWarming.owns(warmIntent) && useAuthStore.getState().auth === warmAuth
      && get().queue === queued && get().index === at && before.queue.length > 0) {
      longFormOwner = parkedLongForm;
      set(restoreSnapshot(before));
      observeLongFormState();
    }
    if (ok && get().savedQueueId === savedQueueId && get().isPlaying && !get().isBuffering) markPlayedHere();
    if (releasedWarming && useAuthStore.getState().auth === warmAuth) warmUpcoming();
    return ok;
  },

  startRadio: async (seed, source) => {
    if (seed.url || seed.unavailable || isSpokenContent(seed)) return false;
    listeningIntent++;
    const cur = currentSong(get());
    if (cur && cur.id === seed.id) {
      // Mix seeded by what's already playing: only the queue AROUND it changes,
      // so we swap the context without touching the player. Going through
      // `playQueue` would `replace()` the source and throw the track back to
      // 0:00, which is not what "start mix" means when you're already listening
      // to that song. We keep `cur` (not `seed`) in the queue: same song, but
      // the object the player is already loaded with.
      pushHistory();
      autoplayFetchedFor = null;
      autoplayRound = null;
      artistFill = null;
      resetWarmed();
      set({
        queue: [cur],
        index: 0,
        queuedCount: 0,
        shuffle: false,
        // Off, for the same reason shuffle is: a mix is an endless line of
        // tracks arriving, and the two playback modes that rearrange a queue
        // with an end have nothing to say about one without. `one` is the case
        // that made this worth doing rather than tidy, since it would hold the
        // seed on screen for ever with the whole mix waiting behind it (#197).
        repeat: 'off',
        queueDealt: false,
        originalQueue: null,
        source,
        sourceHref: null,
        radioMode: true,
        radioSeed: cur,
      });
      // The player is already loaded and was told to loop when it was, so
      // turning repeat off in the state above is not enough on its own: the
      // track would go round again while the mix waited behind it.
      applyLoop(activePlayer());
      // `loadIndex` isn't running, so nothing else is going to persist this.
      scheduleSync();
      await maybeQueueAutoplay();
      return get().queue.length > 1;
    }
    // Play the seed immediately and similar tracks are requested later: waiting
    // for the server to respond before pressing play would make "start mix" feel
    // broken. Awaiting `maybeQueueAutoplay` afterwards doesn't delay playback,
    // only the answer of whether the mix found anything.
    //
    // Repeat goes off before the seed is loaded rather than after, so the load is the thing
    // that tells the player (`applyLoop` reads the state as it goes), and
    // `playQueue` writes it down with the rest of the queue.
    set({ repeat: 'off' });
    await get().playQueue([seed], 0, source);
    set({ radioMode: true, radioSeed: seed });
    await maybeQueueAutoplay();
    return get().queue.length > 1;
  },

  stopRadio: () => {
    set({ radioMode: false, radioSeed: null });
    saveQueueLocal();
  },

  /**
   * The end of the queue, and it means the end (#184).
   *
   * It used to land at the back of the "queued" block, which is where Spotify
   * puts it — but Spotify has no "Play next" beside it. With both in the menu,
   * one going after the current song and the other one place further along is
   * a distinction nobody can see and a name that does not describe itself: the
   * report was somebody adding a record and finding it before the rest of the
   * one already playing. Every player that offers the pair reads it this way
   * (Apple Music's "Play Last", Feishin's `Play.LAST`).
   *
   * The block is left alone: what is in it was put there by "Play next", and
   * this song is not joining it.
   *
   * Adding one from the queue itself hands back the very object that is in it,
   * mark and all, so a song picked out of a mix would have carried the mark
   * into the middle of an album and taken the header with it (`handAdded`).
   */
  addToQueue: (song) => {
    if (cueDeletionBlocked(song)) { useToast.getState().show(tg('CUE audio is being cleared')); return; }
    const { queue } = get();
    if (queue.length === 0) {
      void get().playQueue([song], 0);
      return;
    }
    set({ queue: appendEnd(queue, [song]) });
    scheduleSync();
  },

  playNext: (song) => {
    if (cueDeletionBlocked(song)) { useToast.getState().show(tg('CUE audio is being cleared')); return; }
    const st = get();
    if (st.queue.length === 0) {
      void get().playQueue([song], 0);
      return;
    }
    set(insertNext(st, [song]));
    scheduleSync();
  },

  playSuggestedNow: async (song) => {
    if (song.url || song.unavailable || isSpokenContent(song) || isDislikedSong(song)) return false;
    if (cueDeletionBlocked(song)) { useToast.getState().show(tg('CUE audio is being cleared')); return false; }
    if (useAuthStore.getState().offline && !playableOffline(song)) {
      useToast.getState().show(tg('Nothing here is downloaded'));
      return false;
    }
    const { queue, index, queuedCount } = get();
    if (!queue[index]) return get().playQueue([song], 0);
    const intent = ++listeningIntent, seek = resumeSeekGeneration, requestedLoad = loadToken + 1;
    const owner = captureLyricOwner(), output = remoteKind(), target = index + 1;
    const current = () => owner() && remoteKind() === output && listeningIntent === intent && resumeSeekGeneration === seek
      && (loadToken === requestedLoad || loadToken === requestedLoad - 1)
      && get().queue === queue && get().index === index && get().queuedCount === queuedCount;
    const next = [...queue.slice(0, target), handAdded(song), ...queue.slice(target)];
    cancelPlaybackRecovery();
    return loadIndex(target, true, undefined, undefined, { queue: next, queuedCount, current });
  },

  queueMany: (songs, where) => {
    if (songs.some(cueDeletionBlocked)) { useToast.getState().show(tg('CUE audio is being cleared')); return; }
    if (songs.length === 0) return;
    const st = get();
    // Nothing playing: this is not a queue to add to, it is the queue.
    if (st.queue.length === 0) {
      void get().playQueue(songs, 0);
      return;
    }
    set(where === 'end' ? { queue: appendEnd(st.queue, songs) } : insertNext(st, songs));
    scheduleSync();
  },

  toggle: () => {
    listeningIntent++;
    if (!get().isPlaying) chapterStoppedLoad = -1;
    cancelPlaybackRecovery();
    // The one press that does not change track: what was restored is about to
    // be heard, so what the opening held back is due now.
    endBootQuiet(true);
    const state = get();
    const awaitingSource = !!queueNeedsSource && state.savedQueueId === queueNeedsSource;
    if (!state.isPlaying && !awaitingSource && state.queue[state.index] && (songOver(state)
      || (!remoteKind() && finishedSourceGeneration === activeSourceGeneration))) {
      void loadIndex(nextIndex(false) ?? state.index, true);
      return;
    }
    if (remoteKind()) {
      if (get().isPlaying) {
        remotePause();
        set({ isPlaying: false });
      } else {
        remotePlay();
        set({ isPlaying: true });
      }
      return;
    }
    if (!get().isPlaying && isOpenListTrack(currentSong(get()))) {
      if (useAuthStore.getState().auth && isManualOffline()) {
        useToast.getState().show(tg('Go online to browse or play OpenList music.'));
        return;
      }
      void reloadCurrent(get().positionSec, true);
      return;
    }
    if (awaitingSource) {
      void reloadCurrent(state.positionSec, true);
      return;
    }
    const p = activePlayer();
    if (!p) {
      // No player yet: the restored queue never got as far as loading a track,
      // which offline means none of it is on disk. Going through `loadIndex`
      // plays what can be played, and says so when nothing can.
      const { queue, index } = get();
      if (queue[index]) void loadIndex(index, true);
      return;
    }
    const song = currentSong(state);
    if (Platform.OS === 'android' && !state.isPlaying && song) {
      // Media3 goes idle after a preparation error. Calling play() on that
      // item does not prepare it again, even after the connection is back.
      let idle = false;
      try {
        const status = p.currentStatus;
        idle = status.playbackState === 'idle' && !status.isLoaded && !status.isBuffering;
      } catch {
        // A player handle can be replaced while the native status is read.
      }
      if (idle) {
        const owner = queueRequestOwner();
        // Loading another offline-playable occurrence would apply this
        // track's resume position to the wrong song.
        if (owner.offline && !playableOffline(song)) {
          useToast.getState().show(tg('Nothing here is downloaded'));
          return;
        }
        const intent = listeningIntent;
        const loading = { ...owner, load: owner.load + 1 };
        const current = () => listeningIntent === intent && activePlayer() === p && !remoteKind()
          && (ownsQueueRequest(owner) || ownsQueueRequest(loading));
        void loadIndex(state.index, true, undefined, {
          seconds: state.positionSec,
          requestOffset: needsOffsetSeek(song),
          current,
        });
        return;
      }
    }
    // Effective volume of the current track (user × ReplayGain).
    const vol = effectiveVolume(song);
    const ramp = pauseRampDuration();
    // An instant toggle still supersedes a pending pause callback from an
    // earlier preference value. Only the current intent may settle playback.
    if (!ramp && pauseFadeTimer) {
      clearInterval(pauseFadeTimer);
      pauseFadeTimer = null;
      pendingFade = null;
    }
    if (get().isPlaying) {
      cancelSpeculativePriority();
      // Pausing mid-fade cuts the outgoing: on resume only the current track
      // should play, at normal volume.
      cutCrossfade();
      set({ isPlaying: false });
      const stop = () => {
        try {
          p.pause();
          // Reconcile in case volume changed during the ramp; this way a later
          // play (including system/lock screen) sounds at the real volume.
          p.volume = effectiveVolume(currentSong(get()));
        } catch {
          // ignore
        }
        scheduleSync(); // the "on pause" sync that onStatus does
      };
      // Lower volume and pause when done; leaves volume restored so a later
      // play (including system/lock screen) sounds normal. Backgrounded there
      // is no ramp to wait on: the pause is what matters and it happens now.
      if (ramp) fadeVolume(p, vol, 0, ramp, stop);
      else stop();
    } else {
      // Start silent and ramp up: fade-in on resume. Backgrounded it starts at
      // its own volume instead, because nothing would raise it afterwards.
      try {
        p.volume = ramp ? 0 : vol;
      } catch {
        // ignore
      }
      // A loaded native item can sometimes accept play() without moving.
      // A single delayed observation can recover it without a polling loop.
      let position = get().positionSec;
      try { if (p.currentStatus.isLoaded) position = streamOffsetSec + p.currentStatus.currentTime; } catch { /* stale player handle */ }
      checkSilentResume(p, position);
      try { p.play(); } catch { /* The same one-shot check handles a failed command. */ }
      set({ isPlaying: true });
      if (ramp) {
        fadeVolume(p, 0, vol, ramp, () => {
          try {
            p.volume = effectiveVolume(currentSong(get()));
          } catch {
            // ignore
          }
        });
      }
    }
  },

  next: () => {
    listeningIntent++;
    cancelPlaybackRecovery();
    endBootQuiet();
    const ni = nextIndex(true);
    if (ni != null) {
      const state = get();
      if (state.isPlaying && !remoteKind()) markEarlySkip(currentSong(state), state.positionSec);
      pushHistory();
      void loadIndex(ni, skipAutoplay(get().isPlaying));
    }
  },

  previous: () => {
    listeningIntent++;
    cancelPlaybackRecovery();
    endBootQuiet();
    const { positionSec } = get();
    // Like Spotify: past a few seconds, "previous" restarts the song. In
    // "always" mode (YouTube-style) it always goes to the previous track, no restart.
    if (useSettings.getState().previousButtonMode !== 'always' && positionSec > 3) {
      get().seekTo(0);
      return;
    }
    const playing = get().isPlaying;
    // Step backwards within the current queue as long as we're not at the first track.
    const previousIndex = adjacentSkipIndex(get(), 'previous');
    if (previousIndex !== null) {
      void loadIndex(previousIndex, skipAutoplay(playing));
      return;
    }
    // At the start of the queue: return to the previous context from history.
    // Entries of this same list point further into it, left there by the
    // advances the steps above walked back over.
    const { queue, source, sourceHref } = get();
    const key = contextKey(source, sourceHref);
    const sameList = (e: PlayerSnapshot) =>
      e.queue === queue || (key != null && contextKey(e.source, e.sourceHref) === key);
    let entry = playedHistory.pop();
    while (entry && sameList(entry)) entry = playedHistory.pop();
    if (entry) {
      set(restoreSnapshot(entry, { restart: true }));
      void loadIndex(entry.index, skipAutoplay(playing));
      return;
    }
    get().seekTo(0);
  },

  seekTo: (sec) => {
    // A second of this song, and nothing else. The app's own slider cannot hand
    // over anything but that, and the car can: what reaches here from there is
    // whatever media3 gave the session, which is not always a time (see the car
    // module's `handleSeek`). A position the player cannot answer is not a seek
    // that goes nowhere, it is a player that stops.
    if (!Number.isFinite(sec)) return;
    finishedSourceGeneration = -1;
    chapterStoppedLoad = -1;
    resumeSeekGeneration++;
    if (longFormOwner) longFormOwner.pendingResume = false;
    const hadTrimmedEnd = silenceLoopManaged() || silenceTailManaged();
    silenceSession.manualSeek();
    if (hadTrimmedEnd) {
      applyLoop(activePlayer());
      scheduleNextSource(true);
    }
    cancelPlaybackRecovery();
    const duration = get().durationSec;
    // A radio has no length to stay inside of, and a stream still loading has
    // not said its own yet.
    const target = Math.max(0, duration > 0 ? Math.min(sec, duration) : sec);
    if (get().chapterStop?.end != null && target >= get().chapterStop!.end!) set({ chapterStop: null });
    const song = currentSong(get());
    if (song?.podcastChannelId && podcastOutroReached(target, duration, getPodcastPreferences(song.podcastChannelId))) {
      // An explicit timestamp/slider seek into an outro asks to hear that part.
      podcastOutroLoad = loadToken;
    }
    cutCrossfade();
    if (remoteKind()) {
      remoteSeek(target);
      set({ positionSec: target });
    } else {
      seekActive(target);
    }
    // The server works out the position between reports by letting the clock
    // run, so a jump nobody told it about leaves its panel counting from where
    // the song no longer is.
    const st = get();
    reportState(st.isPlaying ? 'playing' : 'paused', st.queue[st.index], target);
    if (listeningCheckpointEnabled) {
      const snapshot = snapshotListeningState({ ...st, positionSec: target }), owner = queueRequestOwner();
      if (snapshot) void checkpointListeningSession(snapshot, () => ownsQueueRequest(owner)).catch(() => {});
    }
  },

  setVolume: (v) => {
    const volume = Math.max(0, Math.min(1, v));
    set({ volume });
    if (remoteKind()) remoteSetVolume(volume);
    else if (!fadingOut && !pauseFadeTimer) {
      // Mid-fade (crossfade or pause/resume) don't step on the ramp: it
      // converges on its own and volume is restored when done.
      const p = activePlayer();
      if (p) p.volume = effectiveVolume(currentSong(get()));
    }
  },

  setSpeed: (v) => {
    // The ends of what is offered. Android clamps to 0.1–2 on its own, and a
    // rate that came back clamped would leave the list showing a speed that is
    // not the one playing.
    if (!Number.isFinite(v)) return;
    listeningIntent++;
    const song = currentSong(get());
    const spokenKey = spokenSettingsKey(song);
    if (spokenKey) {
      const rate = Math.min(Platform.OS === 'android' ? 3 : 2, Math.max(0.5, v));
      const request = { scope: profileScopeId(), key: spokenKey, rate };
      spokenRateRequest = request;
      if (!remoteKind()) applySpeed(activePlayer(), song);
      const settled = (failed: boolean) => {
        if (spokenRateRequest !== request) return;
        spokenRateRequest = undefined;
        if (request.scope !== profileScopeId() || spokenSettingsKey(currentSong(get())) !== spokenKey) return;
        if (failed) {
          if (!remoteKind()) applySpeed(activePlayer(), currentSong(get()));
          useToast.getState().show(tg("Couldn't save playback settings."));
        }
      };
      void usePodcastPreferences.getState().update(spokenKey, { speed: rate }).then(
        (saved) => settled(!saved),
        () => settled(true),
      );
      return;
    }
    const speed = Math.min(2, Math.max(0.5, v));
    speedIntentGeneration += 1;
    set({ speed });
    // Only the player that is sounding: the reserve gets it when a source is
    // installed on it, and a remote renderer plays at its own pace.
    if (!remoteKind()) applySpeed(activePlayer(), currentSong(get()));
    // A speed change is rare and intentional; persist before a quick restart.
    saveQueueLocal(true);
  },

  jumpTo: (index, kind = 'pick') => {
    listeningIntent++;
    endBootQuiet();
    const { queue } = get();
    if (index < 0 || index >= queue.length) return;
    cancelPlaybackRecovery();
    // Forward jump like any other: "previous" must be able to return.
    pushHistory();
    void loadIndex(index, kind === 'skip' ? skipAutoplay(get().isPlaying) : true);
  },

  removeAt: async (index) => {
    const removal = removeFrom(get(), index);
    if (!removal) return undefined;
    const removed = get().queue[index];
    const { state: next, inQueuedBlock } = removal;
    if (next.queue.length === 0) {
      clearQueueLocal();
      await get().reset();
      return undefined;
    }
    if (removal.wasCurrent) {
      const autoplay = index < next.queue.length && get().isPlaying;
      if (!autoplay && index === next.queue.length) {
        if (remoteKind()) remotePause();
        else {
          queueNeedsSource = get().savedQueueId;
          try { activePlayer()?.pause(); } catch { /* detached output */ }
        }
      }
      set({ ...next, positionSec: 0, durationSec: next.queue[next.index]?.duration ?? 0, isPlaying: autoplay, isBuffering: autoplay });
      await loadIndex(next.index, autoplay);
      scheduleSync();
      return undefined;
    }
    set(next);
    scheduleSync();
    return () => {
      // Only if the queue hasn't changed since then (same reference; auto-advance
      // does not replace it, so the index is adjusted).
      const st = get();
      if (st.queue !== next.queue) return;
      set(restoreRemoved(st, index, removed, inQueuedBlock));
      scheduleSync();
    };
  },

  clearQueue: () => {
    const { queue, index, queuedCount, originalQueue, radioMode, radioSeed } = get();
    const current = queue[index];
    if (!current) return undefined;
    // Clearing also turns off the radio. Otherwise it'd be zombie: autoplay only
    // triggers when STARTING a song, and after clearing none starts, so the icon
    // would say "radio active" on a radio that would never extend.
    set({
      queue: [current],
      index: 0,
      queuedCount: 0,
      originalQueue: null,
      radioMode: false,
      radioSeed: null,
    });
    scheduleSync();
    return () => {
      // Only if the queue is still as the clear left it (nothing new was put on).
      const st = get();
      if (st.queue.length !== 1 || st.queue[0]?.id !== current.id) return;
      set({ queue, index, queuedCount, originalQueue, radioMode, radioSeed });
      scheduleSync();
    };
  },

  stopAndClear: async () => {
    const profile = captureLyricOwner();
    const {
      queue,
      index,
      positionSec,
      queuedCount,
      originalQueue,
      queueDealt,
      shuffle,
      source,
      sourceHref,
      radioMode,
      radioSeed,
    } = get();
    if (queue.length === 0) return undefined;
    // Deliberate stop: also forget the saved copy, so the queue doesn't
    // reappear on app reopen.
    clearQueueLocal();
    await get().reset();
    return () => {
      void (async () => {
        // Only if nothing new was started playing in the meantime.
        if (!profile() || get().queue.length > 0) return;
        attachAppState();
        const savedQueueId = newPlaybackQueueGeneration();
        queueNeedsSource = savedQueueId;
        set({
          queue,
          savedQueueId,
          index,
          positionSec,
          durationSec: queue[index]?.duration ?? 0,
          isPlaying: false,
          queuedCount,
          originalQueue,
          queueDealt,
          shuffle,
          source,
          sourceHref,
          radioMode,
          radioSeed,
        });
        // Like restoring the saved queue: track loaded, paused.
        const loading = loadIndex(index, false), installation = queueRequestOwner();
        const loaded = await loading;
        if (!ownsQueueRequest(installation)) return;
        if (loaded && positionSec > 0) seekActive(positionSec);
        usePlayerStore.setState({ positionSec, isPlaying: false });
        scheduleSync();
      })();
    };
  },

  rateSong: (id, rating) => {
    const patch = (list: Song[]) =>
      list.map((s) => (s.id === id ? { ...s, userRating: rating } : s));
    const { queue, originalQueue } = get();
    set({
      queue: patch(queue),
      originalQueue: originalQueue ? patch(originalQueue) : null,
    });
    // Reflect the rating in already-loaded lists (album, playlist, favorites,
    // search): all expose `songs: Song[]`. Optimistic patch in the React Query
    // cache so the change is visible instantly without re-requesting from server.
    queryClient.setQueriesData({ predicate: () => true }, (data: unknown) => {
      if (!data || typeof data !== 'object') return data;
      const songs = (data as { songs?: Song[] }).songs;
      if (!Array.isArray(songs) || !songs.some((s) => s.id === id)) return data;
      return { ...data, songs: patch(songs) };
    });
  },

  moveTrack: async (from, to) => {
    const next = moveIn(get(), from, to);
    if (!next) return;
    set(next);
    saveQueueLocal();
    scheduleSync();
  },

  toggleShuffle: () => {
    listeningIntent++;
    const { shuffle, queue, index, originalQueue, source, sourceHref, queuedCount } = get();
    const current = queue[index];
    const upnpActive = remoteKind() === 'upnp';
    // Same reasoning as starting a list again (see `forgetHistoryOf`): the
    // order changes under the list being played, so where the back history had
    // you in it no longer means anything. Left in, ⏮️ restored one of those
    // positions along with the shuffle it was taken with, which turned the
    // button you had just pressed back off by itself.
    const key = contextKey(source, sourceHref);
    if (key) forgetHistoryOf(key);

    if (!shuffle) {
      const canLink = current && !current.url && !current.podcastChannelId && !isAudiobookTrack(current);
      const followsTransitions = canLink && !remoteKind() && scopedPlaybackAdaptations()?.followTransitionsOnShuffle;
      const ordered = followsTransitions
        ? shuffleAfterManualTracks(queue, index, queuedCount, dealPlayerSongs)
        : currentListeningSource()?.links.length && !upnpActive && canLink
          ? { queue: dealPlayerSongs(queue, current, index), index: 0 }
          : shuffleOn(queue, index, upnpActive, dealPlayerSongs);
      // `originalQueue` keeps the marks that shuffling takes off.
      set({
        shuffle: true,
        queueDealt: true,
        originalQueue: queue,
        queuedCount: 0,
        ...ordered,
      });
    } else if (originalQueue && current) {
      set({
        shuffle: false,
        queueDealt: false,
        ...unshuffleQueue(queue, originalQueue, index),
        originalQueue: null,
        queuedCount: 0,
      });
    } else {
      set({ shuffle: false, queueDealt: false, originalQueue: null, queuedCount: 0 });
    }
    scheduleSync();
  },

  cycleRepeat: () => {
    listeningIntent++;
    // First tap: repeat current song ('one'); second: whole queue ('all');
    // third: off. Like Feishin.
    const order: RepeatMode[] = ['off', 'one', 'all'];
    const repeat = order[(order.indexOf(get().repeat) + 1) % order.length];
    set({ repeat });
    applyLoop(activePlayer());
    // It travels with the queue now, so it is written down like the rest of it
    // instead of waiting for the next thing that happens to save.
    scheduleSync();
  },

  setSleepTimer: (minutes) => {
    songCountGeneration++;
    songCountLocalOnly = false;
    cancelChapterStop();
    if (sleepTimeout) clearTimeout(sleepTimeout);
    sleepTimeout = setTimeout(fireSleepTimer, minutes * 60_000);
    armSleepFade(minutes * 60_000);
    if (remoteKind() === 'upnp') void upnpSetSleepTimer(minutes * 60);
    set({ sleepEndsAt: Date.now() + minutes * 60_000, ...songCountSleepState(0) });
  },

  setSleepAtSongEnd: (songs = 1) => {
    if (!Number.isSafeInteger(songs) || songs < 1 || (songs > 1 && !canSetSleepSongCount(get()))) return false;
    songCountGeneration++;
    songCountLocalOnly = songs > 1;
    sleepFinishedSource = -1;
    cancelChapterStop();
    cutCrossfade();
    if (sleepTimeout) clearTimeout(sleepTimeout);
    sleepTimeout = null;
    // No fade: the song ends on its own, and fading its end would ruin exactly
    // what was asked to be heard in full.
    abortSleepFade();
    if (remoteKind() === 'upnp') void upnpSetSleepTimer(null);
    set({ sleepEndsAt: null, ...songCountSleepState(songs) });
    return true;
  },

  cancelSleepTimer: () => {
    songCountGeneration++;
    songCountLocalOnly = false;
    cancelChapterStop();
    if (sleepTimeout) clearTimeout(sleepTimeout);
    sleepTimeout = null;
    abortSleepFade();
    if (remoteKind() === 'upnp') void upnpSetSleepTimer(null);
    set({ sleepEndsAt: null, ...songCountSleepState(0) });
  },

  restoreFromServer: async (replace = false) => {
    const { auth, offline } = useAuthStore.getState();
    if (!auth || offline || (!replace && get().queue.length > 0)) return false;
    const owner = queueRequestOwner();
    let saved;
    try {
      saved = await getPlayQueue(auth);
    } catch {
      return false;
    }
    if (!ownsQueueRequest(owner)) return false;
    if (!saved || saved.entries.length === 0) return false;
    const songs = saved.entries;
    const index = saved.current
      ? Math.max(0, songs.findIndex((s) => s.id === saved.current))
      : 0;
    const positionSec = (saved.position ?? 0) / 1000;
    // If something already started playing in the meantime, don't override the
    // queue — unless overriding it is the whole request.
    if (!replace && get().queue.length > 0) return false;
    attachAppState();
    // This queue is the server's word and not this device's, so it is not
    // pushed back until something is actually played from it (see
    // `playedHere`). Otherwise adopting a queue and putting the phone away
    // wrote it straight back, stamped with our name.
    clearPlayedHere();
    queueOrigin = 'server queue';
    autoplayFetchedFor = null;
    autoplayRound = null;
    artistFill = null;
    artistRound = null;
    resetWarmed();
    const savedQueueId = newPlaybackQueueGeneration();
    queueNeedsSource = savedQueueId;
    set({
      queue: songs,
      savedQueueId,
      index,
      queuedCount: 0,
      originalQueue: null,
      positionSec,
      durationSec: songs[index]?.duration ?? 0,
      isPlaying: false,
      source: null,
      sourceHref: null,
      // The server queue is pure Subsonic: it has no place to carry this, so
      // a radio recovered from there stops being one. The local copy does save
      // it, and it's tried first (see `restoreQueue`). Same for a queue that
      // was dealt: what comes back is an order, with nothing to say it was one.
      radioMode: false,
      radioSeed: null,
      queueDealt: false,
    });
    // Load the track (without playing) and leave the position ready.
    const loading = loadIndex(index, false), installation = queueRequestOwner();
    const loaded = await loading;
    // A tap that landed while this was loading owns the player now (`loadToken`
    // saw to that). What is left here belongs to the queue being restored, and
    // running it against another one would drop somebody else's song at the
    // position this one was left at, paused.
    if (!ownsQueueRequest(installation)) return true;
    if (!loaded && !remoteKind()) {
      try { activePlayer()?.pause(); } catch { /* The old source may already be gone. */ }
    }
    if (loaded && positionSec > 0) seekActive(positionSec);
    usePlayerStore.setState({ positionSec, isPlaying: false });
    return true;
  },

  restoreFromStorage: async (onRestored) => {
    const key = queueStorageKey();
    if (!key || get().queue.length > 0) return true;
    const owner = queueRequestOwner();
    const speedIntent = speedIntentGeneration;
    let saved: StoredQueue | null = null;
    try {
      const raw = await getItem(key);
      saved = raw ? (JSON.parse(raw) as StoredQueue) : null;
    } catch {
      return false;
    }
    if (!ownsQueueRequest(owner) || queueStorageKey() !== key) return true;
    if (!saved || !Array.isArray(saved.queue)) return false;
    let checkpoint: Awaited<ReturnType<typeof readPlaybackCheckpoint>>;
    try {
      checkpoint = await readPlaybackCheckpoint(owner.scope, key, playbackCheckpointIdentity(saved), {
        current: () => ownsQueueRequest(owner) && queueStorageKey() === key,
      });
    } catch { /* The encrypted queue remains usable if a small checkpoint fails. */ }
    if (!ownsQueueRequest(owner) || queueStorageKey() !== key) return true;
    // What the comparison with the server's copy is made against.
    localSavedAt = checkpoint?.savedAt ?? saved.savedAt ?? 0;
    // Saved empty queue = the user emptied it on purpose: nothing to
    // restore, but the server backup should also not enter. How they were
    // listening does come back: it outlived the queue while the app was open,
    // and there is no reason for it to stop doing so because the app was
    // closed.
    if (saved.queue.length === 0) {
      set({
        shuffle: saved.shuffle === true,
        queueDealt: false,
        repeat: isRepeatMode(saved.repeat) ? saved.repeat : 'off',
        ...(speedIntentGeneration === speedIntent ? { speed: savedSpeed(saved) } : {}),
      });
      onRestored?.();
      return true;
    }
    // If something already started playing in the meantime, don't override the queue.
    if (get().queue.length > 0) return true;
    const stopped = Math.min(Math.max(0, Number.isInteger(saved.index) ? saved.index! : 0), saved.queue.length - 1);
    const playable = useAuthStore.getState().offline ? resumableAt(saved.queue, stopped, playableOffline) : stopped;
    const index = playable < 0 ? stopped : playable;
    const positionSec = index !== stopped ? 0 : checkpoint?.positionSec ?? (
      typeof saved.positionSec === 'number' && Number.isFinite(saved.positionSec)
        ? Math.max(0, saved.positionSec)
        : 0);
    attachAppState();
    queueOrigin = 'saved queue';
    autoplayFetchedFor = null;
    autoplayRound = null;
    artistFill = null;
    artistRound = null;
    resetWarmed();
    const savedQueueId = saved.savedQueueScope === savedQueueScope() && typeof saved.savedQueueId === 'string'
      && /^[a-z0-9_-]{1,96}$/i.test(saved.savedQueueId) ? saved.savedQueueId : newPlaybackQueueGeneration();
    queueNeedsSource = savedQueueId;
    set({
      queue: saved.queue,
      savedQueueId,
      index,
      queuedCount: 0,
      originalQueue: null,
      positionSec,
      durationSec: saved.queue[index]?.duration ?? 0,
      isPlaying: false,
      // Restored like `radioMode`: without this the "playing from" header
      // vanished once Android killed the app in the background and the queue
      // came back from disk.
      source: typeof saved.source === 'string' ? saved.source : null,
      sourceHref: typeof saved.sourceHref === 'string' ? saved.sourceHref : null,
      // If it was a radio, it still is: closing the app should not leave it
      // silent when reaching the end of what was already queued.
      radioMode: saved.radioMode === true,
      radioSeed: saved.radioSeed ?? null,
      // The queue was saved already shuffled, so this only restores the button:
      // nothing is reordered on the way back in. `originalQueue` stays null
      // (see `StoredQueue`), which turning shuffle off handles on its own.
      shuffle: saved.shuffle === true,
      queueDealt: saved.dealt === true,
      repeat: isRepeatMode(saved.repeat) ? saved.repeat : 'off',
      ...(speedIntentGeneration === speedIntent ? { speed: savedSpeed(saved) } : {}),
    });
    // Signed provider links are resolved when playback is requested, so a
    // cold start can display the saved file even when OpenList is unreachable.
    if (playable < 0 || isOpenListTrack(saved.queue[index])) {
      onRestored?.();
      return true;
    }
    const loading = loadIndex(index, false), installation = queueRequestOwner();
    const loaded = await loading;
    // Same as the server restore above: only if this queue is still the one.
    if (!ownsQueueRequest(installation)) return true;
    if (loaded && positionSec > 0) seekActive(positionSec);
    usePlayerStore.setState({ positionSec, isPlaying: false });
    onRestored?.();
    return true;
  },

  restoreQueue: async () => {
    // Everything speculative stays out of the way until the app is up (see
    // `startBootQuiet`): what comes back here is a queue nobody has asked to
    // hear yet.
    startBootQuiet();
    // The local copy is the most faithful (includes downloads, radios and
    // offline mode); the server one is a backup for fresh sessions —
    // except when the local copy says the queue was emptied on purpose.
    //
    // Timed as one: it reads the saved queue out of SecureStore, up to five
    // hundred songs of it, and loads its track into the player. That is the
    // last thing the opening waits for.
    await timed('boot queue', async () => {
      const owner = queueRequestOwner();
      let restored: ReturnType<typeof queueRequestOwner> | undefined;
      const handled = await get().restoreFromStorage(() => { restored = queueRequestOwner(); });
      if (!handled && ownsQueueRequest(owner) && get().queue.length === 0) {
        await get().restoreFromServer();
        return;
      }
      // Not awaited, and not now: it is a whole queue coming down the wire and
      // the first screens are asking for what they draw (#50). It replaces this
      // one only if it turns out to be newer, and only while nobody has started
      // listening here.
      // Only a completed restore schedules adoption. A superseded read's
      // `true` means "do not fall back", not ownership of the new queue.
      if (restored) {
        const installed = restored;
        setTimeout(() => { if (ownsQueueRequest(installed)) void adoptNewerServerQueue(); }, 4000);
      }
    });
  },

  reloadCurrent: () => {
    const { queue, index, positionSec, isPlaying } = get();
    const song = queue[index];
    // Radio (own url) and anything playing from disk sound the same whatever
    // the server URL is, so there is nothing to reload against a new one.
    if (!song || song.url || localSourceFor(song)) return;
    // Cast (UPnP) carries its own session; don't touch it.
    if (remoteKind()) return;
    // Paused, there's no audio to preserve: abrupt reload, simpler and safer.
    // Playing, seamless handoff against the new host (see `handoffToNewSource`).
    if (isPlaying) handoffToNewSource(index, song, positionSec);
    else hardReload(index, positionSec, false);
  },

  reset: async (forProfile = false) => {
    listeningIntent++;
    if (!forProfile) {
      rememberListeningState(get());
      if (get().savedQueueId === playedSavedQueueId) void archiveSavedQueue(get(), false, true).catch(() => {});
    }
    playedSavedQueueId = undefined;
    installingSavedQueueId = undefined;
    queueNeedsSource = undefined;
    finishedSourceGeneration = -1;
    savedQueueCheckpoint = undefined;
    cancelChapterStop();
    // Clearing an empty queue also cancels a disk read/native load still on
    // its way; returning to the same account cannot revive that old intent.
    loadToken++;
    resetWarmed();
    cancelPlaybackRecovery();
    get().cancelSleepTimer();
    clearPlayedHere();
    autoplayFetchedFor = null;
    autoplayRound = null;
    artistFill = null;
    similarArtistsCache = null;
    stopPeriodicSync();
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    // On reset (profile change/exit) the remote output is cut without
    // resuming locally: the queue is going away anyway.
    if (remoteKind() === 'upnp') void upnpDisconnect(true);
    else if (remoteKind() === 'jukebox') void jukeboxDisconnect(true);
    cutCrossfade();
    try {
      activePlayer()?.pause();
    } catch {
      // ignore
    }
    clearLockScreen();
    playedHistory = [];
    setStreamOffset(0);
    sourceHasLength = null;
    scrobbledThisTrack = false;
    // timeOffset support is per server: re-check on change. The one in flight
    // goes with it, or the next profile would be handed this one's answer.
    transcodeOffsetSupported = null;
    transcodeOffsetAsking = null;
    // What failed to play belonged to the queue that is going away, and song
    // ids are only unique within the account that issued them.
    failedSource.clear();
    errorTrackId = null;
    errorAttempts = 0;
    set({
      queue: [],
      savedQueueId: undefined,
      index: 0,
      queuedCount: 0,
      isPlaying: false,
      isBuffering: false,
      positionSec: 0,
      durationSec: 0,
      // Shuffle and repeat are how somebody listens, not something a queue
      // owns, and they already survive closing the app (#102). Emptying the
      // queue is a smaller event than that, so it cannot be the one that
      // forgets them: holding Play to clear was turning both off, and turning
      // them back on by hand afterwards is exactly the chore #102 was about.
      // Changing account is the real exception, since the mode being restored
      // belongs with the other profile's queue.
      // The speed goes with them, and for the same reason: it is about
      // listening, not about this queue.
      ...(forProfile ? { shuffle: false, repeat: 'off' as const, speed: 1 } : {}),
      // Not one of those two: this is about the queue that is going away, not
      // about how somebody listens.
      queueDealt: false,
      originalQueue: null,
      source: null,
      sourceHref: null,
      radioMode: false,
      radioSeed: null,
    });
    // After the `set`, not before: emptying the queue is what sends the
    // "stopped" from the subscription below, and it needs the answer this
    // profile already gave. Support is per server, so the next account asks
    // again.
    playbackReportSupported = null;
    playbackReportAsking = null;
  },
}));

// A task waiting for a speculative slot must not outlive its account, offline
// mode or opt-in setting. Preserve any currently loading tap's own hold.
useAuthStore.subscribe((state, previous) => {
  if (state.auth !== previous.auth || state.offline !== previous.offline || state.offlineSource !== previous.offlineSource) {
    spokenRateRequest = undefined;
  }
  if (state.auth !== previous.auth || state.offline !== previous.offline || state.offlineSource !== previous.offlineSource || state.autoOffline !== previous.autoOffline) {
    lastBackgroundPowerStatus = null;
    queueSaveContext = undefined;
    queueContentVersion++;
    queueDirty = true;
    lastPositionCheckpointAt = 0;
    listeningCheckpointEnabled = !!currentListeningSource()?.separateSessions;
    if (listeningQueueScope !== `${profileScopeId()}:${listeningSourceKey()}`) listeningQueueScope = null;
    if (savedQueuePlayerScope !== savedQueueScope()) {
      savedQueuePlayerScope = savedQueueScope();
      playedSavedQueueId = undefined;
      installingSavedQueueId = undefined;
      savedQueueCheckpoint = undefined;
      cancelSongCountSleep();
      usePlayerStore.setState({ savedQueueId: undefined });
    }
    if (listeningSaveTimer) clearTimeout(listeningSaveTimer); listeningSaveTimer = null;
    cancelChapterStop();
    cancelSpeculativePriority();
    streamWarming.invalidate();
    syncPlaybackPowerPolicy();
  }
});
useListeningTools.subscribe(() => { listeningCheckpointEnabled = !!currentListeningSource()?.separateSessions; });
useSettings.subscribe((state, previous) => {
  if (state.preloadUpcoming === previous.preloadUpcoming) return;
  streamWarming.invalidate();
  if (state.preloadUpcoming) warmUpcoming();
});

// Gapless: what comes next changes with the queue, the position in it, the
// repeat mode and the "stop at end of song" timer. Watching the store beats
// hooking every action that touches them (add to queue, reorder, remove,
// shuffle, autoplay…), where the queued track would go stale by omission.
usePlayerStore.subscribe((st, prev) => {
  if (st.isPlaying && !prev.isPlaying) scheduleNextSource();
  if (st.queue !== prev.queue || st.index !== prev.index) {
    if (songCountLocalOnly && !isCountableSong(currentSong(st))) cancelSongCountSleep();
    if (st.chapterStop && (st.queue !== prev.queue || st.index !== prev.index)) cancelChapterStop();
    if (st.queue.length && (!prev.queue.length || st.queue !== prev.queue)) listeningQueueScope = `${profileScopeId()}:${listeningSourceKey()}`;
  }
  if (st.chapterStop !== prev.chapterStop) { applyLoop(activePlayer()); scheduleNextSource(true); }
  if (!!st.sleepSongsLeft !== !!prev.sleepSongsLeft) {
    applyLoop(activePlayer());
    scheduleNextSource(true);
  }
  if (st.queue !== prev.queue || st.index !== prev.index || st.shuffle !== prev.shuffle || st.repeat !== prev.repeat || st.speed !== prev.speed || (!st.isPlaying && prev.isPlaying)) {
    if (listeningSaveTimer) clearTimeout(listeningSaveTimer);
    if (currentListeningSource()?.separateSessions) listeningSaveTimer = setTimeout(() => { listeningSaveTimer = null; rememberListeningState(usePlayerStore.getState()); }, 350);
  }
  if (!st.isPlaying && prev.isPlaying) cancelSpeculativePriority();
  if (st.queue.length === 0 && prev.queue.length > 0) {
    resetWarmed();
    silenceOwner = null;
    silenceSession.clear();
    useSilenceTrim.getState().cancelInspection();
  }
  if (st.queue[st.index]?.id !== prev.queue[prev.index]?.id) {
    playbackOutage.trackChanged(st.queue[st.index]?.id ?? null);
    if (!playbackOutage.waiting) clearBackgroundRetryTimer();
  }
  if (!st.isPlaying && prev.isPlaying && playbackOutage.pending && !stoppingFailedPlayback) cancelPlaybackRecovery();
  if (
    st.queue !== prev.queue ||
    st.index !== prev.index ||
    st.repeat !== prev.repeat ||
    st.sleepAtSongEnd !== prev.sleepAtSongEnd
  ) {
    if (st.queue !== prev.queue || st.index !== prev.index) {
      if (transitionPreview && (transitionPreview.queue !== st.queue || transitionPreview.index !== st.index)) transitionPreview = null;
      if (transitionReserve && (transitionReserve.queue !== st.queue || transitionReserve.index !== st.index)) dropTransitionReserve();
    }
    scheduleNextSource();
    // What is coming has moved, so the warming window has too. Queueing the
    // next source is not this: that hands the track to the player, which
    // decides for itself when to start buffering it, and it does so near the
    // end of the one playing. This is the request that reaches the server now,
    // which is the point on a proxy that has to fetch the file from somewhere
    // else first. Cheap when nothing changed: it is off unless asked for, and
    // it remembers what it has already warmed.
    warmUpcoming();
    cacheUpcoming();
  }
  // Pausing, resuming and stopping, told to the server (see `reportState`).
  // Watching the store is what makes this cover every way playback stops: the
  // button, the notification, the headphones, the sleep timer, the car, and the
  // long press on Play that empties the queue. Hooking the actions instead left
  // whichever one was added last reporting nothing.
  if (st.queue.length === 0 && prev.queue.length > 0) {
    // The queue emptied: that is over, not paused. Read from `prev`, since
    // there is no longer a song here to name.
    reportState('stopped', prev.queue[prev.index], prev.positionSec);
  } else if (st.isPlaying !== prev.isPlaying) {
    reportState(st.isPlaying ? 'playing' : 'paused', st.queue[st.index], st.positionSec);
  }
  if (st.queue !== prev.queue || st.index !== prev.index || st.repeat !== prev.repeat
    || st.sleepAtSongEnd !== prev.sleepAtSongEnd || st.chapterStop !== prev.chapterStop) syncJukeboxUpcoming();
  // What the saved queue holds, position aside (see `queueDirty`).
  if (
    st.queue !== prev.queue ||
    st.index !== prev.index ||
    st.source !== prev.source ||
    st.sourceHref !== prev.sourceHref ||
    st.radioMode !== prev.radioMode ||
    st.radioSeed !== prev.radioSeed ||
    st.shuffle !== prev.shuffle ||
    st.repeat !== prev.repeat ||
    st.speed !== prev.speed ||
    st.savedQueueId !== prev.savedQueueId
  ) {
    queueDirty = true;
    queueContentVersion++;
  }
  if (st.queue !== prev.queue || st.index !== prev.index || st.speed !== prev.speed || st.repeat !== prev.repeat
    || st.sleepEndsAt !== prev.sleepEndsAt || st.chapterStop !== prev.chapterStop || st.sleepSongsLeft !== prev.sleepSongsLeft)
    syncPlaybackPowerPolicy();
});

usePlaybackAdaptations.subscribe((state, before) => {
  if (state.disliked === before.disliked && state.transitions === before.transitions) return;
  if (state.transitions !== before.transitions) dropTransitionReserve();
  scheduleNextSource(true);
  syncPlaybackPowerPolicy();
  syncJukeboxUpcoming();
});

useSettings.subscribe((next, before) => {
  if (next.crossfadeSec !== before.crossfadeSec || next.replayGain !== before.replayGain
    || next.preferDownloads !== before.preferDownloads || next.autoplaySimilar !== before.autoplaySimilar)
    syncPlaybackPowerPolicy();
});
useEqualizer.subscribe((next, before) => {
  if (next.enabled === before.enabled) return;
  for (const player of players) {
    if (player) next.attach(player);
  }
  syncPlaybackPowerPolicy();
});
useDownloads.subscribe((next, before) => { if (next.files !== before.files) syncPlaybackPowerPolicy(); });
usePodcastDownloads.subscribe((next, before) => { if (next.files !== before.files) syncPlaybackPowerPolicy(); });
useSongCache.subscribe((next, before) => { if (next.entries !== before.entries) syncPlaybackPowerPolicy(); });
useNetworkType.subscribe((next, before) => { if (next.cellular !== before.cellular) syncPlaybackPowerPolicy(); });
usePodcastPreferences.subscribe((state, previous) => {
  if (state.values === previous.values && state.ready === previous.ready && state.profile === previous.profile) return;
  const song = currentSong(usePlayerStore.getState());
  const key = spokenSettingsKey(song);
  if (key && state.ready && state.values[key] !== previous.values[key] && !remoteKind()) applySpeed(activePlayer(), song);
  syncPlaybackPowerPolicy();
});

// Preferences are infrequent events. Do not subscribe the analyzer to every
// playback position update or launch one decoder per render.
useSilenceTrim.subscribe((state, previous) => {
  if (state.enabled === previous.enabled && state.hydrated === previous.hydrated
    && state.thresholdDb === previous.thresholdDb && state.minimumSilenceMs === previous.minimumSilenceMs
    && state.scanSeconds === previous.scanSeconds) return;
  inspectCurrentSilence();
  syncPlaybackPowerPolicy();
  applyLoop(activePlayer());
  scheduleNextSource(true);
});

// A song starred or unstarred anywhere in the app: the heart outside it follows.
onFavoritesChange(() => {
  const p = activePlayer();
  const song = currentSong(usePlayerStore.getState());
  if (p && song && lockOwner === p) applyLockScreenFavorite(p, song);
});

/** A-B is a native playback boundary, independent of the background status cadence. */
export function setPlaybackRepeatSection(start?: number, end?: number): void {
  const song = currentSong(usePlayerStore.getState()), player = activePlayer();
  if (!song || !player || remoteKind() || typeof player.setABRepeat !== 'function') throw new Error('A-B repeat is available for playback on this phone');
  if (start === undefined || end === undefined) {
    useRepeatSection.setState({ section: null }); player.setABRepeat(null,null); applyLoop(player); scheduleNextSource(true); return;
  }
  if (!validRepeatSection(start,end,usePlayerStore.getState().durationSec || song.duration)) throw new Error('Choose a valid A-B range of at least one second');
  if (streamOffsetSec !== 0) throw new Error('Restart the track from the beginning before setting A-B repeat');
  queuedNext = null; preparingNext = null; player.clearNextSource();
  player.setABRepeat(start,end);
  useRepeatSection.setState({ section: { profile: profileScopeId(), songId: song.id, start,end } });
  applyLoop(player); syncPlaybackPowerPolicy();
}
export function playbackRepeatPosition(): number { try { return (activePlayer()?.currentTime ?? usePlayerStore.getState().positionSec) + streamOffsetSec; } catch { return usePlayerStore.getState().positionSec; } }
