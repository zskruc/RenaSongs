import { pinyin } from 'pinyin-pro';
import type { LyricLine } from '@/api/subsonic';

type Companion = 'translation' | 'romanization';

const HAN = /\p{Script=Han}/u;
const VOICE_MARKER = /^(?:\[(?:v\d+|lead|bg|duet|male|female)\]|(?:v\d+|male|female|男|女|合)\s*[:：])/iu;
const scripts = {
  japanese: /^[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ー]+$/u,
  korean: /^[\p{Script=Hangul}\p{Script=Han}]+$/u,
  han: /^\p{Script=Han}+$/u,
  latin: /^\p{Script=Latin}+$/u,
  cyrillic: /^\p{Script=Cyrillic}+$/u,
  greek: /^\p{Script=Greek}+$/u,
  arabic: /^\p{Script=Arabic}+$/u,
  hebrew: /^\p{Script=Hebrew}+$/u,
  thai: /^\p{Script=Thai}+$/u,
};

const letters = (value: string) => value.normalize('NFKC').replace(/[^\p{L}]/gu, '');
const latinKey = (value: string) => value.normalize('NFKD').replace(/[^\p{L}]/gu, '').toLowerCase();
const script = (text: string) => {
  if (scripts.han.test(text)) return 'han';
  return Object.entries(scripts).find(([, pattern]) => pattern.test(text))?.[0];
};

function kanaReading(original: string, reading: string): boolean {
  if (!HAN.test(original) || HAN.test(reading)) return false;
  const hiragana = (value: string) => value.replace(/[\u30A1-\u30F6]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 96));
  const anchors = hiragana(original).match(/[\p{Script=Hiragana}ー]+/gu) ?? [];
  const first = anchors[0], last = anchors.at(-1);
  const target = hiragana(reading);
  const anchoredLength = anchors.join('').length;
  if (!first || !last || anchoredLength < 2 || anchoredLength >= target.length) return false;
  let from = 0;
  for (const anchor of anchors) {
    const at = target.indexOf(anchor, from);
    if (at < 0) return false;
    from = at + anchor.length;
  }
  return (/^\p{Script=Han}/u.test(original) || target.startsWith(first))
    && (/\p{Script=Han}$/u.test(original) || target.endsWith(last));
}

function companionKind(original: string, source: string, other: string, target: string): Companion | undefined {
  if (source === 'han' && target === 'latin' && latinKey(pinyin(original)) === latinKey(other)) return 'romanization';
  if (source === 'japanese' && target === 'japanese' && kanaReading(original, other)) return 'romanization';
  return source !== target ? 'translation' : undefined;
}

interface Candidate {
  original: LyricLine;
  companion: LyricLine;
  kind: Companion;
  pattern: string;
  text: string;
}

/** Normalize imported single-track lyrics with repeated shared line clocks. */
export function pairBilingualLyrics(lines: LyricLine[]): LyricLine[] {
  if (lines.some((line) => line.translation || line.romanization || VOICE_MARKER.test(line.value.trimStart()))) return lines;
  const byStart = new Map<number, LyricLine[]>();
  for (const line of lines) {
    if (line.start === undefined || !Number.isFinite(line.start) || !line.value.trim()) continue;
    const rows = byStart.get(line.start);
    if (rows) rows.push(line);
    else byStart.set(line.start, [line]);
  }

  const evidence = new Map<string, Candidate[]>();
  for (const rows of byStart.values()) {
    if (rows.length < 2) continue;
    const vocalRows = rows.filter((line) => line.value.trim() !== '//' || line.words?.length);
    if (vocalRows.length < 2 || vocalRows.length > 3) continue;
    const wordTimed = vocalRows.filter((line) => line.words?.length);
    // Two independently timed rows can be different voices. Keep both.
    if (wordTimed.length > 1) continue;
    const original = wordTimed[0] ?? vocalRows[0];
    const originalText = letters(original.value);
    const source = script(originalText);
    if (!source) continue;

    const candidates: Candidate[] = [];
    for (const row of vocalRows) {
      if (row === original) continue;
      const text = letters(row.value);
      const target = script(text);
      const kind = target && companionKind(originalText, source, text, target);
      if (!kind || candidates.some((candidate) => candidate.kind === kind)) break;
      candidates.push({ original, companion: row, kind, pattern: `${kind}/${source}/${target}`, text });
    }
    if (candidates.length !== vocalRows.length - 1) continue;
    for (const candidate of candidates) {
      const matches = evidence.get(candidate.pattern);
      if (matches) matches.push(candidate);
      else evidence.set(candidate.pattern, [candidate]);
    }
  }

  const paired = new Map<LyricLine, LyricLine>();
  const attached = new Set<LyricLine>();
  const pairedStarts = new Set<number>();
  for (const matches of evidence.values()) {
    // A majority of the song must share the same structure. Repeated backing
    // phrases are weak evidence, so require distinct companion text as well.
    const wordTimed = matches.every(({ original }) => (original.words?.length ?? 0) >= 2);
    const minimum = wordTimed ? 2 : 3;
    if (matches.length < minimum || matches.length * 2 <= byStart.size
      || new Set(matches.map(({ original }) => original.value.trim().toLowerCase())).size < 2
      || new Set(matches.map(({ text }) => text.toLowerCase())).size < 2) continue;
    for (const { original, companion, kind } of matches) {
      paired.set(original, { ...(paired.get(original) ?? original), [kind]: companion.value.trim() });
      attached.add(companion);
      pairedStarts.add(original.start!);
    }
  }
  if (attached.size === 0) return lines;
  return lines.filter((line) => !attached.has(line)
    && !(line.start !== undefined && pairedStarts.has(line.start) && !line.words?.length && line.value.trim() === '//'))
    .map((line) => paired.get(line) ?? line);
}
