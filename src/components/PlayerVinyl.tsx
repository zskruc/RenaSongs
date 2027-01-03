import { memo, useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useAnimatedStyle, useFrameCallback, useReducedMotion, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { Cover } from '@/components/Cover';
import { useForegroundEffect } from '@/hooks/useForegroundEffect';

const GROOVES = [0.92, 0.88, 0.84, 0.8, 0.76, 0.71, 0.65, 0.6, 0.55];
const RPM = 33.333;

/** Vector-free platter built from static rings; only the disc transform ticks. */
export const PlayerVinyl = memo(function PlayerVinyl({ uri, size, colored, tint, playing, visible }: {
  uri?: string;
  size: number;
  colored: boolean;
  tint: string;
  playing: boolean;
  visible: boolean;
}) {
  const reduced = useReducedMotion();
  const rotation = useSharedValue(0);
  const arm = useSharedValue(playing ? 25 : 0);
  const frame = useFrameCallback((info) => {
    const elapsed = info.timeSincePreviousFrame;
    if (elapsed !== null) rotation.value = (rotation.value + Math.min(elapsed, 32) * RPM * 0.006) % 360;
  }, false);
  useForegroundEffect(useCallback(() => {
    frame.setActive(visible && playing && !reduced);
    return () => frame.setActive(false);
  }, [frame, playing, reduced, visible]));
  useEffect(() => {
    if (visible && !reduced) arm.value = withTiming(playing ? 25 : 0, { duration: 220 });
    else arm.value = playing ? 25 : 0;
  }, [arm, playing, reduced, visible]);
  const diskMotion = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));
  const armMotion = useAnimatedStyle(() => ({ transform: [{ rotate: `${arm.value + 11}deg` }] }));
  const record = size * 0.89;
  const label = record * 0.43;

  return <View style={[styles.deck, { width: size, height: size }]} pointerEvents="none"
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <Animated.View renderToHardwareTextureAndroid={visible && playing && !reduced} style={[styles.record, { width: record, height: record, borderRadius: record / 2,
      backgroundColor: colored ? tint : '#16161b' }, diskMotion]}>
      <LinearGradient colors={colored ? ['#ffffff62', '#0000004a', '#ffffff36', '#00000070'] : ['#626270', '#111115', '#37373f', '#09090a']}
        start={{ x: 0.12, y: 0 }} end={{ x: 0.88, y: 1 }} style={StyleSheet.absoluteFill} />
      {GROOVES.map((ratio) => {
        const diameter = record * ratio;
        return <View key={ratio} style={[styles.groove, { width: diameter, height: diameter, borderRadius: diameter / 2 }]} />;
      })}
      <Cover uri={uri} size={label} preferStatic transition={0} rounded />
      <View style={styles.spindle} />
    </Animated.View>
    <View style={[styles.pivot, { top: size * 0.05, right: size * 0.06 }]} />
    <Animated.View style={[styles.arm, { height: size * 0.37, top: size * 0.083, right: size * 0.08 }, armMotion]}>
      <View style={styles.head} />
    </Animated.View>
  </View>;
});

const styles = StyleSheet.create({
  deck: { backgroundColor: '#17171d', borderRadius: 12, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  record: { justifyContent: 'center', alignItems: 'center', overflow: 'hidden', borderWidth: 0.5, borderColor: '#ffffff47' },
  groove: { position: 'absolute', borderWidth: StyleSheet.hairlineWidth, borderColor: '#ffffff33' },
  spindle: { position: 'absolute', width: 7, height: 7, borderRadius: 4, backgroundColor: '#d8d8dd', borderColor: '#585860', borderWidth: 1 },
  pivot: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: '#44444d', borderWidth: 1, borderColor: '#b2b2bc' },
  arm: { position: 'absolute', width: 5, borderRadius: 3, backgroundColor: '#c6c6d0', transformOrigin: 'center top', justifyContent: 'flex-end' },
  head: { width: 11, height: 17, borderRadius: 3, backgroundColor: '#4c4c58', borderWidth: 1, borderColor: '#b4b4bd', alignSelf: 'center' },
});
