import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { NavigationBar } from 'expo-navigation-bar';
import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import type { PrimuseAlbumArtwork } from '@/hooks/usePrimuseAlbumPalette';
import { useT } from '@/i18n';
import { commentMaterial, type CommentPalette } from '@/lib/commentPresentation';

/** Keep the foreground legible even when the artwork is monochrome. Reuse
 * the small blurred local texture, never sample the list or the live player. */
export function CommentMaterial({ artwork, dark }: { artwork: PrimuseAlbumArtwork; dark: boolean }) {
  const focused = useIsFocused();
  const { textureUri, textureRevision, textureScale, palette, onTextureError } = artwork;
  const material = commentMaterial(dark, Platform.OS === 'android' && Platform.Version >= 31,
    palette.backgroundTop, palette.background);
  // The sheet clips this whole stack once, including the scaled artwork.
  return <View style={StyleSheet.absoluteFill}
    pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
    {focused && dark ? <><StatusBar style="light" /><NavigationBar style="light" /></> : null}
    <LinearGradient colors={material.tint} style={StyleSheet.absoluteFill} />
    {textureUri ? <Image source={{ uri: textureUri }} key={textureRevision} recyclingKey={textureUri}
      style={[StyleSheet.absoluteFill, { opacity: material.textureOpacity, transform: [{ scale: textureScale }] }]}
      cachePolicy="memory-disk" contentFit="fill" transition={180} onError={() => onTextureError(textureUri)} /> : null}
    <LinearGradient style={StyleSheet.absoluteFill} locations={[0, 0.45, 1]}
      colors={material.veil} />
    <View style={[StyleSheet.absoluteFill, styles.rim, { borderColor: dark ? '#ffffff30' : '#ffffff95' }]} />
  </View>;
}

export function CommentSkeleton({ palette }: { palette: CommentPalette }) {
  const t = useT();
  const pulse = useSharedValue(0.07);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!reduced) pulse.set(withRepeat(withTiming(0.14, { duration: 800 }), -1, true));
    return () => cancelAnimation(pulse);
  }, [pulse, reduced]);
  const opacity = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  const ink = { backgroundColor: palette.primary };
  return <Animated.View accessible accessibilityLabel={t('Loading…')} style={opacity}>
    {[0, 1, 2, 3, 4].map((index) => <View key={index} style={styles.row}>
      <View style={[styles.circle, ink]} />
      <View style={styles.lines}>
        <View style={[styles.line, ink, { width: 108 }]} />
        <View style={[styles.line, ink]} />
        <View style={[styles.line, ink, { width: index % 2 ? '60%' : '78%' }]} />
      </View>
    </View>)}
  </Animated.View>;
}

const styles = StyleSheet.create({
  rim: { borderWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  row: { paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', gap: 11 },
  circle: { width: 34, height: 34, borderRadius: 17 },
  lines: { flex: 1, gap: 8 },
  line: { height: 12, borderRadius: 4 },
});
