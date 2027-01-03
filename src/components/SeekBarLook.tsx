/**
 * Adapted from Resonus fccb289f (GPL-3.0-or-later).
 * What the seek bar looks like, in each of its styles. Only the drawing: the
 * finger belongs to the slider under it (see `SeekBar`), and the Player
 * settings' preview draws it standing still.
 *
 * Everything that follows the song moves on the UI thread, by transforms, from
 * one shared value between 0 and 1.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Image, PixelRatio, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { paletteContrast } from '@/lib/playerPalette';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import type { SeekBarStyle } from '@/store/settings';
import { colors, fontSize, themed, useTheme } from '@/theme';
import { motion } from '@/theme/motion';

const TrackTint = createContext<string | undefined>(undefined);
function useTrackTint() {
  return useContext(TrackTint) ?? colors.mediaTrack;
}
const THUMB = 12;
const HELD_SCALE = 1.4;
const THICK = 12;
const INSIDE = 24;
const SEGMENTS = 20;
const DOT = 5;
/** From one dot to the next, about: they spread to end at both edges. */
const DOT_STEP = 9;
const CURRENT_DOT = 9;
/** Clear space on each side of where the song is, in the style with a gap. */
const GAP = 6;
/** One turn of the wave, which is one tile of its picture. */
const WAVE = PixelRatio.roundToNearestPixel(32);
const WAVE_H = 12;
const WAVE_MS = 1500;
const WAVE_IMAGE = require('@/assets/images/seek-wave.png') as number;

interface Props {
  look: Exclude<SeekBarStyle, 'default'>;
  trackTint?: string;
  reversed?: boolean;
  preview?: boolean;
  /** How much has played, 0 to 1. */
  share: SharedValue<number>;
  /** A finger is on it. */
  held?: boolean;
  /** The song is moving, which is when the wave does. */
  playing?: boolean;
  color: string;
  /** The two times, for the style that writes them on the bar. */
  times?: [string, string];
}

/** Shows what is in it up to where the song is. */
function Played({ share, children }: { share: SharedValue<number>; children: ReactNode }) {
  const window = useAnimatedStyle(() => ({ transform: [{ translateX: `${(share.get() - 1) * 100}%` }] }));
  const back = useAnimatedStyle(() => ({ transform: [{ translateX: `${(1 - share.get()) * 100}%` }] }));
  return (
    <View style={styles.clip}>
      <Animated.View style={[styles.window, window]}>
        <Animated.View style={[styles.layer, back]}>{children}</Animated.View>
      </Animated.View>
    </View>
  );
}

/** Carries something centered on where the song is. */
function AtPosition({ share, children }: { share: SharedValue<number>; children: ReactNode }) {
  const at = useAnimatedStyle(() => ({ transform: [{ translateX: `${share.get() * 100}%` }] }));
  return <Animated.View style={[styles.carrier, at]}>{children}</Animated.View>;
}

function Thumb({ share, held, color, hidden }: { share: SharedValue<number>; held: boolean; color: string; hidden?: boolean }) {
  const rest = hidden ? 0 : 1;
  const scale = useSharedValue(rest);
  useEffect(() => {
    scale.set(withTiming(held ? (hidden ? 1 : HELD_SCALE) : rest, { duration: motion.duration.exit }));
  }, [held, hidden, rest, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <AtPosition share={share}>
      <Animated.View style={[styles.thumb, { backgroundColor: color }, style]} />
    </AtPosition>
  );
}

/** A line with the played part over it. */
function Line({ share, color, rest, height }: { share: SharedValue<number>; color: string; rest: number; height: number }) {
  const track = useTrackTint();
  return (
    <>
      <View style={[{ backgroundColor: track, height: rest }]} />
      <View style={[styles.middle, { height }]}>
        <Played share={share}>
          <View style={[styles.fill, { backgroundColor: color }]} />
        </Played>
      </View>
    </>
  );
}

/** One rounded bar filled from the left, as tall as it is told to be. */
function Solid({ share, color, height, children }: { share: SharedValue<number>; color: string; height: number; children?: ReactNode }) {
  const track = useTrackTint();
  return (
    <View style={[styles.solid, { backgroundColor: track, height, borderRadius: height / 2 }]}>
      <Played share={share}>
        <View style={[styles.fill, { backgroundColor: color }]} />
      </Played>
      {children}
    </View>
  );
}

function Thick({ share, color, held }: { share: SharedValue<number>; color: string; held: boolean }) {
  const grow = useSharedValue(1);
  useEffect(() => {
    grow.set(withTiming(held ? HELD_SCALE : 1, { duration: motion.duration.exit }));
  }, [grow, held]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: grow.get() }] }));
  return (
    <Animated.View style={style}>
      <Solid share={share} color={color} height={THICK} />
    </Animated.View>
  );
}

