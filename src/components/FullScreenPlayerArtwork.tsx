import { requireOptionalNativeModule } from 'expo';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';

import { CACHED_COVER } from '@/api/data';
import { useRedrawOnReturn } from '@/components/Cover';
import { useRouteImageLease } from '@/components/RouteImageResources';
import { playerArtworkCrop, type PlayerArtworkFocus } from '@/lib/fullScreenArtworkCrop';
import { useAuthStore } from '@/store/auth';
import { resolveArtworkLocalUri } from '../../modules/amll-background/artworkSource';

const native = Platform.OS === 'android'
  ? requireOptionalNativeModule<{ readPlayerArtworkFocus?: (uri: string) => Promise<PlayerArtworkFocus | null> }>('ResonusAmllBackground')
  : null;
const DARK = ['#0000008F', '#00000012', '#000000C7', '#000000F0'] as const;
const LIGHT = ['#FFFFFFA8', '#FFFFFF06', '#FFFFFFE8', '#FFFFFFF7'] as const;
const LYRICS = ['#000000C9', '#000000AD', '#000000CC', '#000000F0'] as const;
const LIGHT_LYRICS = ['#FFFFFFD9', '#FFFFFFBC', '#FFFFFFEC', '#FFFFFFF7'] as const;
const DARK_RIGHT = ['#00000000', '#000000B8', '#000000D9'] as const;
const LIGHT_RIGHT = ['#FFFFFF00', '#FFFFFFCB', '#FFFFFFE8'] as const;

/** One still image, analysed once per art request and clipped with the rest of the player. */
export const FullScreenPlayerArtwork = memo(function FullScreenPlayerArtwork({ uri, light = false, lyrics = false, rightControls = false, onPaint }: {
  uri?: string; light?: boolean; lyrics?: boolean; rightControls?: boolean; onPaint?: (uri: string, visible: boolean) => void;
}) {
  const active = useRouteImageLease().active;
  const offline = useAuthStore((s) => s.offline);
  const { width, height } = useWindowDimensions();
  const [asset, setAsset] = useState<{ owner: string; source?: string; focus: PlayerArtworkFocus | null }>();
  const [painted, setPainted] = useState<typeof asset>();
  const ref = useRef<Image>(null);

  useEffect(() => {
    if (!uri || !active) return;
    let owned = true;
    const cacheOnly = uri.startsWith(CACHED_COVER);
    const load = async () => {
      const local = await resolveArtworkLocalUri(uri, CACHED_COVER, {
        cachePath: Image.getCachePathAsync,
        prefetch: (url) => Image.prefetch(url, 'disk'),
        allowNetwork: () => owned && !useAuthStore.getState().offline,
      }, { quality: 'exact' });
      if (!owned) return;
      const focus = local ? await native?.readPlayerArtworkFocus?.(local).catch(() => null) : null;
      const source = local ?? (!cacheOnly && !useAuthStore.getState().offline ? uri : undefined);
      if (owned) setAsset({ owner: uri, source, focus: focus ?? null });
    };
    void load();
    return () => { owned = false; };
  }, [active, offline, uri]);

  const current = active && asset?.owner === uri ? asset : undefined;
  const redraw = useRedrawOnReturn(ref, current?.source);
  const binding = useRef(current);
  useLayoutEffect(() => {
    binding.current = current;
    return () => { binding.current = undefined; };
  }, [current]);
  if (!current?.source) return null;
  const paintReady = painted?.owner === current.owner && painted?.source === current.source;
  const gradient = lyrics ? (light ? LIGHT_LYRICS : LYRICS) : (light ? LIGHT : DARK);
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, !paintReady && styles.unready]}>
    <Image ref={ref} key={`${current.source}:${redraw.nonce}`} recyclingKey={current.source}
      source={{ uri: current.source }} style={StyleSheet.absoluteFill}
      contentFit="cover" contentPosition={playerArtworkCrop(current.focus, width / height)}
      transition={0} autoplay={false} preferStatic cachePolicy="disk"
      onDisplay={() => {
        if (binding.current !== current) return;
        redraw.onDisplay();
        setPainted(current);
        onPaint?.(current.owner, true);
      }}
      onError={() => {
        if (binding.current !== current) return;
        setPainted(undefined);
        onPaint?.(current.owner, false);
      }} />
    <LinearGradient colors={gradient} locations={[0, .2, .57, 1]} style={StyleSheet.absoluteFill} />
    {rightControls ? <LinearGradient colors={light ? LIGHT_RIGHT : DARK_RIGHT}
      locations={[.42, .68, 1]} start={{ x: 0, y: .5 }} end={{ x: 1, y: .5 }} style={StyleSheet.absoluteFill} /> : null}
  </View>;
});

const styles = StyleSheet.create({ unready: { opacity: 0 } });
