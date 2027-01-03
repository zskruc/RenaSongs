export const MAX_PITCH_SEMITONES = 12;

export interface TrackTuning {
  songId: string;
  scope: string;
  rate: number;
  semitones: number;
}

export function trackTuningFor(
  tuning: TrackTuning | null,
  songId: string | undefined,
  scope: string,
): TrackTuning | null {
  return tuning?.songId === songId && tuning?.scope === scope ? tuning : null;
}

export function pitchRatio(semitones: number): number {
  return 2 ** (semitones / 12);
}
