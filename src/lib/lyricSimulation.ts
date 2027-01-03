/**
 * Display-only, text-based timing adapted from Primuse's WordTimingUnitSplitter,
 * ProsodySweepAligner and SimulatedWordLyricsPolicy (MIT, © 2026 Welape).
 * These timestamps are estimates, never a replacement for the source document.
 */
import type { LyricLine, LyricWord } from '@/api/subsonic';

// Each unit can become a native text mask on the active and upcoming rows.
const MAX_ROW_UNITS = 48;
const MAX_DOCUMENT_UNITS = 8192;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const OPEN = /[([{（【「『《〈“‘«¡¿]/u;

/** Keep exact source slices, including spaces, marks, emoji and punctuation. */
function boundaries(text: string): number[] {
  const starts: number[] = [];
  let index = 0, prefix = -1, inWord = false;
  for (const char of text) {
    const at = index;
    index += char.length;
    if (/[\p{M}ー]/u.test(char) || (inWord && /['’-]/u.test(char))) continue;
    if (!/[\p{L}\p{N}]/u.test(char)) {
      if (prefix < 0 && OPEN.test(char)) prefix = at;
      inWord = false;
      continue;
    }
    const cjk = CJK.test(char);
    if (cjk || !inWord) {
      if (starts.length >= MAX_ROW_UNITS) return [];
      starts.push(starts.length === 0 ? 0 : prefix < 0 ? at : prefix);
    }
    prefix = -1;
    inWord = !cjk;
  }
  return starts;
}

function syllables(text: string, cjk: boolean): number {
  if (cjk) return 1 + (text.match(/ー/g)?.length ?? 0) * 0.65;
  const core = text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  if (/[^\u0000-\u024f]/.test(core)) return Math.max(1, Math.min(6, core.length / 2.4));
  if (core.length <= 3) return 1;
  const vowels = core.normalize('NFD').replace(/\p{M}/gu, '').match(/[aeiouy]+/g)?.length ?? 0;
  const silentE = /[^le]e$/.test(core);
  return 1 + 0.85 * (Math.min(6, Math.max(1, vowels - Number(silentE))) - 1);
}

function timedWords(text: string, start: number, remaining: number): LyricWord[] | undefined {
  if (text.length > 1024 || remaining < 30) return;
  const starts = boundaries(text);
  if (!starts.length) return;
  let total = 0;
  const units = starts.map((at, i) => {
    const value = text.slice(at, starts[i + 1]);
    const cjk = CJK.test(value);
    const pause = i === starts.length - 1 ? 0 : /[.。!！?？…]/u.test(value) ? 0.7
      : /[,，、;；:：—–]/u.test(value) ? 0.48 : cjk && /\s$/u.test(value) ? 0.25 : 0;
    const weight = syllables(value, cjk);
    total += weight + pause;
    return { value, weight, pause };
  });
  // Leave a breath before the next line. Don't stretch a few syllables across
  // an instrumental break, and never run past the recording's actual end.
  const cap = Math.max(1150, total * 440 + 320);
  const span = Math.min(remaining, Math.max(200, Math.min(remaining, 8000) * 0.92), cap);
  if (units.length > 1) {
    const last = units[units.length - 1];
    total += last.weight * 0.18;
    last.weight *= 1.18;
  }
  const ms = span / total;
  if (ms < 30) return;
  let cursor = 0;
  return units.map(({ value, weight, pause }) => {
    const from = start + Math.round(cursor * ms);
    cursor += weight;
    const end = start + Math.min(remaining, Math.round(cursor * ms));
    cursor += pause;
    return { value, start: from, end };
  });
}

// Some providers keep backing parts nested, others supply separate timed rows.
function hasTiming(line: LyricLine & { background?: readonly LyricLine[] }): boolean {
  return !!(line.words?.length || line.romanizationWords?.length ||
    (Array.isArray(line.background) && line.background.some(voice => voice?.words?.length || voice?.romanizationWords?.length)));
}

/** Call once per synced song, after sorting lines. Native timing wins for the entire document. */
export function simulateLyricWords(lines: LyricLine[], durationSec: number): LyricLine[] {
  if (!lines.length || lines.length > 5000 || lines.some(hasTiming)) return lines;
  const duration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec * 1000 : Infinity;
  let group = Infinity, boundary = duration, count = 0;
  let display: LyricLine[] | undefined;
  // Walk backwards so simultaneous voice rows use the same next distinct cue.
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i], start = line.start;
    if (start === undefined || !Number.isFinite(start) || start < 0 || start >= duration) continue;
    if (start > group + 2) return lines;
    if (start < group - 2) { boundary = Math.min(group, duration); group = start; }
    const words = timedWords(line.value, start, boundary - start);
    if (!words) continue;
    count += words.length;
    if (count > MAX_DOCUMENT_UNITS) return lines;
    display ??= lines.slice();
    display[i] = { ...line, words };
  }
  return display ?? lines;
}