function TimesOnBar({ times, color, reversed }: { reversed: boolean; times: [string, string]; color: string }) {
  return (
    <View style={[styles.inside, reversed && styles.reversed]}>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={[styles.time, { color }]}>{times[0]}</Text>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={[styles.time, { color }]}>{times[1]}</Text>
    </View>
  );
}

/** The played part is a wave while the song moves, and lies flat when it stops. */
function Wave({ share, color, width, moving, preview }: { preview: boolean; share: SharedValue<number>; color: string; width: number; moving: boolean }) {
  const still = useReducedMotion();
  const lift = useSharedValue(moving || preview ? 1 : 0);
  const travel = useSharedValue(0);
  useEffect(() => {
    lift.set(withTiming(moving || preview ? 1 : 0, { duration: motion.duration.enter }));
  }, [lift, moving, preview]);
  useForegroundEffect(useCallback(() => {
    if (!moving || still) return;
    travel.set(0);
    travel.set(withRepeat(withTiming(1, { duration: WAVE_MS, easing: Easing.linear }), -1));
    return () => cancelAnimation(travel);
  }, [moving, still, travel]));
  const wave = useAnimatedStyle(() => ({
    opacity: Math.min(1, lift.get() * 2),
    transform: [{ translateX: (travel.get() - 1) * WAVE }, { scaleY: 0.25 + 0.75 * lift.get() }],
  }));
  const flat = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, lift.get() * 2) }));
  const tiles = width > 0 ? Math.ceil(width / WAVE) + 1 : 0;
  return (
    <View style={[styles.middle, { height: WAVE_H }]}>
      <Played share={share}>
        <Animated.View style={[styles.flat, { backgroundColor: color }, flat]} />
        <Animated.View style={[styles.wave, wave]}>
          {Array.from({ length: tiles }, (_, i) => (
            <Image key={i} source={WAVE_IMAGE} tintColor={color} fadeDuration={0} style={styles.tile} />
          ))}
        </Animated.View>
      </Played>
    </View>
  );
}

/** What is left of the line, for the wave: nothing runs under the played part. */
function Ahead({ share }: { share: SharedValue<number> }) {
  const track = useTrackTint();
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: `${share.get() * 100}%` }] }));
  return (
    <View style={[styles.middle, { height: 2, overflow: 'hidden' }]}>
      <Animated.View style={[styles.fill, { backgroundColor: track }, style]} />
    </View>
  );
}

function Dots({ share, color, width }: { share: SharedValue<number>; color: string; width: number }) {
  const track = useTrackTint();
  const count = Math.max(2, Math.floor(width / DOT_STEP));
  const row = (tint: string) => (
    <View style={styles.row}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.dot, { backgroundColor: tint }]} />
      ))}
    </View>
  );
  // From dot to dot, never between two.
  const step = (width - DOT) / (count - 1);
  const current = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.round(share.get() * (count - 1)) * step + (DOT - CURRENT_DOT) / 2 }],
  }));
  if (width <= 0) return null;
  return (
    <>
      <View style={[styles.middle, { height: DOT }]}>{row(track)}</View>
      <View style={[styles.middle, { height: DOT }]}>
        <Played share={share}>{row(color)}</Played>
      </View>
      <Animated.View style={[styles.currentDot, { backgroundColor: color }, current]} />
    </>
  );
}

function Segments({ share, color }: { share: SharedValue<number>; color: string }) {
  const track = useTrackTint();
  const row = (tint: string) => (
    <View style={styles.segments}>
      {Array.from({ length: SEGMENTS }, (_, i) => (
        <View key={i} style={[styles.segment, { backgroundColor: tint }]} />
      ))}
    </View>
  );
  return (
    <>
      <View style={[styles.middle, { height: 8 }]}>{row(track)}</View>
      <View style={[styles.middle, { height: 8 }]}>
        <Played share={share}>{row(color)}</Played>
      </View>
    </>
  );
}

