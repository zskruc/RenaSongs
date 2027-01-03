import { useIsFocused } from 'expo-router';
import { useLyricToolTarget } from '@/store/lyricToolTarget';
import { useLyricArtworkTint } from '@/hooks/useLyricArtworkTint';
import { useLyricTranslations } from '@/hooks/useLyricTranslations';
import { InterludeDots, LyricOrigin, LyricTimeline } from './LyricIndicators';
import { companionFontSize, lineAccent, lyricGap, type LyricAppearance } from '@/lib/lyricAppearance';
import { simulateLyricWords } from '@/lib/lyricSimulation';
import { isSpokenContent } from '@/lib/currentContentKind';
import { TranslationAttribution } from './TranslationAttribution';
/**
 * Spotify/Apple Music style lyrics for the player: card below the controls
 * with the cover's dominant color. Inside, karaoke with auto-scroll if the
 * lyrics are synced (tapping a line seeks to that point) and animated focus on
 * the current line (the rest are dimmed). Button to expand to full screen
 * (/lyrics). If the song has no lyrics, nothing is rendered.
 */
import Icon from '@/components/Icon';
import { GlassSurface, GlassPressable } from '@/components/glass';
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  makeMutable,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useScrollViewOffset,
  useSharedValue,
  type SharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { COVER, songCoverUrl } from '@/api/data';
import { useCoverRadius } from '@/components/Cover';
import { KaraokeWords } from '@/components/KaraokeWords';
import { LyricFontText } from '@/components/LyricsTypography';
import { PlainLyrics } from '@/components/PlainLyrics';
import { useLyricDisplayMode } from '@/hooks/useLyricDisplay';
import { lyricCompanions, type LyricDisplayMode } from '@/lib/lyricDocuments';
import { type LyricLine, type LyricWord } from '@/api/subsonic';
import { useDominantColor } from '@/hooks/useDominantColor';
import { usePlaybackLyrics } from '@/hooks/usePlaybackLyrics';
import { useT } from '@/i18n';
import { lyricBlurRadius } from '@/lib/lyricMotion';
import { retainedLyricFocus } from '@/lib/lyricLifecycle';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { lyricsShareText } from '@/lib/lyricShare';
import { collectLyricMeasurements, lyricViewportWindow, sameLyricViewportWindow, updateLyricViewportVisibility, type LyricViewportWindow } from '@/lib/lyricViewport';
import { pushOnce } from '@/lib/pushOnce';
import { useAuthStore } from '@/store/auth';
import { currentSong, usePlayerStore } from '@/store/player';
import { useToast } from '@/store/toast';
import {
  LYRICS_SIZE_DEFAULT,
  type LyricsSize,
  type LyricsWeight,
  useSettings,
} from '@/store/settings';
import { colors, fontSize, radius, spacing, themed, useTheme, useThemeMode } from '@/theme';
import { motion } from '@/theme/motion';

export function LyricsCard() {
  const t = useT();
  const focused = useIsFocused();
  const song = usePlayerStore(currentSong);
  const { data, origin } = usePlaybackLyrics(song ?? undefined, focused);
  // Same setting as the full screen; without color, neutral gray (surface)
  // so the card still stands out from the player background.
  // Its own setting (no blurred-cover option): `bg` doubles as the solid
  // `fadeColor` the synced lyrics fade into, which an image can't provide.
  const tinted = useSettings((s) => s.lyricsCardBackground) !== 'none';
  const dominant = useDominantColor(
    // Without color the palette is not extracted (same savings the player does).
    tinted ? song ? songCoverUrl(song, COVER.card) : undefined : undefined,
  );
  const bg = tinted ? dominant : colors.surface;
  const lineStyle = useLyricsLineStyle();
  const centered = useSettings((s) => s.lyricsAlign) === 'center';

  if (!data) return null;

  return (
    <GlassSurface tint={bg} style={[styles.card, { backgroundColor: bg }]}>
      <Text style={styles.title}>{t('Lyrics')}</Text>
      <View style={styles.body}>
        {data.synced ? (
          <SyncedLyricsView active={focused} origin={origin} translationProvider={data.translationProvider} lines={data.lines} nested fadeColor={bg} />
        ) : (
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.content, centered && styles.contentCentered]}
          >
            <PlainLyrics active={focused} style={lineStyle} lyrics={data} />
          </ScrollView>
        )}
      </View>
      <GlassPressable
        variant="prominent" tint={colors.text}
        style={({ pressed }) => [styles.expand, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityLabel={t('Lyrics')}
        hitSlop={8}
        onPress={() => pushOnce('/lyrics')}
      >
        <Icon name="expand-outline" size={16} color={colors.onInverse} />
      </GlassPressable>
    </GlassSurface>
  );
}

/**
 * Lyrics in place of the cover art ("Lyrics on the cover" setting): occupies
 * the same box as the player cover. Same karaoke as the card, with a button
 * in the corner to go back to the cover. Shows a spinner while fetching and
 * an empty message if no lyrics are available.
 */
