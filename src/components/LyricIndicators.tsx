import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAnimatedReaction, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { LyricLine } from '@/api/subsonic';
import { browseLine, type LyricGap } from '@/lib/lyricAppearance';
import { usePlayerStore } from '@/store/player';

const ORIGINS = {
  amll:'AMLL TTML', lrc: 'LRC', ttml: 'TTML', server: 'Server lyrics', edited: 'Edited lyrics', embedded: 'Embedded lyrics',
  lrclib: 'LRCLIB', selected: 'Selected lyrics', podcast: 'Podcast transcript', cached: 'Cached lyrics',
};
export function LyricOrigin({ origin, ink }: { origin?: string; ink: string }) {
  const t = useT();
  if (!origin || !Object.hasOwn(ORIGINS, origin)) return null;
  return <Text pointerEvents="none" numberOfLines={1} style={[styles.badge, { color: ink }]}>
    {t(ORIGINS[origin as keyof typeof ORIGINS])}
  </Text>;
}

/** Use the playback clock, including seeks and playback speed. Only four
 * possible updates per gap. Never run a timer while the lyrics are hidden. */
export function InterludeDots({ gap, ink }: { gap: LyricGap; ink: string }) {
  const t = useT();
  const step = usePlayerStore(state => {
    const ms = state.positionSec * 1000;
    if (ms < gap.from || ms >= gap.to) return -1;
    return Math.floor((ms - gap.from) * 3 / (gap.to - gap.from));
  });
  if (step < 0) return null;
  return <View accessible accessibilityLabel={t('Interlude')} pointerEvents="none" style={styles.dots}>
    {[0, 1, 2].map(i => <View key={i} style={[styles.dot, { backgroundColor: ink, opacity: i <= step ? 1 : 0.32 }]} />)}
  </View>;
}

/** The scroll view stays on the UI thread. Only the small time badge needs
 * a React update when the guide actually crosses a lyric boundary. */
export function LyricTimeline({ rows, offset, height, lines, seek }: {
  rows: SharedValue<number[]>; offset: SharedValue<number>; height: number; lines: LyricLine[]; seek: (seconds: number) => void;
}) {
  const [index, setIndex] = useState(-1);
  const t = useT();
  useAnimatedReaction(
    () => browseLine(rows.get(), offset.get() + height / 2),
    (next, previous) => { if (next !== previous) scheduleOnRN(setIndex, next); },
  );
  const ms = lines[index]?.start;
  if (ms === undefined) return null;
  const seconds = Math.floor(ms / 1000);
  const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  return <View pointerEvents="box-none" style={styles.guide}>
    <View pointerEvents="none" style={styles.ruler} />
    <Pressable accessibilityRole="button" accessibilityLabel={t('Play from {time}', {time})}
      hitSlop={8} style={styles.time} onPress={() => seek(ms / 1000)}>
      <Icon name="play" color="#FFFFFF" size={14} /><Text style={styles.timestamp}>{time}</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  badge: { fontSize: 12, fontWeight: '500', opacity: 0.7, maxWidth: '65%' },
  dots: { flexDirection:'row', gap:6, alignItems:'center', height:18 },
  dot: { width:7,height:7,borderRadius:4 },
  guide: { position:'absolute', top:'50%', marginTop:-17, left:0, right:0, flexDirection:'row', alignItems:'center' },
  ruler: { flex:1, height:StyleSheet.hairlineWidth, backgroundColor:'#99999999' },
  time: { backgroundColor:'#19191DEB', borderRadius:18, height:34, paddingHorizontal:11, gap:5, flexDirection:'row', alignItems:'center' },
  timestamp: { color:'#FFFFFF',fontSize:14,fontWeight:'600',fontVariant:['tabular-nums'] },
});
