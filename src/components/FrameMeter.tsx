/** UI-thread frame counts for the diagnostics report. Off unless measuring:
 *  a running frame callback keeps the UI thread drawing. */
import { useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useT } from '@/i18n';
import { clearFrameDiagnostics, nativeFrameMetrics, recordWindowFrames, useFrameOverlay, type WindowFrameSample } from '@/lib/frameDiagnostics';
import { addUiFrames, AWAY_GAP_MS, LATE_MS, setPerfScreen, VERY_LATE_MS } from '@/lib/perfLog';
import { useSettings } from '@/store/settings';

const FLUSH_MS = 1000;

export function FrameMeter() {
  const enabled = useSettings((s) => s.diagnostics);
  // The UI thread keeps drawing with the app away and the screen on, and those
  // frames were landing on whatever screen was left open: a report had 200k of
  // them against one minute on screen.
  const [active, setActive] = useState(AppState.currentState === 'active');
  const on = enabled && active;
  const segments = useSegments() as string[];
  const screen = segments.filter((s) => !s.startsWith('(')).join('/') || 'home';
  const screenRef = useRef(screen);
  const overlay = useFrameOverlay((state) => state.visible);
  const [sample, setSample] = useState<WindowFrameSample | null>(null);

  const frames = useSharedValue(0);
  const late = useSharedValue(0);
  const veryLate = useSharedValue(0);
  const worst = useSharedValue(0);
  const read = useRef({ frames: 0, late: 0, veryLate: 0 });

  const meter = useFrameCallback((info) => {
    'worklet';
    const dt = info.timeSincePreviousFrame;
    if (dt === null || dt > AWAY_GAP_MS) return;
    frames.value += 1;
    if (dt > LATE_MS) late.value += 1;
    if (dt > VERY_LATE_MS) veryLate.value += 1;
    if (dt > worst.value) worst.value = dt;
  }, false);

  // Totals are cumulative so a read never races a reset; only `worst` resets.
  const flush = () => {
    const now = { frames: frames.get(), late: late.get(), veryLate: veryLate.get() };
    const prev = read.current;
    addUiFrames({
      frames: now.frames - prev.frames,
      late: now.late - prev.late,
      veryLate: now.veryLate - prev.veryLate,
      worstMs: Math.round(worst.get()),
    });
    worst.set(0);
    read.current = now;
  };

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    meter.setActive(on);
    if (!on) return;
    const id = setInterval(flush, FLUSH_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  useEffect(() => {
    if (on) flush();
    screenRef.current = screen;
    setPerfScreen(screen);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  useEffect(() => {
    if (!enabled) clearFrameDiagnostics();
  }, [enabled]);

  useEffect(() => {
    if (!on || !nativeFrameMetrics?.measureWindowFrames || !nativeFrameMetrics.takeWindowFrameSample) return;
    let current = true;
    let pending = false;
    const native = nativeFrameMetrics;
    void native.measureWindowFrames?.(true).catch(() => {});
    const id = setInterval(async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await native.takeWindowFrameSample?.();
        if (current && next) {
          for (const completed of next.completed) recordWindowFrames(screenRef.current, completed);
          recordWindowFrames(screenRef.current, next.current);
          if (useFrameOverlay.getState().visible) setSample(next.current);
        }
      } catch { /* The legacy frame counters still work. */ }
      finally { pending = false; }
    }, FLUSH_MS);
    return () => {
      current = false;
      clearInterval(id);
      void native.measureWindowFrames?.(false).catch(() => {});
      setSample(null);
    };
  }, [on]);

  return on && overlay && nativeFrameMetrics?.takeWindowFrameSample ? <FrameOverlay sample={sample} /> : null;
}

function FrameOverlay({ sample }: { sample: WindowFrameSample | null }) {
  const t = useT();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const size = useRef({ width: 160, height: 48 });
  const width = useSharedValue(160), height = useSharedValue(48);
  const x = useSharedValue(0), y = useSharedValue(0), lastX = useSharedValue(0), lastY = useSharedValue(0);
  const horizontal = Math.max(0, window.width - insets.left - insets.right - 24);
  const vertical = Math.max(0, window.height - insets.top - insets.bottom - 24);
  const style = useAnimatedStyle(() => ({ transform: [
    { translateX: Math.max(0, Math.min(x.value, horizontal - width.value)) },
    { translateY: Math.max(0, Math.min(y.value, vertical - height.value)) },
  ] }));
  const drag = Gesture.Pan().onBegin(() => {
    lastX.value = Math.max(0, Math.min(x.value, horizontal - width.value));
    lastY.value = Math.max(0, Math.min(y.value, vertical - height.value));
  }).onUpdate((event) => {
    x.value = lastX.value + event.translationX;
    y.value = lastY.value + event.translationY;
  });
  const hz = sample?.displayHz?.toFixed(0) ?? '—';
  const drawn = sample && sample.elapsedMs > 0 ? Math.round(sample.frames * 1000 / sample.elapsedMs) : '—';
  const over = sample?.overBudget ?? '—';
  return <View pointerEvents="box-none" style={styles.overlay}>
    <GestureDetector gesture={drag}>
      <Animated.View style={[styles.readout, { top: insets.top + 12, left: insets.left + 12 }, style]}
        onLayout={({ nativeEvent }) => {
          const next = nativeEvent.layout;
          if (size.current.width !== next.width) width.value = next.width;
          if (size.current.height !== next.height) height.value = next.height;
          size.current = next;
        }}>
        <Text style={styles.value}>{t('Display {hz} Hz · Drawn {fps} fps', { hz, fps: drawn })}</Text>
        <Text style={styles.value}>{t('Late {count} · Max {ms} ms', { count: over, ms: sample?.frames ? sample.worstMs.toFixed(1) : '—' })}</Text>
      </Animated.View>
    </GestureDetector>
  </View>;
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, zIndex: 800, elevation: 12 },
  readout: { position: 'absolute', borderRadius: 9, backgroundColor: '#242424F2', paddingVertical: 6, paddingHorizontal: 9, minWidth: 160 },
  value: { color: '#FFFFFF', fontSize: 12, fontVariant: ['tabular-nums'] },
});