export function CoverLyrics({ size, onClose }: { size: number; onClose: () => void }) {
  const t = useT();
  const corner = useCoverRadius(size);
  const focused = useIsFocused();
  const song = usePlayerStore(currentSong);
  const { data, isLoading, origin } = usePlaybackLyrics(song ?? undefined, focused);
  const lineStyle = useLyricsLineStyle();
  const centered = useSettings((s) => s.lyricsAlign) === 'center';

  return (
    // Transparent background: the lyrics go directly over the player background
    // (the cover is hidden while showing).
    <View style={[styles.coverBox, { width: size, height: size, borderRadius: corner }]}>
      <View style={styles.coverBody}>
        {isLoading ? (
          <View style={styles.coverStatus}>
            <ActivityIndicator color={colors.text} />
          </View>
        ) : data?.synced ? (
          <SyncedLyricsView active={focused} origin={origin} translationProvider={data.translationProvider} lines={data.lines} nested />
        ) : data ? (
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.content, centered && styles.contentCentered]}
          >
            <PlainLyrics active={focused} style={lineStyle} lyrics={data} />
          </ScrollView>
        ) : (
          <View style={styles.coverStatus}>
            <Text style={styles.coverEmpty}>{t('No lyrics available for this song.')}</Text>
          </View>
        )}
      </View>
      <GlassPressable
        variant="prominent" tint={colors.text}
        style={({ pressed }) => [styles.expand, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityLabel={t('Show cover')}
        hitSlop={8}
        onPress={onClose}
      >
        <Icon name="image-outline" size={16} color={colors.onInverse} />
      </GlassPressable>
    </View>
  );
}

/**
 * Reusable karaoke list (card and full screen): the current line lights up
 * and grows a little, the rest are dimmed. Auto-scroll keeps the
 * focus above; manual scroll pauses it for a few seconds. Tapping a line
 * seeks to that point in the song.
 */
