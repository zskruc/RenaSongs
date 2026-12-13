/** Recovery policy shared by the player's timer and network-change listener. */
export const BACKGROUND_RETRY_FIRST_MS = 15_000;
export const BACKGROUND_RETRY_MS = 60_000;
export const BACKGROUND_RETRY_ROUNDS = 30;
export const NETWORK_RESUME_WINDOW_MS = 15 * 60 * 1000;
export const RADIO_RECONNECT_DELAYS = [4_000, 10_000, 20_000, 40_000] as const;

/** The decoder may report either an I/O error or a live stream ending early. */
export function isLiveRadio(song: { url?: string; vod?: boolean; cueSourceId?: string } | null | undefined): boolean {
  return !!song?.url && !song.vod && !song.cueSourceId && /^https?:\/\//i.test(song.url);
}

export function retryableRadioError(message: string): boolean {
  if (/parsing|unsupported|malformed|cleartext|certificate|file_not_found|\b(?:400|401|403|404|410)\b/i.test(message)) return false;
  return /network|socket|timeout|timed out|connection|\bio[ _-]|error_code_io_|http|unexpected end|source error|unable to connect/i.test(message);
}

interface RecoveryContext {
  songId: string | null;
  isPlaying: boolean;
  background: boolean;
  remote: boolean;
}

export interface PlaybackRecoveryTicket {
  generation: number;
  songId: string;
  positionSec: number;
}

interface PlaybackStatus {
  playing: boolean;
  isLoaded: boolean;
  isBuffering: boolean;
  error?: string | null;
}

/** Android reports playing intent during buffering; that is not recovery. */
export function playbackIsRunning(status: PlaybackStatus): boolean {
  return status.playing && status.isLoaded && !status.isBuffering && !status.error;
}

/** No native objects or timers: a canceled attempt can never regain ownership. */
export class PlaybackOutage {
  private generation = 0;
  private failure: { songId: string; positionSec: number; at: number; rounds: number; maxRounds: number } | null = null;
  waiting = false;
  private recovering = false;

  get pending(): boolean {
    return !!this.failure;
  }
  get rounds(): number { return this.failure?.rounds ?? 0; }

  remember(songId: string, positionSec: number, now: number, background: boolean, maxRounds = BACKGROUND_RETRY_ROUNDS): boolean {
    if (this.failure?.songId !== songId) {
      this.generation++;
      this.failure = { songId, positionSec, at: now, rounds: 0, maxRounds };
    }
    const started = background && !this.waiting;
    this.waiting ||= background;
    return started;
  }

  cancel(): void {
    this.generation++;
    this.failure = null;
    this.waiting = false;
    this.recovering = false;
  }

  trackChanged(songId: string | null): void {
    if (this.failure && this.failure.songId !== songId) this.cancel();
  }

  /** Foreground ends the unattended wait, but a later network edge can rescue it. */
  leaveBackground(): boolean {
    const waiting = this.waiting;
    if (waiting) {
      this.generation++;
      this.waiting = false;
      this.recovering = false;
    }
    return waiting;
  }

  owns(ticket: PlaybackRecoveryTicket): boolean {
    return ticket.generation === this.generation && ticket.songId === this.failure?.songId;
  }

  /** Queue edits may move this same song while audio initialization awaits. */
  targetIndex(
    ticket: PlaybackRecoveryTicket,
    state: { queue: readonly { id: string }[]; index: number },
    remote: boolean,
  ): number | null {
    if (!this.owns(ticket) || remote || state.queue[state.index]?.id !== ticket.songId) return null;
    return state.index;
  }

  private ticket(): PlaybackRecoveryTicket {
    const failure = this.failure!;
    return { generation: this.generation, songId: failure.songId, positionSec: failure.positionSec };
  }

  retry(context: RecoveryContext): PlaybackRecoveryTicket | null {
    if (!this.failure || !this.waiting) return null;
    if (!context.background || context.remote || !context.isPlaying || context.songId !== this.failure.songId) {
      this.cancel();
      return null;
    }
    if (++this.failure.rounds > this.failure.maxRounds) {
      this.leaveBackground();
      return null;
    }
    // An older offset-seek query can still be pending when this round starts.
    this.generation++;
    this.recovering = true;
    return this.ticket();
  }

  networkReturned(context: RecoveryContext, now: number): PlaybackRecoveryTicket | null {
    if (!this.failure) return null;
    if (context.remote || context.songId !== this.failure.songId ||
        (context.isPlaying && !this.waiting && !this.recovering) || now - this.failure.at > NETWORK_RESUME_WINDOW_MS) {
      this.cancel();
      return null;
    }
    // Invalidate any older retry still waiting on the native player.
    this.generation++;
    this.waiting = false;
    this.recovering = true;
    return this.ticket();
  }

  observeStatus(songId: string | null, status: PlaybackStatus, positionSec: number): boolean {
    this.trackChanged(songId);
    if (!this.failure || !playbackIsRunning(status)) return false;
    // A reload starts at zero before its saved seek lands. Confirming then
    // would cancel that seek and replay the beginning instead of resuming.
    if (positionSec < this.failure.positionSec - 1) return false;
    this.cancel();
    return true;
  }
}
