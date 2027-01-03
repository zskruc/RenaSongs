import type { LyricLine } from '@/api/subsonic';

export const LYRIC_DEFAULTS = {
  colorMode: 'default' as 'default' | 'artwork' | 'custom' | 'gradient',
  color: '#0A84FF', gradientStart: '#FF375F', gradientEnd: '#AF52DE',
  translationScale: 0, // Zero ties the companion line to the original font slider.
  glow: true, wave: false, waveFeel: 'normal' as 'slow' | 'normal' | 'fast',
  motion: 'standard' as 'standard' | 'cascade' | 'pulse',
  tapToSeek: true, timeline: false, simulate: true, sourceBadge: true,
  readingOnly: false, interlude: true, alwaysInterlude: false, spokenWords: true,
};
export type LyricAppearance = typeof LYRIC_DEFAULTS;

export function normalizeLyricAppearance(raw: unknown): LyricAppearance {
  const out = { ...LYRIC_DEFAULTS };
  if (!raw || typeof raw !== 'object') return out;
  const input = raw as Record<string, unknown>;
  for (const key of ['readingOnly', 'tapToSeek', 'timeline', 'simulate', 'sourceBadge', 'interlude', 'alwaysInterlude', 'spokenWords', 'glow', 'wave'] as const) {
    const value = input[key];
    if (typeof value === 'boolean') out[key] = value;
  }
  for (const key of ['color', 'gradientStart', 'gradientEnd'] as const) {
    const value = input[key];
    if (typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value)) out[key] = value.toUpperCase();
  }
  const { colorMode, waveFeel, motion, translationScale } = input;
  if (colorMode === 'artwork' || colorMode === 'custom' || colorMode === 'gradient') out.colorMode = colorMode;
  if (waveFeel === 'slow' || waveFeel === 'fast') out.waveFeel = waveFeel;
  if (motion === 'cascade' || motion === 'pulse') out.motion = motion;
  if (typeof translationScale === 'number' && Number.isFinite(translationScale) && translationScale > 0) {
    out.translationScale = Math.min(180, Math.max(70, Math.round(translationScale / 5) * 5));
  }
  return out;
}

export function companionFontSize(base: number, originalSize: number, percent: number): number {
  return Math.max(11, Math.round(base * 0.57 * (percent ? (28 / originalSize) * percent / 100 : 1)));
}

/** Find the line intersecting the browse guide, including its leading/trailing padding. */
export function browseLine(triples: readonly number[], y: number): number {
  'worklet';
  if (!triples.length) return -1;
  let lo = 0, hi = Math.floor(triples.length / 3) - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (triples[mid * 3 + 2] <= y) lo = mid + 1;
    else hi = mid;
  }
  return triples[lo * 3] ?? -1;
}

export type LyricGap = { from: number; to: number };
/** An instrumental cue is not a lyric. Never insert synthetic rows into a
 * selectable document, or change its sharing, timing or seek indices. */
export function lyricGap(lines: readonly LyricLine[], current: number, always: boolean): LyricGap | null {
  const to = lines[current + 1]?.start;
  if (to === undefined || !Number.isFinite(to)) return null;
  const row = lines[current];
  let from = 0;
  if (row) {
    const start = row.start ?? 0;
    const ends = row.words?.reduce((max, word) => Math.max(max, word.end ?? word.start + 450), 0);
    from = !row.value.trim() ? start : ends || start + 3800;
  }
  return to - from >= (always ? 1500 : 5000) ? { from, to } : null;
}

export function lineAccent(prefs: LyricAppearance, artwork: string | undefined, fallback: string) {
  switch (prefs.colorMode) {
    case 'artwork': return artwork || fallback;
    case 'custom': return prefs.color;
    case 'gradient': return prefs.gradientStart;
    default: return fallback;
  }
}

export function companionMode(translation: boolean, reading: boolean) {
  if (translation) return reading ? 'both' : 'translation';
  return reading ? 'romanization' : 'original';
}

/** Primuse LyricsPlaybackCheckPolicy. A long outro is valid, but four or more
 * timed lines with lyrics well past the end suggest a different recording. */
export function lyricOverrunsTrack(lines: readonly LyricLine[], durationSec: number): boolean {
  if (!Number.isFinite(durationSec) || durationSec < 30) return false;
  let count = 0, end = 0;
  for (const {start} of lines) {
    if (start === undefined || !Number.isFinite(start) || start < 0) continue;
    count++;
    end = Math.max(end, start);
  }
  return count >= 4 && end > (durationSec + 15) * 1000;
}
