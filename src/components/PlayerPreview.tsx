import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { useAccent } from '@/hooks/useAccent';
import { useT } from '@/i18n';
import { LYRICS_SIZE_DEFAULT, useSettings, type PlayerButtonKey } from '@/store/settings';
import { colors, radius, spacing, themed, useTheme } from '@/theme';

export type PlayerPreviewPage = 'player' | 'lyrics' | 'queue';

const ICONS: Record<PlayerButtonKey, keyof typeof Icon.glyphMap> = {
  devices: 'laptop-outline',
  lyrics: 'mic-outline',
  speed: 'speedometer-outline',
  sleep: 'moon-outline',
  queue: 'layers-outline',
};
const SAMPLE_COLORS = ['#455F8D', '#704A70', '#221C35'] as const;

function SampleArt({ small, fit = false }: { small?: boolean; fit?: boolean }) {
  return (
    <View style={[styles.artBox, small && styles.artSmall, fit && styles.artFitted]}>
      <LinearGradient colors={SAMPLE_COLORS} style={StyleSheet.absoluteFill} />
      <Icon name="musical-notes" size={small ? 12 : 28} color="#FFFFFFC0" />
    </View>
  );
}

/** A static sample using saved preferences, independent of the active player and media library. */
export function PlayerPreview({ page }: { page: PlayerPreviewPage }) {
  useTheme();
  const t = useT();
  const accent = useAccent();
  const amll = useSettings((s) => s.playerPresentation) === 'amll';
  const artworkPalette = useSettings((s) => s.playerArtworkPalette);
  const background = useSettings((s) => page === 'lyrics' ? s.lyricsBackground : s.playerBackground);
  const fit = useSettings((s) => s.fitCoverArt);
  const showVolume = useSettings((s) => s.showSystemVolume);
  const showOutput = useSettings((s) => s.showOutputDevice);
  const showDetails = useSettings((s) => s.showAlbumInfo);
  const showRating = useSettings((s) => s.showRating);
  const showQuality = useSettings((s) => s.showAudioQuality);
  const balanced = useSettings((s) => s.playerButtonsLayout) === 'spread';
  const buttons = useSettings((s) => s.playerButtons);
  const reverseOptions = useSettings((s) => s.swapPlayerButtons);
  const skip = useSettings((s) => s.seekButtonsSec);
  const size = useSettings((s) => s.lyricsSize);
  const lyricsWeight = useSettings((s) => s.lyricsWeight);
  const centerLyrics = useSettings((s) => s.lyricsAlign) === 'center' && !amll;
  const blurLyrics = useSettings((s) => s.blurInactiveLyrics);
  const showPlayed = useSettings((s) => s.showPlayedInQueue);
  const onArtwork = background !== 'none' || amll;
  const ink = onArtwork ? '#FFFFFF' : colors.text;
  const muted = onArtwork ? '#FFFFFFA8' : colors.textSecondary;
  const tint = artworkPalette || amll ? '#C9C6F4' : accent;
  const icon = (name: keyof typeof Icon.glyphMap, size: number, color = ink) => <Icon name={name} size={size} color={color} />;
  const track = (width: `${number}%`, color: string) => (
    <View style={styles.track}><View style={[styles.trackFill, { width, backgroundColor: color }]} /></View>
  );
  const typographyOptions = reverseOptions ? ['ellipsis-horizontal', 'heart-outline'] as const : ['heart-outline', 'ellipsis-horizontal'] as const;
  const lyricFontSize = Math.round((amll ? 15 : 13) * size / LYRICS_SIZE_DEFAULT);

  return (
    <View style={styles.phone} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      {background === 'cover' || amll && background !== 'color' ? (
        <LinearGradient colors={SAMPLE_COLORS} locations={[0, 0.53, 1]} style={StyleSheet.absoluteFill} />
      ) : background === 'color' ? <View style={[StyleSheet.absoluteFill, styles.colorBackground]} /> : null}

      {page === 'player' ? (
        <>
          <SampleArt fit={fit} />
          <View style={styles.titleRow}>
            <View style={styles.playerText}>
              <Text numberOfLines={1} style={[styles.title, { color: ink }]}>{t('Sample track')}</Text>
              <Text numberOfLines={1} style={[styles.subtitle, { color: muted }]}>{t('Sample artist')}</Text>
              {showDetails && <Text numberOfLines={1} style={[styles.subtitle, { color: muted }]}>{t('Sample album')} · 2026</Text>}
            </View>
            {typographyOptions.map((name) => <Icon key={name} name={name} size={13} color={ink} />)}
          </View>
          {track('38%', tint)}
          <View style={styles.playbackRow}>
            {skip > 0 && <Text style={{ color: muted, fontSize: 8 }}>−{skip}</Text>}
            {icon('play-skip-back', 16)}
            {icon('play', 23, tint)}
            {icon('play-skip-forward', 16)}
            {skip > 0 && <Text style={{ color: muted, fontSize: 8 }}>+{skip}</Text>}
          </View>
          {showVolume && track('66%', tint)}
          <View style={[styles.controls, balanced && !amll && styles.spread]}>
            {amll ? (
              <>
                {icon('mic-outline', 14, muted)}
                {icon('laptop-outline', 14, muted)}
                {icon('list-outline', 14, muted)}
              </>
            ) : buttons.filter((button) => button.enabled).map((button) => (
              <Icon key={button.key} name={ICONS[button.key]} size={14} color={muted} />
            ))}
          </View>
          {(showOutput || showQuality || showRating) && (
            <Text numberOfLines={1} style={[styles.subtitle, styles.center, { color: muted }]}>
              {[showOutput && t('Devices'), showQuality && 'FLAC · 48 kHz', showRating && '★★★★☆'].filter(Boolean).join(' · ')}
            </Text>
          )}
        </>
      ) : page === 'lyrics' ? (
        <>
          <View style={styles.titleRow}>
            <SampleArt small />
            <View style={styles.playerText}>
              <Text numberOfLines={1} style={[styles.title, { color: ink }]}>{t('Sample track')}</Text>
              <Text numberOfLines={1} style={[styles.subtitle, { color: muted }]}>{t('Sample artist')}</Text>
            </View>
          </View>
          <View style={styles.lyrics}>
            {[1, 2, 3, 4].map((n) => (
              <Text key={n} numberOfLines={1} style={{
                color: ink, opacity: n === 2 ? 1 : blurLyrics ? 0.35 : 0.58,
                fontSize: lyricFontSize, fontWeight: amll && lyricsWeight === '500' ? '600' : lyricsWeight,
                textAlign: centerLyrics ? 'center' : 'left',
              }}>{t('Sample lyric line {n}', { n })}</Text>
            ))}
          </View>
          {track('38%', tint)}
          <View style={styles.playbackRow}>
            {icon('play-skip-back', 14)}{icon('pause', 21, tint)}{icon('play-skip-forward', 14)}
          </View>
        </>
      ) : (
        <>
          <Text style={[styles.title, { color: ink }]}>{t('Queue')}</Text>
          <View style={styles.queue}>
            {(showPlayed ? [0, 1, 2, 3] : [1, 2, 3]).map((n) => (
              <View key={n} style={styles.queueItem}>
                <SampleArt small />
                <View style={styles.playerText}>
                  <Text numberOfLines={1} style={[styles.title, { color: n === 1 ? tint : n === 0 ? muted : ink }]}>{t('Sample track')} {n + 1}</Text>
                  <Text numberOfLines={1} style={[styles.subtitle, { color: muted }]}>{t('Sample artist')}</Text>
                </View>
                {icon(n === 1 ? 'volume-medium' : 'reorder-two', 12, muted)}
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}

const styles = themed((colors) => ({
  phone: {
    width: 168, height: 226, gap: 6, padding: 10, overflow: 'hidden',
    borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border, backgroundColor: colors.background,
  },
  colorBackground: { backgroundColor: '#524165' },
  artBox: {
    width: 62, height: 62, alignSelf: 'center', borderRadius: 7, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  artSmall: { width: 27, height: 27, borderRadius: 4 },
  artFitted: { width: 52 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  playerText: { flex: 1 },
  title: { fontSize: 11, fontWeight: '700' },
  subtitle: { fontSize: 9, fontWeight: '500' },
  center: { textAlign: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: '#A3A1B570', overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 2 },
  playbackRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingTop: 2 },
  spread: { justifyContent: 'space-between', gap: 0 },
  lyrics: { flex: 1, justifyContent: 'center', gap: 7 },
  queue: { gap: 8, marginTop: spacing.xs },
  queueItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
}));
