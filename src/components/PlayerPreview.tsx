import { AudioQualityBadge } from '@/components/AudioQualityBadge';
import { LyricPreviewLines } from '@/components/LyricPreviewLines';
import { PlayerVinyl } from '@/components/PlayerVinyl';
import { playerLayoutFor, type PlayerLayoutKind } from '@/lib/playerControlLayout';
import { lyricArtworkTint } from '@/lib/lyricArtworkTint';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { useSharedValue } from 'react-native-reanimated';
import { SeekBarLook } from '@/components/SeekBarLook';
import { useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { COVER, songCoverUrl } from '@/api/data';
import { cachedCoverPath } from '@/components/Cover';
import Icon from '@/components/Icon';
import { useAccent } from '@/hooks/useAccent';
import { toneOf, useCoverTint } from '@/hooks/useDominantColor';
import { useRecentHomeSongs } from '@/hooks/useRecentHomeSongs';
import { useT } from '@/i18n';
import { PLAYER_ACTION_ICONS } from '@/lib/playerActionIcons';
import { useAuthStore } from '@/store/auth';
import { useSettings, type PlayerButtonKey } from '@/store/settings';
import { colors, radius, spacing, themed, useTheme } from '@/theme';

export type PlayerPreviewPage = 'player' | 'lyrics' | 'queue';

export const PLAYER_BUTTON_ICONS: Record<PlayerButtonKey, keyof typeof Icon.glyphMap> = {
  devices: 'laptop-outline',
  lyrics: 'mic-outline',
  speed: 'speedometer-outline',
  sleep: 'moon-outline',
  queue: 'layers-outline',
};
const SAMPLE_COLORS = ['#344D85', '#C75D69', '#241839'] as const;
function SampleLandscape() {
  return <LinearGradient colors={SAMPLE_COLORS} style={StyleSheet.absoluteFill}>
    <View style={styles.sun} />
    <View style={styles.horizon} />
    <View style={styles.hills} />
  </LinearGradient>;
}

// Key by the cached file so a late decode failure cannot hide the next cover.
function PreviewCover({ uri, fit = false }: { uri: string; fit?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <SampleLandscape />;
  return <Image source={{ uri }} recyclingKey={uri} style={StyleSheet.absoluteFill} contentFit={fit ? 'contain' : 'cover'}
    transition={0} autoplay={false} preferStatic onError={() => setFailed(true)} />;
}

export function SampleArt({ small, fit = false, uri, size }: { small?: boolean; fit?: boolean; uri?: string; size?: number }) {
  return (
    <View style={[styles.artBox, small && styles.artSmall, size !== undefined && { width: size, height: size }]}>
      {uri ? <PreviewCover key={uri} uri={uri} fit={fit} /> : <SampleLandscape />}
    </View>
  );
}

/** Preview settings without changing playback or asking the server for artwork. */
export function usePreviewMusic() {
  const { songs, owns } = useRecentHomeSongs(4);
  const recent = owns() ? songs : [];
  const song = recent[0];
  const covers = useMemo(() => songs.map((item) => songCoverUrl(item, COVER.card)), [songs]);
  const [localArt, setLocalArt] = useState<{ covers: typeof covers; owner: typeof owns; paths: (string | undefined)[] }>();
  useEffect(() => {
    let active = true;
    void Promise.all(covers.map((uri) => uri ? cachedCoverPath(uri).catch(() => undefined) : undefined)).then((paths) => {
      if (active && owns()) setLocalArt({ covers, owner: owns, paths });
    });
    return () => { active = false; };
  }, [covers, owns]);
  const images = localArt?.owner === owns && localArt.covers === covers && owns() ? localArt.paths : [];
  return { images, art: images[0], song, recent };
}

export function PlayerPreview({ page, width = 168, height = 246, kind }: {
  page: PlayerPreviewPage; width?: number; height?: number; kind?: PlayerLayoutKind;
}) {
  useTheme();
  const t = useT();
  const accent = useAccent();
  const { images, art, song, recent } = usePreviewMusic();
  const palette = useCoverTint(art);
  const presentation = useSettings(s => s.playerPresentation);
  const amll = !!kind || presentation === 'amll';
  const layout = playerLayoutFor(useSettings(s => s.playerLayout), kind ?? 'music');
  const artwork = useSettings(s => s.playerArtworkStyle);
  const vinyl = artwork !== 'cover';
  const spectrum = useSettings(s => s.playerSpectrum) && !vinyl && Platform.OS === 'android';
  const artworkPalette = useSettings((s) => s.playerArtworkPalette);
  const fullScreenArtwork = useSettings((s) => s.fullScreenArtwork) && page === 'player';
  const configured = useSettings((s) => page === 'lyrics' ? s.lyricsBackground : s.playerBackground);
  const background = page === 'lyrics' ? configured : amll ? 'cover' : artworkPalette ? 'color' : configured;
  const fit = useSettings((s) => s.fitCoverArt);
  const showVolume = useSettings((s) => s.showSystemVolume);
  const showOutput = useSettings((s) => s.showOutputDevice);
  const showDetails = useSettings((s) => s.showAlbumInfo);
  const canRate = useAuthStore(s => !!s.auth && s.auth.serverType !== 'jellyfin');
  const showRating = useSettings((s) => s.showRating) && canRate;
  const showQuality = useSettings((s) => s.showAudioQuality);
  const balanced = useSettings((s) => s.playerButtonsLayout) === 'spread';
  const buttons = useSettings((s) => s.playerButtons);
  const reverseOptions = useSettings((s) => s.swapPlayerButtons);
  const skip = useSettings((s) => s.seekButtonsSec);
  const keepOrder = useSettings((s) => s.queueKeepsOrder);
  const showPlayed = useSettings((s) => s.showPlayedInQueue || s.queueKeepsOrder);
  const onArtwork = fullScreenArtwork || background !== 'none';
  const ink = onArtwork ? '#FFFFFF' : colors.text;
  const muted = onArtwork ? '#FFFFFFA8' : colors.textSecondary;
  const tint = artworkPalette || amll ? palette.known ? toneOf(palette.color, 0.77, 0.66) : '#C9C6F4' : accent;
  const icon = (name: keyof typeof Icon.glyphMap, size: number, color = ink) => <Icon name={name} size={size} color={color} allowFontScaling={false} />;
  const track = (width: `${number}%`, color: string) => (
    <View style={styles.track}><View style={[styles.trackFill, { width, backgroundColor: color }]} /></View>
  );
  const look = useSettings((s) => s.seekBarStyle);
  const samplePosition = useSharedValue(0.38);
  const seek = look === 'default' ? track('38%', tint) : (
    <View style={{ height: 10, transform: [{ scaleY: 0.6 }] }}>
      <SeekBarLook look={look} share={samplePosition} color={tint} times={['1:15', '3:17']} preview />
    </View>
  );
  const typographyOptions = reverseOptions ? ['ellipsis-horizontal', 'heart-outline'] as const : ['heart-outline', 'ellipsis-horizontal'] as const;
  const lyrics = page === 'lyrics';
  const controls = lyrics && layout.lyrics ? layout.lyrics : layout.cover;
  // With no independent layout or controls, portrait lyrics keep only More.
  const header = lyrics && !layout.lyrics && !layout.showLyricBar ? null : controls.header;
  const artist = song ? song.artist ?? '' : t('Sample artist');
  const album = song ? song.album : t('Sample album');
  const subtitle = amll && layout.showAlbum ? [artist, album].filter(Boolean).join(' · ') : artist;
  const metadata = page !== 'queue' && (
    <View style={styles.titleRow}>
      {lyrics && <SampleArt small uri={art} />}
      <View style={styles.playerText}>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.title, { color: ink }]}>
          {song?.title ?? t('Sample track')}
        </Text>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.subtitle, { color: muted }]}>
          {subtitle}
        </Text>
        {!lyrics && !amll && showDetails && <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.subtitle, { color: muted }]}>
          {song ? [song.album, song.year].filter(Boolean).join(' · ') : t('Sample album')}
        </Text>}
      </View>
      {amll ? <>
        {header && icon(PLAYER_ACTION_ICONS[header], 13)}
        {icon('ellipsis-horizontal', 13)}
      </> : !lyrics && typographyOptions.map((name) => <Icon key={name} allowFontScaling={false} name={name} size={13} color={ink} />)}
    </View>
  );
  const quality = showQuality && song && <View style={styles.quality}><AudioQualityBadge song={song}
    color={muted} dark={onArtwork || ink === '#FFFFFF'} compact /></View>;
  const volume = showVolume && page === 'player' && track('66%', tint);
  const amllControls = amll && page !== 'queue' && (!lyrics || layout.showLyricBar) && (
    <>
      {seek}
      {quality}
      {!layout.volumeBelow && volume}
      <View style={styles.amllTransport}>
        <View style={styles.edge}>{controls.leading && icon(PLAYER_ACTION_ICONS[controls.leading], 13)}</View>
        {icon('play-skip-back', 16)}
        {icon(lyrics ? 'pause' : 'play', 23)}
        {icon('play-skip-forward', 16)}
        <View style={styles.edge}>{controls.trailing && icon(PLAYER_ACTION_ICONS[controls.trailing], 13)}</View>
      </View>
      {layout.volumeBelow && volume}
      {controls.bar.length > 0 && (
        <View style={styles.amllBar}>
          {controls.bar.map((action) => (
            <Icon key={action} allowFontScaling={false} name={PLAYER_ACTION_ICONS[action]} size={14}
              color={lyrics && action === 'lyrics' ? ink : muted} />
          ))}
        </View>
      )}
    </>
  );

  const scale = Math.min(width / 168, height / 246);
  const artSize = Math.max(62, Math.min(142, height / scale - 174));
  return (
    <View style={[styles.frame, { width, height }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <View style={[styles.phone, { width: width / scale, height: height / scale, transform: [{ scale }] }]}>
        {fullScreenArtwork ? <>
          {art ? <PreviewCover key={art} uri={art} /> : <SampleLandscape />}
          <LinearGradient colors={['#00000014', '#000000CD', '#000000EF']} locations={[0, .48, 1]} style={StyleSheet.absoluteFill} />
        </> : background === 'cover' ? (
          art ? <>
            <Image source={{ uri: art }} recyclingKey={art} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={22}
              transition={0} autoplay={false} preferStatic />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: '#1815239C' }]} />
          </> :
          <LinearGradient colors={SAMPLE_COLORS} locations={[0, 0.53, 1]} style={StyleSheet.absoluteFill} />
        ) : background === 'color' ? <View style={[StyleSheet.absoluteFill, styles.colorBackground,
          palette.known && { backgroundColor: toneOf(palette.color, 0.28, 0.59) }]} /> : null}

        {page === 'player' ? (
          <>
            <View style={styles.artSpace}>
              {vinyl ? <PlayerVinyl uri={art} size={artSize} colored={artwork === 'coloredVinyl'}
                tint={palette.known ? palette.color : '#986694'} playing={false} visible={false} />
                : !fullScreenArtwork && <SampleArt fit={fit} uri={art} size={artSize} />}
              {spectrum && <View style={styles.spectrum}>
                {[4, 10, 7, 13, 8, 4, 9, 5, 12, 6, 3].map((bar, i) => <View key={i} style={[styles.band, { height: bar }]} />)}
              </View>}
            </View>
            {metadata}
            {amll ? amllControls : <>
              {seek}
              <View style={styles.playbackRow}>
                {skip > 0 && <Text style={{ color: muted, fontSize: 8 }}>−{skip}</Text>}
                {icon('play-skip-back', 16)}
                {icon('play', 23, tint)}
                {icon('play-skip-forward', 16)}
                {skip > 0 && <Text style={{ color: muted, fontSize: 8 }}>+{skip}</Text>}
              </View>
              {volume}
              <View style={[styles.controls, balanced && styles.spread]}>
                {buttons.filter((button) => button.enabled).map((button) => (
                  <Icon key={button.key} allowFontScaling={false} name={PLAYER_BUTTON_ICONS[button.key]} size={14} color={muted} />
                ))}
              </View>
              {quality}
              {(showOutput || showRating) && (
                <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.subtitle, styles.center, { color: muted }]}>
                  {[showOutput && t('Devices'), showRating && '★★★★☆'].filter(Boolean).join(' · ')}
                </Text>
              )}
            </>}
          </>
        ) : page === 'lyrics' ? (
          <>
            {metadata}
            <LyricPreviewLines ink={ink} amll={amll}
              artworkTint={lyricArtworkTint(palette.known ? palette.color : '#BC6788', onArtwork || ink === '#FFFFFF')} />
            {amll ? amllControls : <>
              {seek}
              <View style={styles.playbackRow}>
                {icon('play-skip-back', 14)}{icon('pause', 21, tint)}{icon('play-skip-forward', 14)}
              </View>
            </>}
          </>
        ) : (
          <>
            <Text style={[styles.title, { color: ink }]}>{t('Queue')}</Text>
            <View style={styles.queue}>
              {(showPlayed ? [0, 1, 2, 3] : [1, 2, 3]).map((n) => {
                const index = n === 0 ? 1 : n === 1 ? 0 : n;
                const item = recent[index];
                return (
                <View key={n} style={styles.queueItem}>
                  <SampleArt small uri={images[index]} />
                  <View style={styles.playerText}>
                    <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.title, { color: n === 1 ? tint : n === 0 && !keepOrder ? muted : ink }]}>{item?.title ?? `${t('Sample track')} ${n + 1}`}</Text>
                    <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={[styles.subtitle, { color: muted }]}>{item ? item.artist ?? '' : t('Sample artist')}</Text>
                  </View>
                  {icon(n === 1 ? 'volume-medium' : 'reorder-two', 12, muted)}
                </View>
                );
              })}
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = themed((colors) => ({
  frame: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  phone: {
    flexShrink: 0, gap: 5, padding: 10, overflow: 'hidden', justifyContent: 'center',
    borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border, backgroundColor: colors.background,
  },
  colorBackground: { backgroundColor: '#524165' },
  artSpace: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  sun: { position: 'absolute', width: '38%', aspectRatio: 1, top: '16%', left: '31%', borderRadius: 100, backgroundColor: '#FFDCA3' },
  horizon: { position: 'absolute', width: '150%', height: '70%', top: '51%', left: '-20%', backgroundColor: '#823F66', transform: [{ rotate: '18deg' }] },
  hills: { position: 'absolute', width: '150%', height: '70%', top: '60%', left: '-20%', backgroundColor: '#342956', transform: [{ rotate: '-23deg' }] },
  quality: { alignItems: 'center', height: 13, transform: [{ scale: .78 }] },
  spectrum: { position: 'absolute', bottom: 4, padding: 3, borderRadius: 6, flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#0008' },
  band: { width: 2, borderRadius: 1, backgroundColor: '#FFF' },
  artBox: {
    width: 62, height: 62, alignSelf: 'center', borderRadius: 7, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  },
  artSmall: { width: 27, height: 27, borderRadius: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  playerText: { flex: 1 },
  title: { fontSize: 11, fontWeight: '700' },
  subtitle: { fontSize: 9, fontWeight: '500' },
  center: { textAlign: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: '#A3A1B570', overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 2 },
  playbackRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  amllTransport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  edge: { width: 14, alignItems: 'center' },
  amllBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingTop: 2 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingTop: 2 },
  spread: { justifyContent: 'space-between', gap: 0 },
  queue: { gap: 8, marginTop: spacing.xs },
  queueItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
}));
