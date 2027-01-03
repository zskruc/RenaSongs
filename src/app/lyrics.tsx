/**
 * Full-screen lyrics page (expanded from the player card), Spotify-style:
 * background from the cover's dominant color, karaoke with tap-line-to-seek
 * and basic controls (progress and play/pause) at the bottom.
 */
import Icon from '@/components/Icon';
import { GlassPressable } from '@/components/glass';
import MaskedView from '@react-native-masked-view/masked-view';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { buildPlayerPalette } from '@/lib/playerPalette';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CACHED_COVER, COVER, songCoverUrl } from '@/api/data';
import { useRouteImageLease } from '@/components/RouteImageResources';
import { SyncedLyricsView, useLyricsLineStyle } from '@/components/LyricsCard';
import { PlainLyrics } from '@/components/PlainLyrics';
import { useLyricToolTarget } from '@/store/lyricToolTarget';
import { SeekBar } from '@/components/SeekBar';
import { cachedCoverBrightness, useCoverTint } from '@/hooks/useDominantColor';
import { coverContrastWash } from '@/lib/coverContrast';
import { usePlaybackLyrics } from '@/hooks/usePlaybackLyrics';
import { useT } from '@/i18n';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { colors, fontSize, radius, spacing, themed, useTheme, useThemeMode } from '@/theme';
import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';

