import { useMemo } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import type { LyricLine, SongLyrics } from '@/api/subsonic';
import { useLyricDisplayMode } from '@/hooks/useLyricDisplay';
import { useLyricTranslations } from '@/hooks/useLyricTranslations';
import { companionFontSize } from '@/lib/lyricAppearance';
import { lyricCompanions, type LyricDisplayMode } from '@/lib/lyricDocuments';
import { LYRICS_SIZE_DEFAULT, useSettings } from '@/store/settings';
import { LyricFontText } from './LyricsTypography';
import { TranslationAttribution } from './TranslationAttribution';

/** Adjacent primary lines share a run. Plain text without companions stays one selectable document. */
function plainRuns(lines: readonly LyricLine[], mode: LyricDisplayMode, readingOnly: boolean) {
  const showReading = readingOnly && (mode === 'both' || mode === 'romanization');
  const runs: { text: string; secondary: boolean }[] = [];
  const primary: string[] = [];
  const flush = () => {
    if (!primary.length) return;
    runs.push({ text: (runs.length ? '\n' : '') + primary.join('\n'), secondary: false });
    primary.length = 0;
  };
  for (const line of lines) {
    const reading = showReading ? line.romanization?.trim() : undefined;
    primary.push(reading || line.value);
    if (mode === 'original' || (!line.romanization && !line.translation)) continue;
    const secondary = lyricCompanions(reading ? { value: reading, translation: line.translation } : line, mode);
    if (!secondary.length) continue;
    flush();
    runs.push({ text: '\n' + secondary.join('\n'), secondary: true });
  }
  flush();
  return runs;
}

export function PlainLyrics({ lyrics, style, selectable = false, active = true, amll = false }: {
  lyrics: SongLyrics; style?: StyleProp<TextStyle>; selectable?: boolean; active?: boolean; amll?: boolean;
}) {
  const mode = useLyricDisplayMode();
  const lines = useLyricTranslations(lyrics.lines, active);
  const provider = lines !== lyrics.lines ? 'google-mlkit' : lyrics.translationProvider;
  const align = useSettings((s) => s.lyricsAlign);
  const size = useSettings((s) => s.lyricsSize);
  const weight = useSettings((s) => s.lyricsWeight);
  const spacing = useSettings((s) => s.lyricsSpacing);
  const scale = useSettings((s) => s.lyricAppearance.translationScale);
  const readingOnly = useSettings((s) => s.lyricAppearance.readingOnly);
  const runs = useMemo(() => plainRuns(lines, mode, readingOnly), [lines, mode, readingOnly]);

  // Compact cards and full screen supply their own scaling. AMLL uses the same baseline as timed lines.
  const parent = StyleSheet.flatten(style);
  const fontSize = amll ? Math.round(size * 34 / LYRICS_SIZE_DEFAULT) : parent?.fontSize ?? size;
  const lineHeight = amll ? Math.round(fontSize * 1.25) + spacing : parent?.lineHeight ?? Math.round(fontSize * 10 / 7) + spacing;
  const companion = companionFontSize(fontSize, size, scale);
  const companionStyle: TextStyle = { fontSize: companion, lineHeight: Math.round(companion * 1.45), fontWeight: '400' };
  const content = <Text selectable={selectable} style={[style, {
    textAlign: align, fontSize, lineHeight, fontWeight: amll && weight === '500' ? '600' : weight,
  }]}>
    {runs.map(({ text, secondary }, index) => secondary
      ? <Text key={index} style={companionStyle}><LyricFontText text={text} /></Text>
      : <LyricFontText key={index} text={text} />)}
  </Text>;
  return provider ? <View><TranslationAttribution provider={provider} />{content}</View> : content;
}
