/** The car display uses the selected Android Auto menu order with local examples.
 * The preview follows Primuse's CarPlayEditorCanvas (2f4d2eea, AGPL-3.0-only). */
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { CarHomeKey, CarItem, CarTabKey } from '@/lib/carLayout';

export type CarLook = { label: string; icon: keyof typeof Icon.glyphMap };

export const CAR_TAB_LOOK: Record<CarTabKey, CarLook> = {
  home: { label: 'Home', icon: 'home-outline' },
  recents: { label: 'Recents', icon: 'time-outline' },
  library: { label: 'Library', icon: 'library-outline' },
  podcasts: { label: 'Podcasts', icon: 'mic-outline' },
  favorites: { label: 'Favorites', icon: 'heart-outline' },
  playlists: { label: 'Playlists', icon: 'list' },
  albums: { label: 'Albums', icon: 'disc-outline' },
  artists: { label: 'Artists', icon: 'people-outline' },
};

export const CAR_HOME_LOOK: Record<CarHomeKey, CarLook> = {
  shuffle: { label: 'Shuffle', icon: 'shuffle' },
  favorites: { label: 'Favorites', icon: 'heart-outline' },
  added: { label: 'Recently added', icon: 'sparkles-outline' },
  frequent: { label: 'Most played', icon: 'trending-up-outline' },
  recent: { label: 'Recently played', icon: 'time-outline' },
  playlists: { label: 'Playlists', icon: 'list' },
  albums: { label: 'Albums', icon: 'disc-outline' },
  artists: { label: 'Artists', icon: 'people-outline' },
};

// Mirrors the static folders published by carAutoTree and carPodcastTree.
// The preview never connects to the car or loads a user's media.
const PODCAST_ROWS: CarLook[] = [
  { label: 'Continue listening', icon: 'play-circle-outline' },
  { label: 'Unplayed', icon: 'ellipse-outline' },
  { label: 'Downloaded', icon: 'download-outline' },
  { label: 'Podcast smart lists', icon: 'sparkles-outline' },
  { label: 'Subscribed podcasts', icon: 'mic-outline' },
];
const ART = [['#df9669', '#7c436f'], ['#61b8b2', '#1b4b72'], ['#9693e9', '#503366']] as const;

function Menu({ rows }: { rows: CarLook[] }) {
  const t = useT();
  const columns = rows.length > 4 ? 2 : 1;
  if (!rows.length) return <View style={styles.empty}>
    <Icon name="home-outline" size={24} color="#aac7dd" />
    <Text style={styles.label}>{t('No Home items selected')}</Text>
  </View>;
  return <View style={styles.content}>
    {Array.from({ length: Math.ceil(rows.length / columns) }, (_, n) => (
      <View key={n} style={styles.row}>
        {rows.slice(n * columns, (n + 1) * columns).map(({ label, icon }) => (
          <View key={label} style={styles.cell} accessible accessibilityLabel={t(label)}>
            <Icon name={icon} size={16} color={icon === 'heart-outline' ? '#ff98b9' : '#97d7fe'} />
            <Text style={styles.label} numberOfLines={1} maxFontSizeMultiplier={1.2}>{t(label)}</Text>
            {columns === 1 && icon !== 'shuffle' && icon !== 'heart-outline' ?
              <View style={styles.stack}>{ART.map((colors, i) => <LinearGradient key={i} colors={colors} style={styles.mini} />)}</View> : null}
          </View>
        ))}
        {columns === 2 && n * columns + 1 === rows.length ? <View style={styles.flex} /> : null}
      </View>
    ))}
  </View>;
}

function Collection({ tab }: { tab: 'recents' | 'albums' | 'artists' | 'playlists' }) {
  const t = useT();
  const labels = tab === 'artists' ? [1, 2, 3].map(n => `${t('Sample artist')} ${n}`)
    : [tab === 'playlists' ? t('Favorites') : t('Night ferry'), t('Morning tide'), t('After the rain')];
  return <View style={styles.collection}>
    {labels.map((label, i) => <View style={styles.album} key={label}>
      <LinearGradient colors={ART[i]} start={{ x: 0.15, y: 0 }} end={{ x: 1, y: 1 }}
        style={[styles.art, tab === 'artists' && { borderRadius: 100 }]}>
        <Icon name={tab === 'playlists' && !i ? 'heart' : CAR_TAB_LOOK[tab].icon} size={25} color="#fff" />
      </LinearGradient>
      <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={1.2}>{label}</Text>
    </View>)}
  </View>;
}