export default function LyricsScreen() {
  const imageLease = useRouteImageLease();
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const router = useRouter();
  const focused = useIsFocused();
  const t = useT();
  const { width } = useScreenSize();
  const song = usePlayerStore(currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const toggle = usePlayerStore((s) => s.toggle);
  const previous = usePlayerStore((s) => s.previous);
  const next = usePlayerStore((s) => s.next);
  const { data, isLoading, origin, mismatch } = usePlaybackLyrics(song ?? undefined, focused && imageLease.active);
  const plainLineStyle = useLyricsLineStyle(true);
  const background = useSettings((s) => s.lyricsBackground);
  const cover = song ? songCoverUrl(song, COVER.card) : undefined;
  // The existing extraction also supplies the playback track in every
  // background mode; the full player and lyrics use the same tonal role.
  const coverTint = useCoverTint(cover);
  const [lastDominant, setLastDominant] = useState(coverTint.color);
  if (coverTint.known && coverTint.color !== lastDominant) setLastDominant(coverTint.color);
  const dominant = coverTint.known ? coverTint.color : lastDominant;
  const lightMode = useThemeMode() === 'light';
  const coverMode = background === 'cover' && !!cover;
  const trackTint = useMemo(() => {
    const readable = cover && !cover.startsWith(CACHED_COVER) && coverTint.known
      && coverTint.color !== colors.surfaceHighlight;
    return (readable ? buildPlayerPalette(coverTint.color, !lightMode)?.accent : null)
      ?? (lightMode ? '#424242' : '#E5E5E5');
  }, [cover, coverTint.known, coverTint.color, lightMode]);
  const bg = background === 'color' ? dominant : colors.background;
  // A solid-colour overlay cannot fade into artwork without painting a visible
  // band over it. Cover mode instead masks the lyrics themselves below, so the
  // real blurred artwork remains continuous behind the soft top edge.
  const fadeColor = background === 'cover' ? undefined : bg;
  const duration = durationSec || song?.duration || 0;
  const insets = useSafeAreaInsets();
  // Inside a full-screen modal iOS reports no top inset, and the close
  // button would sit against the edge.
  const topPad = insets.top > 0 ? insets.top : 12;
  const lyricsContent = (
    <View style={[styles.bodyContent, { paddingHorizontal: centredPadding(width, spacing.xl) }]}>
      {isLoading ? (
        <ActivityIndicator style={{ marginTop: spacing.xxl }} color={colors.text} />
      ) : data?.synced ? (
        <SyncedLyricsView origin={origin} mismatch={mismatch} translationProvider={data.translationProvider} lines={data.lines} large fadeColor={fadeColor}
          active={imageLease.active} shareSong={focused ? song : null} />
      ) : data ? (
        <ScrollView contentContainerStyle={styles.plainContent} showsVerticalScrollIndicator={false}>
          <PlainLyrics active={focused && imageLease.active} style={plainLineStyle} lyrics={data} selectable={focused} />
        </ScrollView>
      ) : (
        <Text style={[styles.empty, coverMode && styles.coverInk]}>{t('No lyrics available for this song.')}</Text>
      )}
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      {imageLease.active && background === 'cover' && cover ? (
        <>
          {/* Same as the player: no `recyclingKey`, or the change of song
              blanks this to black before the next cover arrives. */}
          <Image
            source={{ uri: cover }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            blurRadius={60}
            transition={600}
            autoplay={false}
            preferStatic
          />
          {/* Same wash as the player: blur alone doesn't guarantee the lyrics
              stay readable over a bright cover, and which way it washes
              follows the appearance. */}
          <View style={[styles.coverScrim, { backgroundColor: coverContrastWash(cachedCoverBrightness(cover), lightMode, colors.coverWash) }]} />
        </>
      ) : null}
      <View style={[styles.safe, { paddingTop: topPad, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <GlassPressable hitSlop={12} accessibilityRole="button" accessibilityLabel={t('Close')} onPress={() => router.back()}>
          <Icon name="close" size={26} color={colors.text} />
        </GlassPressable>
        <View style={styles.titleBox}>
          <Text style={styles.title} numberOfLines={1}>
            {song?.title ?? t('Lyrics')}
          </Text>
          {song?.artist ? (
            <Text style={[styles.artist, coverMode && styles.coverInk]} numberOfLines={1}>
              {song.artist}
            </Text>
          ) : null}
        </View>
        <GlassPressable hitSlop={12} disabled={!song || !!song.url} accessibilityRole="button" accessibilityLabel={t('Lyric sources')}
          onPress={() => { if (song && !song.url) { useLyricToolTarget.getState().open(song); router.push('/settings/lyric-sources'); } }}>
          <Icon name="options-outline" size={24} color={colors.text} />
        </GlassPressable>
      </View>

      {/* Lyrics are a column of text: across a tablet a line runs the whole
          width and the eye loses the next one on the way back (#131). Cover
          mode fades the content's alpha rather than painting over the art. */}
      {coverMode && data && !isLoading ? (
        <MaskedView
          style={styles.body}
          maskElement={(
            <View style={styles.lyricsMask}>
              <LinearGradient
                colors={['transparent', '#000']}
                style={styles.lyricsMaskFade}
              />
              <View style={styles.lyricsMaskSolid} />
            </View>
          )}
        >
          {lyricsContent}
        </MaskedView>
      ) : (
        <View style={styles.body}>{lyricsContent}</View>
      )}

      <View style={styles.controls}>
        <SeekBar duration={duration} tint={trackTint} />
        <View style={styles.buttons}>
          <GlassPressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('Previous')}
            onPress={previous}
          >
            <Icon name="play-skip-back" size={32} color={colors.text} />
          </GlassPressable>
          <GlassPressable
            variant="prominent" tint={colors.text} style={styles.playButton}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? t('Pause') : t('Play')}
            onPress={toggle}
          >
            <Icon
              name={isPlaying ? 'pause' : 'play'}
              size={30}
              color={colors.onInverse}
            />
          </GlassPressable>
          <GlassPressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('Next')}
            onPress={next}
          >
            <Icon name="play-skip-forward" size={32} color={colors.text} />
          </GlassPressable>
        </View>
      </View>
      </View>
    </View>
  );
}

const styles = themed((colors) => ({
  root: { flex: 1, backgroundColor: colors.background },
  safe: { flex: 1 },
  coverScrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.coverWash },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  titleBox: { flex: 1, alignItems: 'center' },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  artist: { color: colors.textSecondary, fontSize: fontSize.xs },
  coverInk: { color: colors.text },
  body: { flex: 1 },
  bodyContent: { flex: 1 },
  lyricsMask: { flex: 1 },
  lyricsMaskFade: { height: 72 },
  lyricsMaskSolid: { flex: 1, backgroundColor: '#000' },
  plainContent: { paddingVertical: spacing.lg, paddingBottom: spacing.xxl },
  empty: {
    color: colors.textSecondary,
    fontSize: fontSize.md,
    textAlign: 'center',
    marginTop: spacing.xxl,
    paddingHorizontal: spacing.xl,
  },
  controls: { paddingHorizontal: spacing.xl, paddingBottom: spacing.md },
  buttons: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxl,
    marginTop: spacing.sm,
  },
  playButton: {
    width: 60,
    height: 60,
    borderRadius: radius.pill,
    backgroundColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
