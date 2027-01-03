/**
 * LRC format (lyrics with `[mm:ss.xx]` timestamps). Used for `.lrc` files
 * next to local music, embedded USLT lyrics (which often contain timestamps),
 * and for caching server or LRCLIB lyrics to disk.
 * Text without timestamps also works: returned as unsynced lyrics.
 *
 * Enhanced LRC as well, which times each word with a `<mm:ss.xx>` in front of
 * it (#165). It is also what a download writes when the server sent words, so
 * the karaoke is still there offline.
 */
import type { LyricLine, LyricWord, SongLyrics } from '@/api/subsonic';
import { pairBilingualLyrics } from './lyricPairing';
import { matchesReading, trimmedWords, type WordMark } from './lyricWords';

/** LRC metadata tags that are ignored (except `offset`, which is applied). */
const META_RE = /^\[(ar|ti|al|au|by|la|re|ve|tool|length|id|#):[^\]]*\]$/i;
const STAMP_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/y;
const WORD_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

function stampMs(min: string, sec: string, frac = ''): number {
  // 1 digit = tenths, 2 = hundredths, 3 = milliseconds.
  const ms = frac ? parseInt(frac, 10) * [100, 10, 1][frac.length - 1] : 0;
  return (parseInt(min, 10) * 60 + parseInt(sec, 10)) * 1000 + ms;
}

/** A line's text with its word timestamps taken out, and the words they mark. */
function wordStamps(raw: string): { value: string; words?: LyricWord[] } {
  const marks: WordMark[] = [];
  let text = '';
  let last = 0;
  for (const m of raw.matchAll(WORD_RE)) {
    text += raw.slice(last, m.index);
    marks.push({ at: text.length, start: stampMs(m[1], m[2], m[3]) });
    last = (m.index ?? 0) + m[0].length;
  }
  if (marks.length === 0) return { value: raw.trim() };
  return trimmedWords(text + raw.slice(last), marks);
}

function shift(line: LyricLine, offset: number): LyricLine {
  const at = (ms: number) => Math.max(0, ms - offset);
  const move = (w: LyricWord) => ({ ...w, start: at(w.start), ...(w.end !== undefined ? { end: at(w.end) } : {}) });
  return {
    ...line,
    start: at(line.start!),
    ...(line.words ? { words: line.words.map(move) } : {}),
    ...(line.romanizationWords ? { romanizationWords: line.romanizationWords.map(move) } : {}),
  };
}

export function parseLrc(text: string): SongLyrics | null {
  const timed: LyricLine[] = [];
  const plain: LyricLine[] = [];
  let offset = 0;
  let companions: Partial<LyricLine>[] | undefined;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    // Lossless companion metadata on our offline sidecars. Unknown metadata
    // tags are ignored by ordinary LRC readers; original/word times stay LRC.
    const extra = line.match(/^\[resonus-companions:(.*)\]$/);
    if (extra) {
      try { const value: unknown = JSON.parse(extra[1]); if (Array.isArray(value)) companions = value; } catch { /* Original lyrics still work. */ }
      continue;
    }
    if (META_RE.test(line)) continue;
    const off = line.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
    if (off) {
      offset = parseInt(off[1], 10) || 0;
      continue;
    }
    // Timestamps at the start (a line can have several: choruses).
    const starts: number[] = [];
    let pos = 0;
    for (;;) {
      STAMP_RE.lastIndex = pos;
      const m = STAMP_RE.exec(line);
      if (!m) break;
      starts.push(stampMs(m[1], m[2], m[3]));
      pos = STAMP_RE.lastIndex;
    }
    if (starts.length === 0) {
      plain.push({ value: line });
      continue;
    }
    // A line stamped more than once (a chorus) keeps its text but not its
    // words: those only have the one time.
    const { value, words } = wordStamps(line.slice(pos));
    for (const start of starts) {
      timed.push({ start, value, ...(words && starts.length === 1 ? { words } : {}) });
    }
  }

  if (timed.length > 0) {
    // Positive `offset` = lyrics should appear earlier (same convention as
    // OpenSubsonic offset).
    timed.sort((a, b) => a.start! - b.start!);
    const lines = companions ? attachCompanions(timed, companions) : pairBilingualLyrics(timed);
    return { synced: true, lines: lines.map((line) => shift(line, offset)) };
  }
  if (plain.length > 0) return { synced: false, lines: companions ? attachCompanions(plain, companions) : plain };
  return null;
}

function attachCompanions(lines: LyricLine[], companions: Partial<LyricLine>[]): LyricLine[] {
  // Match the real text/time rather than array positions: LRC drops blank
  // untimed stanza separators and sorts timed verses into playback order.
  const key = (line: Partial<LyricLine>) => JSON.stringify([line.start ?? null, line.value?.trim()]);
  const byLine = new Map<string, Partial<LyricLine>[]>();
  for (const entry of companions) {
    if (!entry || typeof entry !== 'object' || typeof entry.value !== 'string') continue;
    const id = key(entry), values = byLine.get(id) ?? []; values.push(entry); byLine.set(id, values);
  }
  return lines.map((line) => withCompanions(line, byLine.get(key(line))?.shift()));
}

function withCompanions(line: LyricLine, companion: unknown): LyricLine {
  if (!companion || typeof companion !== 'object') return line;
  const value = companion as Partial<LyricLine>;
  const words = value.words;
  const exactWords = Array.isArray(words) && words.length > 0 && words.length <= 2000
    && words.every((word) => word && typeof word === 'object' && typeof word.value === 'string' && word.value.length <= 16000
      && typeof word.start === 'number' && Number.isFinite(word.start) && word.start >= 0
      && (word.end === undefined || typeof word.end === 'number' && Number.isFinite(word.end) && word.end >= word.start))
    && words.map((word) => word.value).join('').trim() === line.value.trim() ? words : undefined;
  return { ...line,
    ...(typeof value.translation === 'string' && value.translation.trim() ? { translation: value.translation } : {}),
    ...(typeof value.romanization === 'string' && value.romanization.trim() ? { romanization: value.romanization } : {}),
    ...(matchesReading(value.romanization, value.romanizationWords)
      ? { romanizationWords: value.romanizationWords.map(copyWord) } : {}),
    ...(exactWords ? { words: exactWords.map(copyWord) } : {}) };
}

function copyWord(word: LyricWord): LyricWord {
  return { value: word.value, start: word.start, ...(word.end === undefined ? {} : { end: word.end }) };
}

/**
 * Serializes to LRC text (or plain text if lyrics are unsynced), enhanced LRC
 * for the lines that have words.
 */
export function serializeLrc(lyrics: SongLyrics): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = (at: number) => {
    const ms = Math.max(0, Math.round(at));
    const min = Math.floor(ms / 60000);
    const sec = Math.floor((ms % 60000) / 1000);
    const fraction = String(ms % 1000).padStart(3, '0');
    return `${pad(min)}:${pad(sec)}.${ms % 10 === 0 ? fraction.slice(0, 2) : fraction}`;
  };
  const body = lyrics.lines
    .map((l) => {
      if (!lyrics.synced || l.start === undefined) return l.value;
      if (!l.words?.length) return `[${stamp(l.start)}]${l.value}`;
      const words = l.words.map((w) => `<${stamp(w.start)}>${w.value}`).join('');
      const end = l.words[l.words.length - 1].end;
      return `[${stamp(l.start)}]${words}${end !== undefined ? `<${stamp(end)}>` : ''}`;
    })
    .join('\n');
  const companions = lyrics.lines.map((line) => ({
    value: line.value.trim(),
    ...(line.start !== undefined && lyrics.synced ? { start: Math.max(0, Math.round(line.start)) } : {}),
    ...(line.translation ? { translation: line.translation } : {}),
    ...(line.romanization ? { romanization: line.romanization } : {}),
    ...(line.romanizationWords ? { romanizationWords: line.romanizationWords } : {}),
    // ELRC has one marker between words, so preserve separately supplied ends in metadata.
    ...(line.words?.some((word, index, words) => index < words.length - 1 && word.end !== undefined)
      ? { words: line.words } : {}),
  }));
  return withLrcCompanionMetadata(body, companions);
}

/** Tag authored rows when they carry companions or have shared clocks. */
export function withLrcCompanionMetadata(body: string, companions: LyricLine[]): string {
  if (companions.some((line) => line.translation || line.romanization || line.words)) {
    return `${body}\n[resonus-companions:${JSON.stringify(companions)}]`;
  }
  const timed = companions.filter((line) => line.start !== undefined);
  // This marker also preserves deliberately separate rows through an LRC round trip.
  return new Set(timed.map((line) => line.start)).size < timed.length ? `${body}\n[resonus-companions:[]]` : body;
}
