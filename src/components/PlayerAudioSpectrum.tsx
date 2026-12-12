import { memo, useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import { playerSpectrumOutput, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';

const EMPTY: number[] = [];
type Output = ReturnType<typeof playerSpectrumOutput>;
let previousOutput: Output = null;
let owner: object | null = null;

function switchOutput(next: Output) {
  if (next === previousOutput) return;
  try { previousOutput?.setMusicSpectrumEnabled?.(false); } catch { /* Previous player released. */ }
  previousOutput = next;
  try { next?.setMusicSpectrumEnabled?.(true); } catch { /* Playback can continue without the spectrum. */ }
}

export const PlayerAudioSpectrum = memo(function PlayerAudioSpectrum({ active }: { active: boolean }) {
  const enabled = useSettings((state) => state.playerSpectrum);
  return enabled && active && Platform.OS === 'android' ? <SpectrumBars /> : null;
});

function SpectrumBars() {
  const playing = usePlayerStore((state) => state.isPlaying && !state.isBuffering);
  const [bands, setBands] = useState(EMPTY);
  useEffect(() => {
    if (!playing) { setBands(EMPTY); return; }
    const lease = {};
    owner = lease;
    let interval: ReturnType<typeof setInterval> | null = null;
    const poll = () => {
      if (owner !== lease) return;
      const next = playerSpectrumOutput();
      switchOutput(next);
      try {
        const data = next?.getMusicSpectrum?.();
        setBands(data?.length ? data : EMPTY);
      } catch { setBands(EMPTY); }
    };
    const syncVisibility = (foreground: boolean) => {
      if (interval != null) clearInterval(interval);
      interval = null;
      if (owner !== lease) return;
      if (foreground) {
        poll();
        interval = setInterval(poll, 66);
      } else {
        switchOutput(null);
        setBands(EMPTY);
      }
    };
    const state = AppState.addEventListener('change', (next) => syncVisibility(next === 'active'));
    syncVisibility(AppState.currentState === 'active');
    return () => {
      state.remove();
      if (interval != null) clearInterval(interval);
      if (owner !== lease) return;
      owner = null;
      switchOutput(null);
    };
  }, [playing]);
  if (!playing || !bands.length) return null;
  return <View accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.frame}>
    {bands.map((amount, bin) => <View key={bin} style={styles.slot}>
      <View style={[styles.bar, { transform: [{ scaleY: Math.max(0.1, Math.min(1, amount)) }] }]} />
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  frame: { position: 'absolute', bottom: 8, left: '18%', right: '18%', height: 34, paddingHorizontal: 9,
    borderRadius: 12, backgroundColor: '#0008', flexDirection: 'row', alignItems: 'center', gap: 3 },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bar: { maxWidth: 5, width: '100%', height: 22, borderRadius: 4, backgroundColor: '#fff' },
});
