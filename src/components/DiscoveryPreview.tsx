import { Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { DiscoveryPreferences, SearchSectionKey } from '@/lib/discoveryPreferences';
import { colors, themed, useTheme } from '@/theme';

export const SEARCH_LABELS: Record<SearchSectionKey, string> = {
  songs: 'Songs', artists: 'Artists', albums: 'Albums', playlists: 'Playlists', lyrics: 'Lyrics', radio: 'Radio',
};
const SYMBOLS = {
  songs: 'musical-note', artists: 'person', albums: 'disc', playlists: 'musical-notes', lyrics: 'text', radio: 'radio',
} as const;

/** One schematic result for each visible group. Never sends a query to the server. */
export function DiscoveryPreview({ search }: { search: DiscoveryPreferences['search'] }) {
  const t = useT();
  useTheme();
  const compact = search.density === 'compact';
  const size = compact ? 28 : 36;
  const visible = search.sections.filter(section => section.enabled);
  return <View style={styles.preview} accessible accessibilityLabel={t('Search preview')}
    accessibilityValue={{ text: visible.map(s => t(SEARCH_LABELS[s.key])).join(', ') }}>
    <View style={styles.bar}>
      <Icon name="search-outline" color={colors.textSecondary} size={18} />
      <Text style={styles.barText}>{t('Search preview')}</Text>
    </View>
    {visible.map(({ key }) => <View key={key} style={[styles.row, { minHeight: size + (compact ? 8 : 16) }]}>
      <View style={[styles.tile, { height: size, width: size, borderRadius: key === 'artists' ? size / 2 : 7 }]}>
        <Icon name={SYMBOLS[key]} size={size * 0.55} color={colors.accent} />
      </View>
      <Text style={styles.label} numberOfLines={1}>{t(SEARCH_LABELS[key])}</Text>
      {key === 'albums' || key === 'artists'
        ? <View style={styles.strip}>{Array.from({ length: compact ? 4 : 3 }, (_, index) =>
          <View key={index} style={[styles.swatch, { width: size - 6, height: size - 6, borderRadius: key === 'artists' ? size : 5 }]} />)}</View>
        : <View style={styles.lines}><View style={styles.stroke} /><View style={[styles.stroke, { width: '66%' }]} /></View>}
    </View>)}
  </View>;
}

const styles = themed(c => ({
  preview: { backgroundColor: c.surface, borderRadius: 20, padding: 14, marginBottom: 14 },
  bar: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: c.surfaceHighlight,
    flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  barText: { color: c.textSecondary, fontSize: 14, flexShrink: 1 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  tile: { alignItems: 'center', justifyContent: 'center', backgroundColor: c.surfaceHighlight },
  label: { color: c.text, fontSize: 14, fontWeight: '600', flex: 1 },
  strip: { flexDirection: 'row', gap: 6, maxWidth: '40%', overflow: 'hidden' },
  swatch: { backgroundColor: c.textMuted, opacity: 0.28 },
  lines: { width: '33%', gap: 5 },
  stroke: { backgroundColor: c.textMuted, opacity: 0.32, borderRadius: 4, height: 5 },
}));
