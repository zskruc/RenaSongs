import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import Icon from '@/components/Icon';
import { SampleArt, usePreviewMusic } from '@/components/PlayerPreview';
import { PlayerVinyl } from '@/components/PlayerVinyl';
import { toneOf, useCoverTint } from '@/hooks/useDominantColor';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';
import { useT } from '@/i18n';
import { type PlayerArtworkStyle, type ScreenBackground, useSettings } from '@/store/settings';
import { themed, useTheme } from '@/theme';

const artwork = [
  ['cover', 'Album cover'], ['vinyl', 'Black vinyl'], ['coloredVinyl', 'Colored vinyl'],
] as const;
const full = ['full', 'Full-screen artwork'] as const;
const standard = [['amll', 'AMLL background'], full] as const;
const backgrounds = [['none', 'Plain'], ['color', 'Cover color'], ['cover', 'Blurred cover'], full] as const;
type Backdrop = ScreenBackground | 'full' | 'amll';

function Scene({ effect, uri, tint, width }: { effect: Backdrop; uri?: string; tint: string; width: number }) {
  const theme = useTheme();
  const plain = effect === 'none';
  const ink = plain ? theme.text : '#FFFFFF';
  const shade = toneOf(tint, .23, .62);
  const light = toneOf(tint, .57, .78);
  return <>
    {effect === 'full' ? <>
      <View style={styles.crop}><SampleArt uri={uri} size={Math.max(96, width)} /></View>
      <LinearGradient colors={['#00000004', '#000000A0']} style={StyleSheet.absoluteFill} />
    </> : !plain && <>
      <LinearGradient colors={effect === 'amll' ? [light, shade, '#704b78'] :
        effect === 'cover' ? ['#515F98', light, shade] : [light, shade]}
        start={{ x: effect === 'color' ? .5 : 0, y: 0 }} end={{ x: .5, y: 1 }} style={StyleSheet.absoluteFill} />
      {effect === 'cover' && uri && <Image source={{ uri }} recyclingKey={uri} style={StyleSheet.absoluteFill}
        contentFit="cover" transition={0} blurRadius={12} preferStatic autoplay={false} />}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: '#00000035' }]} />
    </>}
    <View style={styles.controls}>
      {effect !== 'full' && <SampleArt uri={uri} size={38} />}
      <View style={[styles.progress, { backgroundColor: ink + '52' }]}>
        <View style={[styles.elapsed, { backgroundColor: ink }]} />
      </View>
      <View style={styles.transport}>
        {(['play-skip-back', 'play', 'play-skip-forward'] as const).map(name =>
          <Icon key={name} name={name} color={ink} size={name === 'play' ? 14 : 10} allowFontScaling={false} />)}
      </View>
    </View>
  </>;
}

/** Visual shortcuts to the existing preferences. Full artwork can sit behind
 * a record in either player, so artwork and background stay independent. */
export function PlayerEffectChoices({ kind }: { kind: 'artwork' | 'background' }) {
  const t = useT(), theme = useTheme();
  const { art } = usePreviewMusic();
  const palette = useCoverTint(art);
  const tint = palette.known ? palette.color : '#845A91';
  const amll = useSettings(s => s.playerPresentation === 'amll');
  const style = useSettings(s => s.playerArtworkStyle);
  const fill = useSettings(s => s.fullScreenArtwork);
  const colors = useSettings(s => s.playerArtworkPalette);
  const background = useSettings(s => s.playerBackground);
  const [width, setWidth] = useState(0);
  const [spinning, setSpinning] = useState<PlayerArtworkStyle>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useForegroundEffect(useCallback(() => () => {
    clearTimeout(timer.current);
    setSpinning(undefined);
  }, []));
  const isArt = kind === 'artwork';
  const selected = isArt ? style : fill ? 'full' : amll ? 'amll' : colors ? 'color' : background;
  const options = isArt ? artwork : amll ? standard : backgrounds;
  const columns = isArt ? 3 : options.length === 4 && width >= 510 ? 4 : 2;
  const cardWidth = Math.floor((width - (columns - 1) * 8) / columns);
  const size = Math.max(36, Math.min(78, cardWidth - 18));

  function chooseArt(value: PlayerArtworkStyle) {
    if (value !== style) useSettings.getState().setPlayerArtworkStyle(value);
    clearTimeout(timer.current);
    setSpinning(value === 'cover' ? undefined : value);
    // Two turns at 33⅓ rpm. No repeating animation while scrolling past.
    if (value !== 'cover') timer.current = setTimeout(() => setSpinning(undefined), 3600);
  }
  function chooseBackground(value: Backdrop) {
    if (value === selected) return;
    const settings = useSettings.getState();
    if (value === 'full') return settings.setFullScreenArtwork(true);
    if (fill) settings.setFullScreenArtwork(false);
    if (value === 'amll') return;
    if (colors && value !== 'color') settings.setPlayerArtworkPalette(false);
    if (value !== background) settings.setPlayerBackground(value);
  }

  return <View style={styles.section}>
    <View style={styles.row} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {cardWidth > 0 && options.map(([value, label]) => {
        const checked = value === selected;
        const vinyl = value === 'vinyl' || value === 'coloredVinyl';
        const playing = checked && spinning === value;
        return <Pressable key={value} accessibilityRole="radio" accessibilityLabel={t(label)}
          accessibilityState={{ checked, selected: checked }}
          onPress={() => {
            if (vinyl || (isArt && value === 'cover')) chooseArt(value);
            else chooseBackground(value);
          }}
          style={({ pressed }) => [styles.card, { width: cardWidth }, checked && styles.selected, pressed && styles.pressed]}>
          <View style={styles.image} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {vinyl ? <PlayerVinyl uri={art} size={size} colored={value === 'coloredVinyl'} tint={tint}
              visible={playing} playing={playing} /> : isArt ? <SampleArt size={size} uri={art} />
              : <Scene effect={value} uri={art} tint={tint} width={cardWidth} />}
            <View style={styles.badge}>
              <Icon name={checked ? 'checkmark-circle' : 'ellipse-outline'} size={18}
                color={checked ? theme.accent : theme.textSecondary} allowFontScaling={false} />
            </View>
          </View>
          <Text style={[styles.label, checked && styles.active]}>{t(label)}</Text>
        </Pressable>;
      })}
    </View>
    {!isArt && !amll && colors && <Text style={styles.note}>{t('Choosing Plain or Blurred cover turns off the artwork palette.')}</Text>}
  </View>;
}

const styles = themed(c => ({
  section: { margin: 12, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { padding: 5, gap: 6, borderRadius: 16, borderWidth: 1.5, borderColor: c.text + '10', backgroundColor: c.surfaceHighlight },
  selected: { borderColor: c.accent, backgroundColor: c.accent + '10' },
  pressed: { opacity: .72 },
  image: { height: 88, borderRadius: 11, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: c.background },
  badge: { position: 'absolute', top: 3, right: 3, backgroundColor: c.surface, borderRadius: 11, padding: 1 },
  crop: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  controls: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 7, gap: 7 },
  progress: { width: '68%', maxWidth: 108, borderRadius: 2, height: 2 },
  elapsed: { height: 2, borderRadius: 2, width: '38%' },
  transport: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 12, textAlign: 'center', fontWeight: '500', color: c.text, paddingBottom: 3 },
  active: { fontWeight: '700', color: c.accent },
  note: { fontSize: 13, color: c.textSecondary },
}));
