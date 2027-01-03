/**
 * Primuse-style word lyrics for React Native.
 *
 * The motion design is adapted from Primuse's MIT-licensed KaraokeLineView
 * (Copyright (c) 2026 Welape): a soft word-internal sweep, a small bottom-
 * anchored bounce, and layout-stable word wrapping. See THIRD_PARTY_NOTICES.md.
 */
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import type { LyricWord } from '@/api/subsonic';
import { lyricClockPlan } from '@/lib/lyricLifecycle';
import { wordGroups } from '@/lib/lyricWords';
import { LyricFontText } from '@/components/LyricsTypography';
import {
  GENTLE_WORD_BOUNCE_SCALE,
  lyricSweepEndMs,
  lyricWordDurationMs,
  MIN_WORD_TRANSITION_MS,
  WORD_BOUNCE_SCALE,
  WORD_SWEEP_EDGE_FRACTION,
  WORD_SWEEP_LEAD_MS,
} from '@/lib/lyricMotion';
import { currentPlaybackRate, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { motion } from '@/theme/motion';

interface KaraokeWordsProps {
  words: LyricWord[];
  /** The current lyric line; independent of whether this retained view is visible. */
  highlighted: boolean;
  /** Prepare only the next row after the current line's motion has settled. */
  warm?: boolean;
  /** Freeze the rendered words in place while the page exits or is hidden. */
  active?: boolean;
  centered: boolean;
  right?: boolean;
  textStyle: StyleProp<TextStyle>;
  activeColor: string;
  gradientEnd?: string;
  inactiveColor: string;
  paddingVertical: number;
}

/**
 * Uses the same word-flow layout in active and inactive rows. Switching the
 * active line therefore never changes wrapping or measured row height.
 */
export const KaraokeWords = memo(function KaraokeWords({
  words,
  highlighted,
  warm = false,
  active = true,
  centered,
  right = false,
  textStyle,
  activeColor,
  gradientEnd,
  inactiveColor,
  paddingVertical,
}: KaraokeWordsProps) {
  const preparation = useMemo(() => ({ words, warm }), [words, warm]);
  const currentPreparation = useRef<object | null>(preparation);
  const [prepared, setPrepared] = useState<object | null>(null);
  useLayoutEffect(() => {
    currentPreparation.current = preparation;
    return () => { currentPreparation.current = null; };
  }, [preparation]);
  useEffect(() => {
    if (!active || !warm || highlighted) return;
    // Native MaskedView allocates its text bitmap at first attachment. Move
    // the next row's allocation away from takeover/scroll/blur, with only one
    // future row retained. A short line safely keeps the existing cold path.
    const timer = setTimeout(() => {
      if (currentPreparation.current === preparation) setPrepared(preparation);
    }, motion.duration.depth);
    return () => clearTimeout(timer);
  }, [active, warm, highlighted, preparation]);
  const label = words.map((word) => word.value).join('');
  const groups = useMemo(() => wordGroups(words), [words]);
  const content = highlighted || (warm && prepared === preparation) ? (
    <ActiveWordFlow
      words={words}
      groups={groups}
      active={active}
      highlighted={highlighted}
      textStyle={textStyle}
      activeColor={activeColor}
      gradientEnd={highlighted ? gradientEnd : undefined}
      inactiveColor={inactiveColor}
    />
  ) : (
    inGroups(groups, (index) => (
      <Text key={index} accessible={false} style={[textStyle, { color: activeColor }]}>
        <LyricFontText text={words[index].value} context={label} />
      </Text>
    ))
  );

  return (
    <View
      accessible
      accessibilityLabel={label}
      style={[
        styles.flow,
        right ? styles.flowRight : centered && styles.flowCentered,
        { paddingVertical },
      ]}
    >
      {content}
    </View>
  );
});

/** Identical boxes in cold, prepared and singing rows keep line heights stable. */
function inGroups(groups: number[][], render: (index: number) => ReactNode) {
  return groups.map((group) => group.length === 1 ? render(group[0]) : (
    <View key={`g${group[0]}`} style={styles.wordGroup}>{group.map(render)}</View>
  ));
}

/** A word's visual centre within the line, without measuring or reflowing any text. */
function gradientColors(words: LyricWord[], from: string, to?: string): string[] | undefined {
  if (!to || to === from || words.length < 2 || !/^#[\da-f]{6}$/i.test(from) || !/^#[\da-f]{6}$/i.test(to)) return;
  let width = 0;
  const centers = words.map(({ value }) => {
    const start = width;
    for (const char of value) width += /\s/u.test(char) ? 0.5 : /[\u2e80-\u9fff\uac00-\ud7af]/u.test(char) ? 2 : 1;
    return (width + start) / 2;
  });
  const span = centers[centers.length - 1] - centers[0];
  if (!span) return;
  const start = parseInt(from.slice(1), 16), end = parseInt(to.slice(1), 16);
  return centers.map((center) => {
    const t = (center - centers[0]) / span;
    return '#' + [16, 8, 0].map((shift) => {
      const a = start >> shift & 255, b = end >> shift & 255;
      return Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
    }).join('');
  });
}

type WaveFeel = 'slow' | 'normal' | 'fast';
const waveRelease = { slow: 600, normal: 500, fast: 350 };
const GLOW_RELEASE = 450;

/** Primuse's gentle and lively curves. The faster variant has a shorter tail. */
function waveCrest(elapsed: number, duration: number, previousGap: number, feel: WaveFeel): number {
  'worklet';
  const lead = feel === 'slow' ? Math.min(160, Math.max(0, previousGap)) : 0;
  if (elapsed <= -lead || elapsed >= duration + waveRelease[feel]) return 0;
  const attack = feel === 'slow' ? 160 : feel === 'fast' ? 70 : 100;
  const p = Math.min(1, (elapsed + lead) / (lead + attack));
  const rise = feel === 'slow' ? p * p * (3 - 2 * p) : 1 - (1 - p) ** 3;
  if (elapsed <= duration) return rise;
  const t = (elapsed - duration) / waveRelease[feel];
  return rise * (1 - t * t * (3 - 2 * t));
}

function ActiveWordFlow({
  words,
  groups,
  active = true,
  highlighted,
  textStyle,
  activeColor,
  gradientEnd,
  inactiveColor,
}: Omit<KaraokeWordsProps, 'centered' | 'paddingVertical' | 'warm'> & { groups: number[][] }) {
  const lineText = useMemo(() => words.map((word) => word.value).join(''), [words]);
  const colors = useMemo(() => gradientColors(words, activeColor, gradientEnd), [words, activeColor, gradientEnd]);
  const wordMotion = useSettings((s) => s.lyricsWordMotion);
  const appearance = useSettings((s) => s.lyricAppearance);
  const reduceMotion = useReducedMotion();
  const bounceScale = reduceMotion || wordMotion === 'off'
    ? 0 : wordMotion === 'gentle' ? GENTLE_WORD_BOUNCE_SCALE : WORD_BOUNCE_SCALE;
  const wave = bounceScale > 0 && appearance?.wave ? appearance.waveFeel : undefined;
  const glow = !reduceMotion && !!appearance?.glow;
  const fontSize = wave || glow ? StyleSheet.flatten(textStyle)?.fontSize ?? 24 : 0;
  const durations = useMemo(() => words.map((_, index) => lyricWordDurationMs(words, index)), [words]);
  const sweepEnd = useMemo(() => lyricSweepEndMs(words, durations), [words, durations]);
  // Keep the existing single UI-thread clock alive just long enough to settle
  // the last word. No per-syllable timer or second animation loop.
  const endMs = sweepEnd + Math.max(wave ? waveRelease[wave] : 0, glow ? GLOW_RELEASE : 0);
  // Keep the final clock value stable instead of updating every status tick
  // during the silence. Seeking back below it restarts the same sweep.
  const positionSec = usePlayerStore((s) => active && highlighted ? Math.min(s.positionSec, endMs / 1000) : 0);
  const isPlaying = usePlayerStore((s) => active && highlighted && s.isPlaying);
  const speed = usePlayerStore((s) => active && highlighted ? currentPlaybackRate(s) : 1);
  const clockMs = useSharedValue(positionSec * 1000);
  const bounceEnabled = useSharedValue(isPlaying);

  useLayoutEffect(() => {
    cancelAnimation(clockMs);
    const plan = lyricClockPlan(positionSec, isPlaying, speed, active && highlighted, endMs);
    // Cancel before the first exiting frame without changing the sweep or bounce pose.
    if (!plan) return;
    bounceEnabled.value = isPlaying;
    clockMs.value = plan.startMs;
    if (plan.durationMs > 0) {
      clockMs.value = withTiming(plan.targetMs, {
        duration: plan.durationMs,
        easing: Easing.linear,
        // Highlight progress carries timing information and must not jump even
        // when decorative motion is disabled at the system level.
        reduceMotion: ReduceMotion.Never,
      });
    }
    return () => cancelAnimation(clockMs);
  }, [clockMs, bounceEnabled, isPlaying, positionSec, speed, active, highlighted, endMs]);

  return inGroups(groups, (index) => (
    <TimedWord
      key={index}
      word={words[index]}
      context={lineText}
      durationMs={durations[index]}
      clockMs={clockMs}
      animateBounce={bounceEnabled}
      bounceScale={bounceScale}
      wave={wave}
      previousGap={index ? words[index].start - words[index - 1].start : 0}
      fontSize={fontSize}
      glow={glow}
      highlighted={highlighted}
      textStyle={textStyle}
      activeColor={colors?.[index] ?? activeColor}
      inactiveColor={inactiveColor}
    />
  ));
}

const TimedWord = memo(function TimedWord({
  word,
  context,
  durationMs,
  clockMs,
  animateBounce,
  bounceScale,
  wave,
  previousGap,
  fontSize,
  glow,
  highlighted,
  textStyle,
  activeColor,
  inactiveColor,
}: {
  word: LyricWord;
  context: string;
  durationMs: number;
  clockMs: SharedValue<number>;
  animateBounce: SharedValue<boolean>;
  bounceScale: number;
  wave?: WaveFeel;
  previousGap: number;
  fontSize: number;
  glow: boolean;
  highlighted: boolean;
  textStyle: StyleProp<TextStyle>;
  activeColor: string;
  inactiveColor: string;
}) {
  const duration = Math.max(MIN_WORD_TRANSITION_MS, durationMs);
  const start = word.start;
  const motionStyle = useAnimatedStyle(() => {
    if (!highlighted || bounceScale === 0 || !animateBounce.value) return { transform: [{ scale: 1 }, { translateY: 0 }] };
    const elapsed = clockMs.value - start;
    const amount = wave ? waveCrest(elapsed, duration, previousGap, wave)
      : Math.sin(Math.max(0, Math.min(1, elapsed / duration)) * Math.PI);
    const lift = wave ? fontSize * 0.07 * (bounceScale / WORD_BOUNCE_SCALE) * amount : 0;
    return { transform: [{ scale: 1 + bounceScale * amount }, { translateY: -lift }] };
  });

  // One fixed-size strip (solid + feathered edge) travels behind each glyph.
  // Animating width/left required a Fabric layout pass for every word per tick.
  const sweepStyle = useAnimatedStyle(() => {
    const raw = highlighted
      ? Math.max(0, Math.min(1, (clockMs.value - start + WORD_SWEEP_LEAD_MS) / (duration + WORD_SWEEP_LEAD_MS)))
      : 1;
    const shift = -100 * (1 - raw) * (1 - raw);
    return { transform: [{ translateX: `${shift}%` as const }] };
  });

  return (
    <Animated.View style={[styles.anchor, motionStyle]}>
      <Text accessible={false} style={[textStyle, { color: inactiveColor }]}>
        <LyricFontText text={word.value} context={context} />
      </Text>
      {glow ? <WordGlow text={word.value} context={context} start={start} duration={duration}
        clock={clockMs} playing={animateBounce} highlighted={highlighted} fontSize={fontSize}
        textStyle={textStyle} color={activeColor} /> : null}
      <MaskedView
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        maskElement={(
          <Text accessible={false} style={textStyle}>
            <LyricFontText text={word.value} context={context} />
          </Text>
        )}
      >
        <Animated.View style={[styles.sweepCanvas, sweepStyle]}>
          <View style={[styles.sweepSolid, { backgroundColor: activeColor }]} />
          <LinearGradient
            colors={[activeColor, `${activeColor}00`]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.sweepEdge}
          />
        </Animated.View>
      </MaskedView>
    </Animated.View>
  );
});

/** The shadow stays static. Only the opacity of its padded layer animates. */
function WordGlow({ text, context, start, duration, clock, playing, highlighted, fontSize, textStyle, color }: {
  text: string; context: string; start: number; duration: number; clock: SharedValue<number>;
  playing: SharedValue<boolean>; highlighted: boolean; fontSize: number; textStyle: StyleProp<TextStyle>; color: string;
}) {
  const style = useAnimatedStyle(() => {
    if (!highlighted || !playing.value) return { opacity: 0 };
    const elapsed = clock.value - start;
    if (elapsed <= 0 || elapsed >= duration + GLOW_RELEASE) return { opacity: 0 };
    const attack = 1 - (1 - Math.min(1, elapsed / 120)) ** 2;
    const release = 1 - Math.max(0, elapsed - duration) / GLOW_RELEASE;
    return { opacity: 0.7 * 0.85 * attack * release };
  });
  const radius = fontSize * 0.22, pad = Math.ceil(radius * 2);
  return <Animated.Text accessible={false} pointerEvents="none" style={[textStyle, styles.glow, {
    left: -pad, right: -pad, top: -pad, padding: pad, textShadowRadius: radius,
    // Android uses the foreground alpha for a fully opaque shadow. Keep the
    // glyph nearly clear and give the shadow its own alpha to preserve the sweep.
    textShadowColor: /^#[\da-f]{6}$/i.test(color) ? color + 'fe' : color,
  }, style]}>
    <LyricFontText text={text} context={context} />
  </Animated.Text>;
}

const styles = StyleSheet.create({
  flow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
  },
  flowCentered: { justifyContent: 'center' },
  flowRight: { justifyContent: 'flex-end' },
  glow: { position: 'absolute', color: '#ffffff02', textShadowOffset: { width: 0, height: 0 } },
  wordGroup: { flexDirection: 'row', alignItems: 'flex-end' },
  anchor: { transformOrigin: 'center bottom' },
  sweepCanvas: { width: `${100 * (1 + WORD_SWEEP_EDGE_FRACTION)}%`, height: '100%', flexDirection: 'row', direction: 'ltr' },
  sweepSolid: { flex: 1 },
  sweepEdge: { flex: WORD_SWEEP_EDGE_FRACTION },
});
