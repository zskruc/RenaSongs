import { useCallback } from 'react';
import { Platform, StyleSheet, Text, View, type TextStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, interpolateColor, useAnimatedStyle, useReducedMotion, useSharedValue,
  withTiming, type SharedValue } from 'react-native-reanimated';
import { LyricFontText } from '@/components/LyricsTypography';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { useLyricDisplayMode } from '@/hooks/useLyricDisplay';
import { companionFontSize, lineAccent, type LyricAppearance } from '@/lib/lyricAppearance';
import { lyricBlurRadius, WORD_BOUNCE_SCALE, GENTLE_WORD_BOUNCE_SCALE } from '@/lib/lyricMotion';
import { useSettings } from '@/store/settings';

// Original sample with both companions. No real lyric lookup, translation request or playback clock.
const LINES = ['晚风慢慢吹', '星光落在海面', '浪花追着月亮'];
const READING = 'Xīng guāng luò zài hǎi miàn';
const TRANSLATION = 'Starlight on the sea';

function Syllable({ token, index, position, style, color, bounce, wave, glow }: {
  token: string; index: number; position: SharedValue<number>; style: TextStyle; color: string;
  bounce: number; wave?: LyricAppearance['waveFeel']; glow: boolean;
}) {
  const animation = useAnimatedStyle(() => {
    const amount = position.get() - index;
    const sung = Math.max(0, Math.min(1, amount));
    const crest = Math.sin(Math.PI * sung);
    const lift = wave ? Math.sin(Math.PI * Math.max(0, Math.min(1,
      amount / (wave === 'slow' ? 2.7 : wave === 'fast' ? 1.4 : 2)))) * 2 : 0;
    return { opacity: .42 + .58 * sung, transform: [{ translateY: -lift }, { scale: 1 + crest * bounce }] };
  });
  return <Animated.Text maxFontSizeMultiplier={1.15}
    style={[style, { color }, glow && { textShadowRadius: 4, textShadowColor: color, textShadowOffset: { width: 0, height: 0 } }, animation]}>
    <LyricFontText text={token} />
  </Animated.Text>;
}

export function LyricPreviewLines({ ink, artworkTint, amll = false, card = false }: {
  ink: string; artworkTint?: string; amll?: boolean; card?: boolean;
}) {
  const size = useSettings(s => s.lyricsSize);
  const weight = useSettings(s => s.lyricsWeight);
  const align = useSettings(s => s.lyricsAlign);
  const spacing = useSettings(s => s.lyricsSpacing);
  const blur = useSettings(s => s.blurInactiveLyrics);
  const motion = useSettings(s => s.lyricsWordMotion);
  const prefs = useSettings(s => s.lyricAppearance);
  const mode = useLyricDisplayMode();
  const reading = mode === 'both' || mode === 'romanization';
  const replace = reading && prefs.readingOnly;
  const translated = mode === 'both' || mode === 'translation';
  const primary = replace ? READING.split(' ').map((part, i) => (i ? ' ' : '') + part) : Array.from(LINES[1]);
  const accent = lineAccent(prefs, artworkTint, ink);
  const fontSize = Math.round(size * (card ? .76 : amll ? .54 : .46));
  const line: TextStyle = { fontWeight: amll && weight === '500' ? '600' : weight,
    fontSize, color: ink, textAlign: align, lineHeight: Math.round(fontSize * 1.38) };
  const secondary = companionFontSize(fontSize * 2, size, prefs.translationScale) / 2;
  const reduced = useReducedMotion();
  const position = useSharedValue(9);
  const { wave, waveFeel, glow, simulate, motion: transition } = prefs;
  const bounce = motion === 'off' ? 0 : motion === 'gentle' ? GENTLE_WORD_BOUNCE_SCALE : WORD_BOUNCE_SCALE;
  // One pass per edit. No repeating timer or JS updates when hidden behind another route.
  useForegroundEffect(useCallback(() => {
    if (reduced || card) { position.set(9); return; }
    position.set(0);
    position.set(withTiming(9, { duration: wave && waveFeel === 'slow' ? 3100 : wave && waveFeel === 'fast' ? 1750 : 2350,
      easing: Easing.linear }));
    return () => cancelAnimation(position);
    // Replay the sample when a visual change would otherwise leave it at rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position, reduced, card, wave, waveFeel, glow, simulate, transition, bounce, mode, replace]));
  const entrance = useAnimatedStyle(() => {
    const p = Math.min(1, position.get() / 1.5);
    return { transform: [{ translateY: (1 - p) * (transition === 'cascade' ? 15 : 5) },
      { scale: transition === 'pulse' ? 1 + .08 * Math.sin(p * Math.PI) : 1 }] };
  });
  const neighbor = (index: number) => <Text numberOfLines={1} maxFontSizeMultiplier={1.15}
    style={[line, styles.neighbor, Platform.OS === 'android' && blur && { filter: [{ blur: lyricBlurRadius(index, 1, true) }] }]}>
    <LyricFontText text={LINES[index]} />
  </Text>;
  return <View style={[styles.lines, card && styles.card, { gap: Math.max(1, 5 + spacing * .65) }]}>
    {!card && prefs.sourceBadge && <Text style={[styles.source, { color: ink }]}>LRC</Text>}
    {!card && prefs.interlude && prefs.alwaysInterlude && <Text style={{ textAlign: align, color: ink, opacity: .65, fontSize: 9 }}>• • •</Text>}
    {neighbor(0)}
    <Animated.View style={entrance}>
      <View style={[styles.words, { justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center' }]}>
        {primary.map((token, i) => <Syllable key={i} index={simulate ? i : 0} token={token} style={line} position={position}
          bounce={bounce} wave={wave ? waveFeel : undefined} glow={glow}
          color={prefs.colorMode === 'gradient' ? interpolateColor(i, [0, primary.length - 1],
            [prefs.gradientStart, prefs.gradientEnd]) : accent} />)}
      </View>
      {[reading && !replace && READING, translated && TRANSLATION].map((text, i) => text &&
        <Text key={i} maxFontSizeMultiplier={1.15} numberOfLines={1}
          style={{ textAlign: align, color: ink, opacity: .78, fontSize: secondary }}>
          <LyricFontText text={text} />
        </Text>)}
    </Animated.View>
    {!card && prefs.timeline && <View style={styles.timeline}>
      <Text style={{ color: ink, fontSize: 8 }}>1:15</Text><View style={{ flex: 1, height: 1, backgroundColor: ink }} />
      {prefs.tapToSeek && <Text style={{ color: ink, fontSize: 8 }}>▶</Text>}
    </View>}
    {!card && prefs.interlude && <Text style={{ textAlign: align, color: ink, opacity: .65, fontSize: 9 }}>• • •</Text>}
    {neighbor(2)}
  </View>;
}

const styles = StyleSheet.create({
  lines: { flex: 1, overflow: 'hidden', justifyContent: 'center' },
  card: { flex: 0, paddingHorizontal: 6 },
  source: { fontSize: 7, fontWeight: '700', letterSpacing: .8, opacity: .65, alignSelf: 'flex-end' },
  neighbor: { opacity: .46 },
  words: { flexDirection: 'row', flexWrap: 'wrap' },
  timeline: { flexDirection: 'row', alignItems: 'center', gap: 6, opacity: .64 },
});