/** Two bars that never touch, with an upright handle between them. */
function Gapped({ share, color, held }: { share: SharedValue<number>; color: string; held: boolean }) {
  const track = useTrackTint();
  const thin = useSharedValue(1);
  useEffect(() => {
    thin.set(withTiming(held ? 0.5 : 1, { duration: motion.duration.exit }));
  }, [held, thin]);
  const before = useAnimatedStyle(() => ({
    transform: [{ translateX: `${(share.get() - 1) * 100}%` }, { translateX: -GAP }],
  }));
  const after = useAnimatedStyle(() => ({
    transform: [{ translateX: `${share.get() * 100}%` }, { translateX: GAP }],
  }));
  const handle = useAnimatedStyle(() => ({ transform: [{ scaleX: thin.get() }] }));
  return (
    <>
      <View style={[styles.middle, styles.gapped]}>
        <Animated.View style={[styles.layer, styles.pill, { backgroundColor: color }, before]} />
        <Animated.View style={[styles.layer, styles.pill, { backgroundColor: track }, after]} />
      </View>
      <AtPosition share={share}>
        <Animated.View style={[styles.handle, { backgroundColor: color }, handle]} />
      </AtPosition>
    </>
  );
}

export function SeekBarLook({ look, share, held = false, playing = false, color, times, trackTint, reversed = false, preview = false }: Props) {
  useTheme();
  const [width, setWidth] = useState(0);
  const ink = paletteContrast('#000000', color) >= paletteContrast('#FFFFFF', color) ? '#000000' : '#FFFFFF';
  let drawing: ReactNode;
  switch (look) {
    case 'thin':
      drawing = (
        <>
          <Line share={share} color={color} rest={2} height={2} />
          <Thumb share={share} held={held} color={color} hidden />
        </>
      );
      break;
    case 'thick':
      drawing = <Thick share={share} color={color} held={held} />;
      break;
    case 'wavy':
      drawing = (
        <>
          <Ahead share={share} />
          <Wave share={share} color={color} width={width} moving={playing && !held} preview={preview} />
          <Thumb share={share} held={held} color={color} />
        </>
      );
      break;
    case 'dots':
      drawing = <Dots share={share} color={color} width={width} />;
      break;
    case 'gap':
      drawing = <Gapped share={share} color={color} held={held} />;
      break;
    case 'segments':
      drawing = <Segments share={share} color={color} />;
      break;
    case 'inside':
      drawing = (
        <Solid share={share} color={color} height={INSIDE}>
          {times ? (
            <>
              <TimesOnBar times={times} color={trackTint ? '#FFFFFF' : colors.text} reversed={reversed} />
              <Played share={share}>
                <View style={[styles.fill, { backgroundColor: color }]} />
                <TimesOnBar times={times} color={ink} reversed={reversed} />
              </Played>
            </>
          ) : null}
        </Solid>
      );
      break;
    default:
      drawing = (
        <>
          <Line share={share} color={color} rest={1} height={3.5} />
          <Thumb share={share} held={held} color={color} />
        </>
      );
  }
  return (
    <TrackTint.Provider value={trackTint}>
      <View style={[styles.box, reversed && styles.reversed]}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {drawing}
      </View>
    </TrackTint.Provider>
  );
}

const styles = themed((colors) => ({
  reversed: { transform: [{ scaleX: -1 }] },
  box: { direction: 'ltr', ...StyleSheet.absoluteFill, justifyContent: 'center' },
  clip: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  window: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  layer: { ...StyleSheet.absoluteFill, justifyContent: 'center' },
  middle: { position: 'absolute', left: 0, right: 0, alignSelf: 'center', justifyContent: 'center' },
  fill: { flex: 1 },
  carrier: { position: 'absolute', left: 0, right: 0, height: INSIDE, justifyContent: 'center' },
  thumb: { marginLeft: -THUMB / 2, width: THUMB, height: THUMB, borderRadius: THUMB / 2 },
  solid: { overflow: 'hidden' },
  inside: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  time: { fontSize: fontSize.xs, fontVariant: ['tabular-nums'] },
  flat: { position: 'absolute', left: 0, right: 0, height: 3 },
  wave: { position: 'absolute', left: 0, height: WAVE_H, flexDirection: 'row' },
  tile: { width: WAVE, height: WAVE_H },
  row: { ...StyleSheet.absoluteFill, flexDirection: 'row', justifyContent: 'space-between' },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  currentDot: { position: 'absolute', left: 0, width: CURRENT_DOT, height: CURRENT_DOT, borderRadius: CURRENT_DOT / 2 },
  segments: { ...StyleSheet.absoluteFill, flexDirection: 'row', gap: 3 },
  segment: { flex: 1, borderRadius: 2 },
  gapped: { height: 8, borderRadius: 4, overflow: 'hidden' },
  pill: { borderRadius: 4 },
  handle: { marginLeft: -2, width: 4, height: 24, borderRadius: 2 },
}));
