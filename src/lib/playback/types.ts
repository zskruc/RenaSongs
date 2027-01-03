import type { Song } from '@/api/backend';
import type { ListeningSession } from '@/lib/listeningTools';
import type { ChapterStop } from '@/lib/localChapters';
import type { RepeatMode } from '@/lib/queue';
import type { TrackTuning } from '@/lib/trackTuning';

/**
 * Why the queue is moving, which decides whether paused stays paused.
 *
 * `skip` is stepping through: ⏭, ⏮ and the swipe across the player's cover.
 * `pick` is choosing one, out of the queue or the car's list, and that is an
 * instruction to play it whatever the setting says.
 */
export type JumpKind = 'pick' | 'skip';

export interface LaunchRestore {
  rememberMusicPosition: boolean;
  autoplayAllowed: () => boolean;
}

export interface StoredQueue {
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
  trackTuning: TrackTuning | null;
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
      /** Set the mix context before loading the seed triggers its first recommendation round. */
      radioSeed?: Song;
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
  setTrackTuning: (songId: string, value: Partial<Pick<TrackTuning, 'rate' | 'semitones'>> | null) => void;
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
  restoreFromServer: (replace?: boolean, rememberMusicPosition?: boolean) => Promise<boolean>;
  /** Restores the queue saved on this device (paused unless opted in at launch).
   *  Returns true if there was a local copy (even an intentionally emptied
   *  queue): in that case the server backup should not enter. */
  restoreFromStorage: (onRestored?: () => void, launch?: LaunchRestore) => Promise<boolean>;
  /** Only the first hydrated profile passes a launch visibility check. */
  restoreQueue: (launchVisible?: () => boolean) => Promise<void>;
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
