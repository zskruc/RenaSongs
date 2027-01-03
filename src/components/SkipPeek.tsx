/** Transport button behavior shared by the main, lyrics and original players. */
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Text, View, type PressableProps } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { COVER, songCoverUrl, type Song } from '@/api/data';
import { useT } from '@/i18n';
import { haptic } from '@/lib/haptics';
import { musicHoldPosition, type MusicHoldSeek } from '@/lib/musicHoldSeek';
import { isSpokenContent } from '@/lib/currentContentKind';
import { currentSong, peekSkip, playbackIntentVersion, playbackUserSeekVersion, spokenSettingsKey, usePlayerStore } from '@/store/player';
import { useRepeatSection, type RepeatSection } from '@/store/repeatRange';
import { useSettings } from '@/store/settings';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';
import { Cover } from './Cover';

interface Props {
  song: Song;
  dir: 'next' | 'previous';
}

export type SkipDirection = Props['dir'];

export type SkipHoldBindings = Pick<PressableProps,
  'delayLongPress' | 'onTouchStart' | 'onLongPress' | 'onPressOut' | 'onTouchEnd' | 'onTouchCancel'>;

export type SpokenStepButton = (dir: SkipDirection, size: number, color: string) =>
  { glyph: ReactNode; label: string; onPress: () => void } | undefined;

/** Material's numbered icons omit 15, 45, 60 and 90. Mirror only the arrow. */
function StepGlyph({ forward, seconds, size, color }: {
  forward: boolean; seconds: number; size: number; color: string;
}) {
  return <View pointerEvents="none" style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
    <MaterialIcons name="replay" size={size} color={color} style={{ transform: [{ scaleX: forward ? -1 : 1 }] }} />
    <Text allowFontScaling={false} style={{ position: 'absolute', textAlign: 'center', color, top: size * .41,
      fontSize: size * .28, lineHeight: size * .33, includeFontPadding: false, fontWeight: '700' }}>{seconds}</Text>
  </View>;
}

interface SkipTouch {
  dir: SkipDirection;
  identifier: string;
  song: Song;
  index: number;
  intent: number;
  seekVersion: number;
  section: RepeatSection | null;
  hold?: MusicHoldSeek;
}

function stillCurrent(touch: SkipTouch) {
  const state = usePlayerStore.getState();
  return AppState.currentState === 'active' && currentSong(state) === touch.song && state.index === touch.index
    && playbackIntentVersion() === touch.intent && playbackUserSeekVersion() === touch.seekVersion
    && useRepeatSection.getState().section === touch.section;
}

function rangeFor(touch: SkipTouch) {
  const { song, section } = touch;
  const { durationSec, positionSec, isBuffering } = usePlayerStore.getState();
  if (isBuffering || !Number.isFinite(positionSec) || !Number.isFinite(durationSec) || durationSec <= 0
    || song.podcastChannelId || (song.url && !song.cueSourceId) || isSpokenContent(song)
    || section && section.songId !== song.id) return;
  const lower = section?.start ?? 0;
  const upper = Math.min(durationSec, section?.end ?? durationSec);
  if (upper > lower) return { lower, upper, start: Math.min(upper, Math.max(lower, positionSec)) };
}

/** Keep the former adjacent-track preview for spoken audio, streams and preview mode.
 * A responder can exit its press rect or be stolen by a scroll. Only the owning
 * touch ending inside the button is a commit, never a generic press-out. */