function CarPage({ active, home }: { active: CarTabKey; home: CarItem<CarHomeKey>[] }) {
  switch (active) {
    case 'home': return <Menu rows={home.filter(item => item.enabled).map(item => CAR_HOME_LOOK[item.key])} />;
    case 'library': return <Menu rows={[CAR_TAB_LOOK.playlists, CAR_TAB_LOOK.albums]} />;
    case 'podcasts': return <Menu rows={PODCAST_ROWS} />;
    case 'favorites': return <Menu rows={['Night ferry', 'Morning tide', 'After the rain'].map(label => ({ label, icon: 'musical-note' }))} />;
    default: return <Collection tab={active} />;
  }
}

export function CarSettingsPreview({ tabs, home, selected, select }: {
  tabs: CarTabKey[];
  home: CarItem<CarHomeKey>[];
  selected: CarTabKey;
  select: (tab: CarTabKey) => void;
}) {
  const t = useT();
  const { height } = useWindowDimensions();
  const active = tabs.includes(selected) ? selected : 'home';
  return <LinearGradient colors={['#202c3c', '#10151f']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
    style={[styles.frame, { maxWidth: Math.min(480, Math.max(256, height * 0.85)) }]}>
    <View style={styles.rail} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.clock} allowFontScaling={false}>9:41</Text>
      <Icon name="wifi" size={13} color="#dce8f1" />
      <View style={styles.music}><Icon name="musical-note" size={17} color="#10324b" /></View>
      <Icon name="navigate" size={17} color="#adc4d8" />
      <Icon name="apps" size={17} color="#dce8f1" />
      <Text style={styles.clock} numberOfLines={1} allowFontScaling={false}>{t('Preview')}</Text>
    </View>
    <View style={styles.display}>
      <View accessibilityRole="tablist" accessibilityLabel={t('Android Auto preview')} style={styles.tabs}>
        {tabs.map(key => {
          const { label, icon } = CAR_TAB_LOOK[key];
          const on = key === active;
          const color = on ? '#112e44' : '#d6e1ed';
          return <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: on }}
            accessibilityLabel={t('Preview {name}', { name: t(label) })} onPress={() => select(key)}
            style={[styles.tab, on && styles.selected]}>
            <Icon name={icon} size={15} color={color} />
            <Text style={[styles.tabLabel, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.15}
              adjustsFontSizeToFit minimumFontScale={0.8}>{t(label)}</Text>
          </Pressable>;
        })}
      </View>
      <CarPage active={active} home={home} />
    </View>
  </LinearGradient>;
}

const styles = StyleSheet.create({
  frame: { width: '100%', minHeight: 180, alignSelf: 'center', aspectRatio: 16 / 9, flexDirection: 'row',
    overflow: 'hidden', borderRadius: 18, borderWidth: 1, borderColor: '#404b58' },
  flex: { flex: 1 },
  rail: { width: 40, paddingVertical: 12, alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#0b111b99' },
  clock: { color: '#e0edf7', fontSize: 10, fontWeight: '600', fontVariant: ['tabular-nums'] },
  music: { width: 26, height: 26, backgroundColor: '#9dd6ff', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  display: { flex: 1, padding: 8, gap: 8 },
  tabs: { flexDirection: 'row', backgroundColor: '#101722', borderRadius: 16, padding: 2 },
  tab: { flex: 1, minHeight: 40, justifyContent: 'center', alignItems: 'center', gap: 1, borderRadius: 14 },
  selected: { backgroundColor: '#a2d8ff' },
  tabLabel: { fontSize: 11, fontWeight: '600' },
  content: { flex: 1, gap: 4 },
  row: { flexDirection: 'row', flex: 1, maxHeight: 54, gap: 4 },
  cell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 9,
    backgroundColor: '#e4f2ff11', borderRadius: 9 },
  label: { flexShrink: 1, color: '#f2f7ff', fontSize: 12, fontWeight: '500' },
  stack: { flexDirection: 'row', marginStart: 'auto', paddingStart: 6 },
  mini: { width: 17, height: 17, borderRadius: 5, marginStart: -5, borderColor: '#233044', borderWidth: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  collection: { flexDirection: 'row', flex: 1, gap: 6 },
  album: { alignItems: 'center', justifyContent: 'center', flex: 1, gap: 6 },
  art: { width: '84%', aspectRatio: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 11, color: '#f2f7ff', fontWeight: '500' },
});
