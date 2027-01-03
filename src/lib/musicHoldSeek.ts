/** Project the playback cursor from one monotonic clock. Only release seeks the decoder. */
export interface MusicHoldSeek {
  start: number;
  lower: number;
  upper: number;
  direction: 'next' | 'previous';
  mode: 'smooth' | 'accelerate';
  startedAt: number;
}

export function musicHoldPosition(hold: MusicHoldSeek, now: number): number {
  const seconds = Math.max(0, now - hold.startedAt) / 1000;
  const length = hold.upper - hold.lower;
  const base = Math.min(3, Math.max(1.5, length / 20));
  const peak = Math.max(base, Math.min(30, length / 15));
  // Integrate the speed ramp for four seconds, then coast at peak speed.
  const ramp = Math.min(4, seconds);
  const extra = hold.mode === 'accelerate' ? (peak - base) * (ramp ** 2 / 8 + (seconds - ramp)) : 0;
  const distance = base * seconds + extra;
  if (hold.direction === 'previous') return Math.max(hold.lower, hold.start - distance);
  // Keep the seek inside this track or A–B range, including very short clips.
  const limit = hold.upper - Math.min(1, length / 20);
  return Math.min(Math.max(limit, hold.start), hold.start + distance);
}