export function SyncedLyricsView({
  lines: originalLines,
  origin,
  mismatch,
  translationProvider,
  large,
  nested,
  fadeColor,
  appearance = 'default',
  focusAnchor,
  active = true,
  onLinePress,
  shareSong,
}: {
  lines: LyricLine[];
  origin?: string;
  mismatch?: boolean;
  translationProvider?: 'google-mlkit';
  /** Large typography (full screen). */
  large?: boolean;
  /** Inside another scroll (the player card). */
  nested?: boolean;
  /** Color to which the top/bottom edges fade (the background). */
  fadeColor?: string;
  /** High-contrast lyric style for the player's animated dark backdrop. */
  appearance?: 'default' | 'amll';
  /** Active-line top as a fraction of this viewport, independent of layout orientation. */
  focusAnchor?: number;
  /** Keep the last lyric frame mounted, but stop scrolling, highlighting and seeking. */
  active?: boolean;
  /** Optional player action; without it, every existing lyric surface only seeks. */
  onLinePress?: (seconds: number) => void;
  /** A track passed only by full-screen lyrics. */
  shareSong?: { id: string; title: string; artist?: string } | null;
}) {
  const t = useT();
  const toast = useToast((state) => state.show);
  const displayMode = useLyricDisplayMode();
  const amll = appearance === 'amll';
  const prefs = useSettings(s => s.lyricAppearance);
  const theme = useTheme(), mode = useThemeMode();
  const artwork = useLyricArtworkTint(prefs.colorMode === 'artwork', amll || mode === 'dark');
  const ink = amll ? '#FFFFFF' : theme.text;
  const accent = lineAccent(prefs, artwork, ink);
  const reduce = useReducedMotion();
  const transition = reduce ? 'standard' : prefs.motion;
  const song = usePlayerStore(currentSong);
  const spoken = isSpokenContent(song);
  const translated = useLyricTranslations(originalLines, active && !spoken);
  const duration = song?.duration ?? 0;
  const lines = useMemo(() => {
    if (spoken && !prefs.spokenWords) return originalLines.map(line => ({ ...line, words: undefined, romanizationWords: undefined }));
    return prefs.simulate && !spoken ? simulateLyricWords(translated, duration) : translated;
  }, [originalLines, translated, duration, spoken, prefs.simulate, prefs.spokenWords]);
  // The line, not the position: the position moves twice a second and the
  // line every few, and only a new line has anything to redraw.
  const showReading = displayMode === 'both' || displayMode === 'romanization';
  const wordTimed = useMemo(() => lines.some((line) => line.words?.length || (showReading && line.romanizationWords?.length)),
    [lines, showReading]);
  const currentRef = useRef(-1);
  const activeRef = useRef(active);
  const current = usePlayerStore((s) => {
    // Retain the upstream line-only subscription and the PR's word pre-roll.
    return retainedLyricFocus(lines, s.positionSec, wordTimed, active, currentRef.current);
  });
  const gap = !spoken && prefs.interlude ? lyricGap(lines, current, prefs.alwaysInterlude) : null;
  const seekTo = usePlayerStore((s) => s.seekTo);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  // Real scroll position (regardless of who moved it: user or auto-scroll).
  const liveY = useScrollViewOffset(scrollRef);
  // Auto-scroll target. Animated with Reanimated (not native smooth-scroll) for
  // two reasons: native respects the system animation scale (with "reduced
  // motion" it snaps abruptly) and while running, the ScrollView swallows taps
  // on the lines.
  const targetY = useSharedValue(0);
  const rowFocus = useSharedValue<LyricRowFocus>({ index: current, selecting: false, active });
  const offsets = useRef<{ y: number; h: number }[]>([]);
  // Per-row flags change only at viewport boundaries; no scroll-driven JS renders.
  const blurVisibility = useMemo(() => Array.from({ length: lines.length }, () => makeMutable(false)), [lines.length]);
  const measuredRows = useSharedValue<number[]>([]);
  const viewportHeight = useSharedValue(0);
  const visibleWindow = useSharedValue<LyricViewportWindow>({ first: -1, last: -1, indices: [] });
  const measurementFrame = useRef<number | null>(null);
  const publishMeasurements = useCallback(() => {
    if (measurementFrame.current != null) return;
    measurementFrame.current = requestAnimationFrame(() => {
      measurementFrame.current = null;
      measuredRows.set(collectLyricMeasurements(offsets.current, lines.length));
    });
  }, [lines.length, measuredRows]);
  useLayoutEffect(() => {
    publishMeasurements();
    return () => {
      if (measurementFrame.current != null) cancelAnimationFrame(measurementFrame.current);
      measurementFrame.current = null;
    };
  }, [publishMeasurements]);
  useAnimatedReaction(
    () => active ? lyricViewportWindow(measuredRows.get(), liveY.get(), viewportHeight.get()) : null,
    (next, previous) => {
      // Leaving a page freezes its painted filters as well as the lyric clock.
      if (next === null) return;
      const painted = visibleWindow.get();
      if (previous === null || !sameLyricViewportWindow(next, painted)) {
        updateLyricViewportVisibility(blurVisibility, painted, next);
        visibleWindow.set(next);
      }
    },
  );
  const userScroll = useRef(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [viewH, setViewH] = useState(0);
  const [browsing, setBrowsing] = useState(false);
  const resumeFollow = useCallback(() => {
    if (!activeRef.current || !userScroll.current) return;
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => {
      if (!activeRef.current) return;
      userScroll.current = false;
      setBrowsing(false);
    }, 3000);
  }, []);
  const shareId = shareSong?.id;
  const profile = useAuthStore((state) => shareId === undefined ? null : state.auth);
  const offline = useAuthStore((state) => shareId === undefined ? false : state.offline);
  const offlineSource = useAuthStore((state) => shareId === undefined ? null : state.offlineSource);
  const autoOffline = useAuthStore((state) => shareId === undefined ? false : state.autoOffline);
  const selectionKey = useMemo(
    () => active && shareId !== undefined ? { shareId, lines, profile, offline, offlineSource, autoOffline } : null,
    [active, shareId, lines, profile, offline, offlineSource, autoOffline],
  );
  const selectionSession = useRef<{
    key: NonNullable<typeof selectionKey>;
    ownsProfile: () => boolean;
    picking: boolean;
  } | null>(null);
  const [selection, setSelection] = useState<{ key: NonNullable<typeof selectionKey>; picked: ReadonlySet<number> } | null>(null);
  const picked = selection?.key === selectionKey ? selection?.picked : undefined;
  const picking = picked !== undefined;
  useLayoutEffect(() => {
    selectionSession.current = selectionKey ? { key: selectionKey, ownsProfile: captureLyricOwner(), picking: false } : null;
    return () => { selectionSession.current = null; };
  }, [selectionKey]);
  const stopPicking = useCallback(() => {
    if (selectionSession.current) selectionSession.current.picking = false;
    setSelection(null);
  }, []);
  useEffect(() => {
    if (!picking) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      stopPicking();
      return true;
    });
    return () => subscription.remove();
  }, [picking, stopPicking]);
  useLayoutEffect(() => {
    if (active) {
      if (!activeRef.current) {
        // Resume an externally retained screen, releasing its old manual-scroll timeout.
        setBrowsing(false);
      }
      currentRef.current = current;
    }
    activeRef.current = active;
  }, [active, current]);
  /**
   * Bumped when the line being aimed at finally reports where it is.
   *
   * The positioning below waits for that, and reads it out of a ref, and a ref
   * filling up re-renders nothing: opening the lyrics part way through a song
   * left them at the top, because by the time the line answered there was
   * nothing listening. What ran the positioning next was the song moving on a
   * line, so they sat still and then travelled, one line late, every time. Now
   * the measurement says so itself.
   */
  const [placed, setPlaced] = useState(0);
  /** The line already positioned for, so a measurement only speaks up once. */
  const placedFor = useRef(-1);
  // In full screen we anchor the active line near the center (and pad
  // top/bottom) so that when the song starts, the lyrics begin centered and
  // readable, not stuck to the top edge. On the small card, higher up.
  const anchor = focusAnchor !== undefined && Number.isFinite(focusAnchor)
    ? Math.max(0, Math.min(1, focusAnchor)) : amll ? 0.1 : large ? 0.42 : 0.3;
  const size = useSettings((s) => s.lyricsSize);
  const lineSpacing = useSettings((s) => s.lyricsSpacing);
  const weight = useSettings((s) => s.lyricsWeight);
  const alignment = useSettings((s) => s.lyricsAlign);
  const centered = alignment === 'center';
  const right = alignment === 'right';
  const blurInactiveLyrics = useSettings((s) => s.blurInactiveLyrics);
  const blurEnabled = Platform.OS === 'android' && blurInactiveLyrics && !browsing && !picking;

  const onMeasure = useCallback((index: number, y: number, h: number) => {
    const previous = offsets.current[index];
    offsets.current[index] = { y, h };
    // The active row speaks once when it first appears, then again only if a
    // typography change actually moved or resized it. That recentres a line
    // immediately after the listener changes the font size without turning
    // every ordinary layout pass into another render.
    const changed = previous === undefined || previous.y !== y || previous.h !== h;
    if (changed) publishMeasurements();
    if (activeRef.current && index === currentRef.current && (placedFor.current !== index || changed)) {
      setPlaced((n) => n + 1);
    }
  }, [publishMeasurements]);

  // Each targetY change pushes the scroll from the UI thread.
  useAnimatedReaction(
    () => targetY.value,
    (y, prev) => {
      if (active && prev !== null && y !== prev) scrollTo(scrollRef, 0, y, false);
    },
  );

  // Tapping a line is an intentional seek: we cancel the auto-scroll pause
  // triggered by manual scroll (the user usually scrolled to reach this
  // line), so the focus recenters on the chosen line instantly.
  const onLineTap = useCallback(
    (sec: number) => {
      if (!activeRef.current) return;
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
      userScroll.current = false;
      setBrowsing(false);
      if (onLinePress) onLinePress(sec);
      else seekTo(sec);
    },
    [seekTo, onLinePress],
  );

  // Taps are detected with a separate gesture (not each line's onPress): the
  // gesture coexists with scroll and works even while auto-scroll is active.
  // The line is located by vertical position using actual measurements.
  const lineAt = useCallback(
    (yInView: number) => {
      const contentY = yInView + liveY.value;
      for (let i = 0; i < lines.length; i++) {
        const m = offsets.current[i];
        if (m && contentY >= m.y && contentY < m.y + m.h) return i;
      }
      return -1;
    },
    [lines, liveY],
  );

  const ownsSelection = useCallback(() => {
    const session = selectionSession.current;
    return !!session && session.key === selectionKey && session.ownsProfile()
      && currentSong(usePlayerStore.getState())?.id === session.key.shareId;
  }, [selectionKey]);
  const pickLine = useCallback((index: number, start: boolean) => {
    const session = selectionSession.current;
    if (!selectionKey || !session || !ownsSelection() || !lines[index]?.value.trim() || (!start && !session.picking)) return;
    session.picking = true;
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    userScroll.current = false;
    setBrowsing(false);
    cancelAnimation(targetY);
    setSelection((previous) => {
      const current = previous?.key === selectionKey ? previous.picked : undefined;
      if (!current && !start) return previous;
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return { key: selectionKey, picked: next };
    });
  }, [lines, selectionKey, ownsSelection, targetY]);
  const handleTap = useCallback((yInView: number) => {
    const index = lineAt(yInView);
    if (selectionSession.current?.picking) {
      pickLine(index, false);
      return;
    }
    if (!prefs.tapToSeek || (selectionKey && !ownsSelection())) return;
    const start = lines[index]?.start;
    if (start !== undefined) onLineTap(start / 1000);
  }, [lineAt, lines, onLineTap, ownsSelection, pickLine, selectionKey, prefs.tapToSeek]);
  const handleHold = useCallback((yInView: number) => {
    pickLine(lineAt(yInView), true);
  }, [lineAt, pickLine]);
  const selectLineLabel = t('Select');
  const sharePicked = useCallback(() => {
    if (!picked?.size || !ownsSelection()) return;
    const message = lyricsShareText(lines, picked, shareSong?.title, shareSong?.artist);
    if (!message) return;
    void Share.share({ message }).catch(() => toast(t("Couldn't complete the action")));
  }, [lines, ownsSelection, picked, shareSong, t, toast]);

  const tap = Gesture.Tap()
    .enabled(active && (prefs.tapToSeek || picking))
    .maxDuration(300)
    // eslint-disable-next-line react-hooks/refs -- RNGH invokes this after a native gesture; the callback reads the committed activity gate then.
    .onEnd((e, success) => {
      if (success) scheduleOnRN(handleTap, e.y);
    });
  const hold = Gesture.LongPress()
    .minDuration(450)
    .maxDistance(8)
    // eslint-disable-next-line react-hooks/refs -- The native long press dispatches after commit.
    .onStart((e) => scheduleOnRN(handleHold, e.y));
  const tapGesture = selectionKey ? Gesture.Exclusive(hold, tap) : tap;

  useLayoutEffect(() => {
    if (!active) {
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
      userScroll.current = false;
    }
    const measurement = active && !picking && !browsing && viewH > 0 && !userScroll.current ? offsets.current[current] : undefined;
    const destination = measurement === undefined ? undefined : Math.max(0, measurement.y - viewH * anchor);
    if (destination !== undefined) placedFor.current = current;
    scheduleOnUI(() => {
      'worklet';
      // Row focus and auto-scroll start from the same UI transaction. If a
      // measurement arrives later, scroll then without replaying the focus.
      const previous = rowFocus.get();
      if (previous.index !== current || previous.selecting !== picking || previous.active !== active) {
        rowFocus.set({ index: current, selecting: picking, active });
      }
      cancelAnimation(targetY);
      if (destination === undefined) return;
      targetY.set(liveY.get());
      targetY.set(withTiming(destination, {
        duration: motion.duration.scroll,
        easing: motion.easing.move,
        reduceMotion: motion.reduceMotion.essential,
      }));
    });
  }, [current, viewH, anchor, targetY, liveY, rowFocus, placed, active, picking, browsing]);

  useEffect(
    () => () => {
      cancelAnimation(targetY);
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
    },
    [targetY],
  );

  const fadeH = amll ? Math.min(64, viewH > 0 ? viewH * 0.18 : 64) : large ? 56 : 36;

  const lyrics = (
    <GestureDetector gesture={tapGesture}>
      <Animated.ScrollView
        ref={scrollRef}
        scrollEnabled={active}
        nestedScrollEnabled={nested}
        onLayout={(e) => {
          viewportHeight.set(e.nativeEvent.layout.height);
          setViewH(e.nativeEvent.layout.height);
        }}
        onScrollBeginDrag={() => {
          if (!activeRef.current || picking) return;
          userScroll.current = true;
          setBrowsing(true);
          cancelAnimation(targetY);
          if (resumeTimer.current) clearTimeout(resumeTimer.current);
        }}
        onScrollEndDrag={resumeFollow}
        onMomentumScrollEnd={resumeFollow}
        contentContainerStyle={[
          styles.content,
          amll && styles.amllContent,
          centered && styles.contentCentered,
          right && styles.contentRight,
          // Padding so the first/last line can rest at the anchor (center)
          // instead of being stuck at the top/bottom. Full screen only.
          (large || amll) && viewH > 0 ? { paddingTop: viewH * anchor, paddingBottom: viewH * (1 - anchor) } : null,
        ]}
        showsVerticalScrollIndicator={false}
      >
        {lines.map((line, i) => (
          <LyricRow
            key={i}
            index={i}
            text={line.value.trim() || '♪'}
            translation={line.translation}
            romanization={line.romanization}
            displayMode={displayMode}
            words={line.words}
            romanizationWords={showReading ? line.romanizationWords : undefined}
            warmWords={active && !picking && i === current + 1 && !!(line.words?.length || (showReading && line.romanizationWords?.length))}
            highlighted={!picking && i === current}
            rowFocus={rowFocus}
            selecting={picking}
            selected={picked?.has(i) === true}
            selectLineLabel={selectionKey && line.value.trim() ? selectLineLabel : undefined}
            onPick={selectionKey ? pickLine : undefined}
            active={active}
            past={current >= 0 && i < current}
            blurRadius={lyricBlurRadius(i, current, blurEnabled)}
            blurVisible={blurVisibility[i]}
            large={large}
            size={size}
            lineSpacing={lineSpacing}
            weight={weight}
            centered={centered}
            right={right}
            prefs={prefs}
            transition={transition}
            accent={accent}
            appearance={appearance}
            onMeasure={onMeasure}
          />
        ))}
      </Animated.ScrollView>
    </GestureDetector>
  );

  return (
    <View style={styles.wrap}>
      {mismatch && large && !picking && <Pressable accessibilityRole="button" disabled={!active} onPress={() => {
        if (!song || currentSong(usePlayerStore.getState())?.id !== song.id) return;
        useLyricToolTarget.getState().open(song);
        pushOnce('/settings/lyric-sources');
      }} style={styles.warning}>
        <Icon name="time-outline" size={17} color={ink} />
        <Text style={{color: ink, flexShrink:1}}>{t('Lyrics may belong to another version')}</Text>
        <Icon name="chevron-forward" size={15} color={ink} />
      </Pressable>}
      <TranslationAttribution provider={translated !== originalLines ? 'google-mlkit' : translationProvider} />
      {amll && Platform.OS !== 'web' ? (
        <MaskedView
          style={styles.wrap}
          androidRenderingMode="hardware"
          maskElement={(
            <View pointerEvents="none" style={styles.wrap}>
              <LinearGradient colors={['transparent', '#000000']} style={{ height: fadeH }} />
              <View style={styles.maskSolid} />
              <LinearGradient colors={['#000000', 'transparent']} style={{ height: fadeH }} />
            </View>
          )}
        >
          {lyrics}
        </MaskedView>
      ) : lyrics}
      {!amll && fadeColor && !picking ? (
        <>
          <LinearGradient
            pointerEvents="none"
            colors={[fadeColor, `${fadeColor}00`]}
            style={[styles.fade, { top: 0, height: fadeH }]}
          />
          <LinearGradient
            pointerEvents="none"
            colors={[`${fadeColor}00`, fadeColor]}
            style={[styles.fade, { bottom: 0, height: fadeH }]}
          />
        </>
      ) : null}
      {active && browsing && !picking && prefs.timeline &&
        <LyricTimeline rows={measuredRows} offset={liveY} height={viewH} lines={lines} seek={onLineTap} />}
      {!picking && !browsing && large && (prefs.sourceBadge || gap) && <View pointerEvents="none" style={styles.legend}>
        {prefs.sourceBadge && <LyricOrigin origin={origin} ink={ink} />}
        {active && gap && <InterludeDots gap={gap} ink={accent} />}
      </View>}
      {picking && (
        <View style={styles.selectionBar}>
          <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel={t('Cancel')}
            onPress={stopPicking} style={styles.selectionAction}>
            <Icon name="close" size={21} color={colors.text} />
          </Pressable>
          <Text accessibilityLiveRegion="polite" style={styles.selectionCount}>
            {t('{n} lyric lines selected', { n: picked.size })}
          </Text>
          <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel={t('Share')}
            accessibilityState={{ disabled: picked.size === 0 }} disabled={picked.size === 0}
            onPress={sharePicked} style={styles.selectionAction}>
            <Icon name="share-outline" size={21} color={picked.size ? colors.text : colors.textSecondary} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

interface LyricRowFocus {
  index: number;
  selecting: boolean;
  active: boolean;
}

function inactiveLyricOpacity(amll: boolean, past: boolean, selecting: boolean): number {
  'worklet';
  return selecting ? 0.76 : amll ? past ? 0.32 : 0.42 : past ? 0.36 : 0.46;
}

/** A lyric line with animated focus. */
const LyricRow = memo(({
  index,
  text,
  translation,
  romanization,
  displayMode,
  words,
  romanizationWords,
  warmWords,
  highlighted,
  rowFocus,
  selecting,
  selected,
  selectLineLabel,
  onPick,
  active = true,
  past,
  blurRadius,
  blurVisible,
  large,
  size,
  lineSpacing,
  weight,
  centered,
  right, prefs, transition, accent,
  appearance = 'default',
  onMeasure,
}: {
  index: number;
  text: string;
  translation?: string;
  romanization?: string;
  displayMode: LyricDisplayMode;
  words?: LyricWord[];
  romanizationWords?: LyricWord[];
  warmWords: boolean;
  highlighted: boolean;
  rowFocus: SharedValue<LyricRowFocus>;
  selecting: boolean;
  selected: boolean;
  selectLineLabel?: string;
  onPick?: (index: number, start: boolean) => void;
  active?: boolean;
  /** Lines before the current one: same colour as active, slightly dimmer. */
  past: boolean;
  /** Primuse-style depth blur; zero keeps the row's filter layer disabled. */
  blurRadius: number;
  /** Only actual viewport rows may keep an offscreen filter surface. */
  blurVisible: SharedValue<boolean>;
  large?: boolean;
  size: LyricsSize;
  lineSpacing: number;
  weight: LyricsWeight;
  centered: boolean;
  right: boolean;
  prefs: LyricAppearance;
  transition: LyricAppearance['motion'];
  accent: string;
  appearance?: 'default' | 'amll';
  onMeasure: (index: number, y: number, h: number) => void;
}) => {
  // Memoized, so the screen repainting is not enough to bring this one along.
  useTheme();
  const amll = appearance === 'amll';
  // Primuse's line takeover coordinates scale and opacity with auto-scroll.
  // Blur takes a gentler path because Android's filter is visually stronger
  // and a fast change reads as the completed line suddenly losing focus.
  const drift = useSharedValue(0);
  const focus = useSharedValue(highlighted ? 1 : 0);
  const dim = useSharedValue(highlighted ? 1 : inactiveLyricOpacity(amll, past, selecting));
  const blur = useSharedValue(blurRadius);
  const targetBlur = useSharedValue(blurRadius);
  useAnimatedReaction(
    () => {
      const state = rowFocus.get();
      const selected = !state.selecting && index === state.index;
      return {
        active: state.active,
        distance: transition === 'cascade' ? index - state.index : 0,
        focus: selected ? 1 : 0,
        opacity: selected ? 1 : inactiveLyricOpacity(amll, index < state.index, state.selecting),
      };
    },
    (next, previous) => {
      if (!next.active) {
        cancelAnimation(focus);
        cancelAnimation(drift);
        cancelAnimation(dim);
        return;
      }
      const timing = {
        duration: motion.duration.scroll,
        easing: motion.easing.move,
        reduceMotion: motion.reduceMotion.essential,
      };
      // Offset the nearest lines slightly behind the common scroll, on the UI
      // thread. Do not animate all rows of a transcript or cascade on a seek.
      if (previous?.active && next.distance !== previous.distance &&
          Math.abs(next.distance - previous.distance) === 1 && Math.abs(next.distance) <= 5 && blurVisible.get()) {
        const lag = Math.sign(previous.distance - next.distance) * Math.min(22, 5 + 4 * Math.abs(next.distance));
        drift.set(withSequence(
          withTiming(lag, { ...timing, duration: timing.duration * 0.32 }),
          withTiming(0, { ...timing, duration: timing.duration * 0.68 + 35 * Math.abs(next.distance) }),
        ));
      } else if (!previous?.active || next.distance !== previous.distance) drift.set(0);
      if (next.focus !== previous?.focus || !previous?.active) focus.set(withTiming(next.focus, timing));
      if (next.opacity !== previous?.opacity || !previous?.active) dim.set(withTiming(next.opacity, timing));
    },
  );
  useLayoutEffect(() => () => {
    cancelAnimation(focus);
    cancelAnimation(dim);
    cancelAnimation(drift);
  }, [focus, dim, drift]);
  useLayoutEffect(() => { targetBlur.set(blurRadius); }, [targetBlur, blurRadius]);
  useLayoutEffect(() => () => cancelAnimation(blur), [blur]);
  useAnimatedReaction(
    () => ({ radius: targetBlur.get(), visible: blurVisible.get() }),
    (next, previous) => {
      cancelAnimation(blur);
      if (!active) return;
      if (!next.visible || !previous?.visible) {
        // Invisible rows hold a scalar target, not an animating blur layer.
        // Overscan makes an entering row ready before its text is on screen.
        blur.set(next.radius);
      } else {
        blur.set(withTiming(next.radius, {
          duration: motion.duration.depth,
          easing: motion.easing.depth,
          reduceMotion: motion.reduceMotion.essential,
        }));
      }
    },
  );
  // The growth (8%) is compensated by the right margin of `content` so the
  // active line, scaling from the left, doesn't overflow the edge.
  const anim = useAnimatedStyle(() => ({
    opacity: dim.value,
    transform: [
      { translateY: transition === 'cascade' ? drift.value : 0 },
      { scale: 1 + focus.value * (amll ? 0.04 : 0.08) + (transition === 'pulse' ? 0.055 * Math.sin(focus.value * Math.PI) : 0) },
    ],
  }));
  // Avoid rebuilding native blur effects at every display tick. Only a
  // perceptible change invalidates the filter, leaving scale/opacity free to
  // follow the display clock. Preserve the authored radius at both endpoints.
  const blurStep = useDerivedValue(() => {
    if (!blurVisible.value) return 0;
    const radius = blur.value;
    return radius === targetBlur.value ? radius : Math.round(radius * 16) / 16;
  });
  const depth = useAnimatedStyle(() => ({
    filter: blurStep.value > 0.01 ? [{ blur: blurStep.value }] : [],
  }));
  const lineStyle = amll
    ? amllLyricsLineStyle(size, weight, lineSpacing)
    : lyricsLineStyle(large, size, weight, centered, lineSpacing);
  const flattened = StyleSheet.flatten<TextStyle>(lineStyle);
  const wordTextStyle = useMemo<TextStyle>(() => ({
    fontFamily: flattened.fontFamily,
    fontSize: flattened.fontSize,
    fontStyle: flattened.fontStyle,
    fontWeight: flattened.fontWeight,
    letterSpacing: flattened.letterSpacing,
    lineHeight: flattened.lineHeight,
  }), [flattened.fontFamily, flattened.fontSize, flattened.fontStyle, flattened.fontWeight,
    flattened.letterSpacing, flattened.lineHeight]);
  const paddingVertical = typeof flattened.paddingVertical === 'number'
    ? flattened.paddingVertical
    : 0;
  const reading = prefs.readingOnly && (displayMode === 'both' || displayMode === 'romanization') && !!romanization?.trim();
  const primary = reading ? romanization!.trim() : text;
  const primaryWords = reading ? romanizationWords : words;
  const companions = lyricCompanions({ value: primary, translation, romanization }, displayMode);
  const ink = amll ? '#FFFFFF' : colors.text;
  const primaryColor = highlighted ? accent : ink;
  const gradientEnd = highlighted && prefs.colorMode === 'gradient' ? prefs.gradientEnd : undefined;
  const textAlign = right ? 'right' : centered ? 'center' : 'left';
  const companionSize = companionFontSize(flattened.fontSize ?? 24, size, prefs.translationScale);
  const companionStyle = useMemo<TextStyle>(() => ({ fontSize: companionSize, lineHeight: Math.round(companionSize * 1.45),
    fontWeight: '400', textAlign }), [textAlign, companionSize]);

  return (
    <View
      style={selected ? (amll ? styles.selectedAmll : styles.selectedLyric) : undefined}
      accessible={!!selectLineLabel || undefined}
      accessibilityLabel={selectLineLabel ? text : undefined}
      accessibilityActions={selectLineLabel ? [{ name: 'selectLyric', label: selectLineLabel }] : undefined}
      onAccessibilityAction={selectLineLabel ? (event) => {
        if (event.nativeEvent.actionName === 'selectLyric') onPick?.(index, true);
      } : undefined}
      accessibilityState={selecting ? { selected } : undefined}
      onLayout={(e) => onMeasure(index, e.nativeEvent.layout.y, e.nativeEvent.layout.height)}
    >
      <Animated.View style={[centered ? styles.centerOrigin : right ? styles.rightOrigin : styles.leftOrigin, anim, depth]}>
        {primaryWords && primaryWords.length > 0 ? (
          <KaraokeWords
            words={primaryWords}
            right={right}
            gradientEnd={gradientEnd}
            highlighted={highlighted}
            warm={warmWords}
            active={active}
            centered={centered}
            textStyle={wordTextStyle}
            activeColor={primaryColor}
            inactiveColor={selecting ? (amll ? '#FFFFFF' : colors.text) : amll ? '#FFFFFF66' : `${colors.text}6B`}
            paddingVertical={paddingVertical}
          />
        ) : (
          gradientEnd ? <MaskedView accessible accessibilityLabel={primary} maskElement={
            <Text style={[lineStyle, {textAlign, color:'#000000'}]}><LyricFontText text={primary} /></Text>}>
            <LinearGradient colors={[primaryColor, gradientEnd]} start={{x:0,y:0.5}} end={{x:1,y:0.5}}>
              <Text accessible={false} style={[lineStyle, {textAlign, opacity:0}]}><LyricFontText text={primary} /></Text>
            </LinearGradient>
          </MaskedView> : <Text style={[lineStyle, {textAlign, color:primaryColor}]}><LyricFontText text={primary} /></Text>
        )}
        {companions.map((value, at) => {
          const paddingBottom = at === companions.length - 1 ? paddingVertical : 2;
          if (romanizationWords?.length && value === romanization?.trim()) {
            return <View key={at} style={{ paddingBottom }}>
              <KaraokeWords right={right} words={romanizationWords} highlighted={highlighted} warm={warmWords}
                active={active} centered={centered} textStyle={companionStyle} paddingVertical={0}
                activeColor={amll ? '#FFFFFF' : colors.text}
                inactiveColor={amll ? '#FFFFFF66' : `${colors.text}6B`} />
            </View>;
          }
          return <Text key={at} style={[companionStyle, { color: amll ? '#FFFFFFD9' : colors.textSecondary, paddingBottom }]}>
            <LyricFontText text={value} /></Text>;
        })}
      </Animated.View>
    </View>
  );
});
LyricRow.displayName = 'LyricRow';


/** Typography shared by the card and the full screen. */
export const lyricsStyles = themed((colors) => ({
  line: {
    color: colors.text,
    paddingVertical: spacing.xs,
  },
  lineLarge: { paddingVertical: spacing.sm },
  centered: { textAlign: 'center' },
}));

/**
 * The line style with the reader's size, weight and alignment on every lyrics
 * surface. Compact cards scale the chosen full-screen size proportionally.
 */
export function useLyricsLineStyle(large?: boolean) {
  const size = useSettings((s) => s.lyricsSize);
  const weight = useSettings((s) => s.lyricsWeight);
  const centered = useSettings((s) => s.lyricsAlign) === 'center';
  const lineSpacing = useSettings((s) => s.lyricsSpacing);
  return lyricsLineStyle(large, size, weight, centered, lineSpacing);
}

function lyricsLineStyle(
  large: boolean | undefined,
  size: LyricsSize,
  weight: LyricsWeight,
  centered: boolean,
  lineSpacing: number,
) {
  // The setting is expressed in full-screen points. Compact surfaces retain
  // the old 20:28 ratio, so the default is visually unchanged while every
  // other size still follows the listener's choice.
  const textSize = large
    ? size
    : Math.max(16, Math.round((size * 20) / LYRICS_SIZE_DEFAULT));
  const lineHeight = Math.round(textSize * (large ? 10 / 7 : 1.5) + lineSpacing * (large ? 1 : 0.75));
  return [
    lyricsStyles.line,
    large && lyricsStyles.lineLarge,
    { fontSize: textSize, lineHeight, fontWeight: weight },
    centered && lyricsStyles.centered,
  ];
}

function amllLyricsLineStyle(size: LyricsSize, weight: LyricsWeight, lineSpacing: number): TextStyle {
  // Retain relative size/weight choices while giving this full-player style
  // its own 34dp/semibold baseline. The other lyrics surfaces stay unchanged.
  const textSize = Math.round(size * 34 / LYRICS_SIZE_DEFAULT);
  return {
    color: '#FFFFFF',
    fontSize: textSize,
    lineHeight: Math.round(textSize * 1.25) + lineSpacing,
    fontWeight: weight === '500' ? '600' : weight,
    paddingVertical: Math.round(textSize * 0.35),
    textAlign: 'left',
  };
}

const CARD_BODY_H = 280;

const styles = themed((colors) => ({
  card: {
    borderRadius: radius.lg,
    marginTop: spacing.lg,
    // The player no longer has global horizontal padding (because of the
    // slider): the card supplies its own margin.
    marginHorizontal: spacing.lg,
    padding: spacing.lg,
  },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '500', marginBottom: spacing.sm },
  body: { height: CARD_BODY_H, overflow: 'hidden' },
  // Lyrics in place of the cover: box exactly the size of the cover.
  coverBox: { overflow: 'hidden', padding: spacing.lg },
  coverBody: { flex: 1, overflow: 'hidden' },
  coverStatus: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  coverEmpty: { color: colors.textSecondary, fontSize: fontSize.md, textAlign: 'center' },
  wrap: { flex: 1 },
  // Right margin so the active line (which grows 8% from the left) doesn't get
  // clipped against the edge.
  content: { paddingBottom: spacing.xl, paddingRight: '10%' },
  amllContent: { paddingRight: '5%' },
  maskSolid: { flex: 1, backgroundColor: '#000000' },
  leftOrigin: { transformOrigin: 'left center' },
  warning: { flexDirection:'row', gap:6, minHeight:44, alignItems:'center' },
  legend: { position:'absolute', left:0, right:0, bottom:0, flexDirection:'row', alignItems:'center', gap:12, minHeight:18 },
  rightOrigin: { transformOrigin:'right center' },
  contentRight: { paddingLeft:'10%', paddingRight:0 },
  centerOrigin: { transformOrigin: 'center center' },
  // Centred, the 8% growth spills to both sides, so the margin is split.
  contentCentered: { paddingRight: '5%', paddingLeft: '5%' },
  fade: { position: 'absolute', left: 0, right: 0 },
  selectedLyric: { borderRadius: radius.md, backgroundColor: `${colors.text}20` },
  selectedAmll: { borderRadius: radius.md, backgroundColor: '#FFFFFF28' },
  selectionBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    borderRadius: radius.pill, backgroundColor: colors.surface,
    paddingHorizontal: spacing.sm, marginVertical: spacing.xs,
  },
  selectionAction: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44 },
  selectionCount: { color: colors.text, fontWeight: '600', fontSize: fontSize.sm },
  expand: {
    position: 'absolute',
    right: spacing.md,
    bottom: spacing.md,
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
