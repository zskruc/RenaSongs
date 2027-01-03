import { useIsFocused } from 'expo-router';
import { useNavigationState } from 'expo-router/react-navigation';
import { useLayoutEffect, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { playerUnderlayFrame, playerUnderlayRouteKey } from '@/lib/playerReveal';

const COVERED_ROUTES = new Set(['player', 'lyrics', 'queue', 'song-comments', 'login']);

/** Transform one retained origin screen; the player and navigator stay full size. */
export function PlayerUnderlayTransform({ routeKey, routeName, children }: {
  routeKey: string;
  routeName: string;
  children: ReactNode;
}) {
  const focused = useIsFocused();
  // Blur only the immediate underlay, never the scrolling sheet itself. Android
  // reuses the view's render node instead of capturing a bitmap on each drag.
  const behindComments = useNavigationState(({ routes, index }) =>
    routes[index]?.name === 'song-comments' && routes[index - 1]?.key === routeKey);
  const eligible = !COVERED_ROUTES.has(routeName.split('/')[0]);
  useLayoutEffect(() => {
    // Keep the last base route through modal focus changes so the player can
    // snapshot it. A covered route must never replace that captured origin.
    if (eligible && focused) playerUnderlayRouteKey.set(routeKey);
  }, [eligible, focused, routeKey]);
  const style = useAnimatedStyle<ViewStyle>(() => {
    const frame = playerUnderlayFrame.get();
    const matched = eligible && frame?.routeKey === routeKey;
    return {
      // Frame translation already includes the source affine scale factor.
      transform: [{ translateY: matched ? frame.translateY : 0 }, { scale: matched ? frame.scale : 1 }],
      borderRadius: matched ? frame.cornerRadius : 0,
      overflow: matched ? 'hidden' : 'visible',
    };
  }, [eligible, routeKey]);
  const page = <Animated.View collapsable={false} pointerEvents="box-none" style={[styles.frame, behindComments && styles.underComments, style]}>
    {children}
  </Animated.View>;
  // The player normally reveals the library during dismissal. During blur,
  // transparent filter edges must not reveal sharp controls from that library.
  if (routeName !== 'player' || !canBlur) return page;
  return <>{behindComments && <View pointerEvents="none" style={styles.edgeBacking} />}{page}</>;
}

const canBlur = Platform.OS === 'android' && Platform.Version >= 31;
const styles = StyleSheet.create({
  edgeBacking: { ...StyleSheet.absoluteFill, backgroundColor: '#141419' },
  frame: { flex: 1 },
  underComments: canBlur ? { filter: [{ blur: 10 }] } : {},
});