export function useSkipPeek(active: boolean, song: Song | null, controlsKey?: string) {
  const t = useT();
  const songId = song?.id;
  const spoken = !!spokenSettingsKey(song);
  const back = useSettings(s => s.spokenSkipBackSec);
  const forward = useSettings(s => s.spokenSkipForwardSec);
  const mode = useSettings(s => spoken ? 'off' : s.holdSeekMode);
  const pointer = useRef<SkipTouch | null>(null);
  const [preview, setPreview] = useState<Props | null>(null);
  const [hold, setHold] = useState<MusicHoldSeek>();
  function clear() {
    pointer.current = null;
    setPreview(null);
    setHold(undefined);
  }
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Discard a pending preview before a different control set becomes visible.
    clear();
    if (!active) return;
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') clear(); });
    const unsubscribe = mode === 'off' ? undefined : usePlayerStore.subscribe(() => {
      if (pointer.current && !stillCurrent(pointer.current)) clear();
    });
    return () => { pointer.current = null; listener.remove(); unsubscribe?.(); };
  }, [active, songId, controlsKey, mode]);

  function bind(dir: SkipDirection): SkipHoldBindings {
    const peek = () => {
      const song = active && AppState.currentState === 'active' ? peekSkip(dir) : null;
      setPreview(song ? { song, dir } : null);
    };
    if (mode === 'off') return { delayLongPress: 260, onLongPress: peek, onPressOut: clear };
    return {
      delayLongPress: 450,
      onTouchStart: ({ nativeEvent }) => {
        const state = usePlayerStore.getState();
        const song = currentSong(state);
        if (!active || !song || song.id !== songId || pointer.current || AppState.currentState !== 'active') return;
        pointer.current = { dir, identifier: nativeEvent.identifier, song, index: state.index,
          intent: playbackIntentVersion(), seekVersion: playbackUserSeekVersion(), section: useRepeatSection.getState().section };
      },
      onLongPress: () => {
        const touch = pointer.current;
        if (!active || touch?.dir !== dir || !stillCurrent(touch)) return;
        const range = rangeFor(touch);
        if (range) {
          touch.hold = { ...range, mode, direction: dir, startedAt: performance.now() };
          setHold(touch.hold);
          haptic('light');
        } else peek();
      },
      onPressOut: event => {
        if (pointer.current?.dir === dir && event.nativeEvent.touches.length > 0) clear();
      },
      onTouchCancel: clear,
      onTouchEnd: ({ nativeEvent }) => {
        const touch = pointer.current;
        if (touch?.dir !== dir || touch.identifier !== nativeEvent.identifier) return;
        clear();
        if (!active || !touch.hold || !stillCurrent(touch)) return;
        const range = rangeFor(touch);
        if (!range || range.upper !== touch.hold.upper || range.lower !== touch.hold.lower) return;
        const target = musicHoldPosition(touch.hold, performance.now());
        if (target !== touch.hold.start) usePlayerStore.getState().seekTo(target);
      },
    };
  }
  const spokenButton: SpokenStepButton = (dir, size, color) => {
    const ahead = dir === 'next';
    const seconds = ahead ? forward : back;
    if (!spoken || !song || !Number.isFinite(seconds) || seconds <= 0) return;
    return {
      label: ahead ? t('Forward {n} seconds', { n: seconds }) : t('Back {n} seconds', { n: seconds }),
      glyph: <StepGlyph forward={ahead} seconds={seconds} size={size} color={color} />,
      onPress: () => {
        const state = usePlayerStore.getState();
        if (!active || AppState.currentState !== 'active' || currentSong(state) !== song || !spokenSettingsKey(song)) return;
        const section = useRepeatSection.getState().section;
        if (section && section.songId !== song.id) return;
        const start = state.positionSec;
        const lower = section?.start ?? 0;
        const upper = section?.end ?? (state.durationSec || song.duration || 0);
        if (!Number.isFinite(start) || !Number.isFinite(upper)) return;
        // A seek directly to duration can suppress the natural next-episode event.
        const limit = upper > lower ? upper - Math.min(1, (upper - lower) / 20) : Infinity;
        const target = ahead ? Math.min(start + seconds, Math.max(start, limit)) : Math.max(lower, start - seconds);
        if (target !== start) state.seekTo(target);
      },
    };
  };
  return { bind, hold, spokenButton, content: preview ? <SkipPeek {...preview} /> : null };
}

export function SkipPeek({ song, dir }: Props) {
  const t = useT();
  useTheme();
  return (
    <View pointerEvents="none" style={styles.anchor}>
      <Animated.View
        entering={FadeIn.duration(150)}
        exiting={FadeOut.duration(120)}
        style={[styles.card, dir === 'next' ? styles.right : styles.left]}
      >
        <Cover uri={songCoverUrl(song, COVER.thumb)} size={44} />
        <View style={styles.text}>
          <Text style={styles.label} numberOfLines={1}>
            {dir === 'next' ? t('Next') : t('Previous')}
          </Text>
          <Text style={styles.title} numberOfLines={1}>
            {song.title}
          </Text>
          {song.artist ? (
            <Text style={styles.artist} numberOfLines={1}>
              {song.artist}
            </Text>
          ) : null}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = themed((colors) => ({
  // Above the controls row, over the seek bar, the width of the row.
  anchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: '100%',
    marginBottom: spacing.lg,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    maxWidth: '78%',
    padding: spacing.sm,
    paddingRight: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceHighlight,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  left: { alignSelf: 'flex-start' },
  right: { alignSelf: 'flex-end' },
  text: { flexShrink: 1 },
  label: { color: colors.textSecondary, fontSize: fontSize.xs, fontWeight: '600' },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  artist: { color: colors.textSecondary, fontSize: fontSize.sm },
}));
