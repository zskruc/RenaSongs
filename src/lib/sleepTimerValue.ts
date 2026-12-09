export const SLEEP_TIMER_RANGES = {
  minutes: { min: 1, max: 600 },
  songs: { min: 2, max: 100 },
} as const;

export type SleepTimerUnit = keyof typeof SLEEP_TIMER_RANGES;

export function parseSleepTimerValue(input: string, unit: SleepTimerUnit): number | null {
  const raw = input.trim();
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  const { min, max } = SLEEP_TIMER_RANGES[unit];
  return value >= min && value <= max ? value : null;
}
