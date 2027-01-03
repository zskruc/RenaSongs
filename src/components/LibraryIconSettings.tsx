import { StyleSheet, Text, View } from 'react-native';

import { FavoritesArt } from '@/components/FavoritesArt';
import Icon from '@/components/Icon';
import { LibraryCategoryIcon } from '@/components/LibraryCategoryIcon';
import { useT } from '@/i18n';
import { type LibraryChipKey, useSettings } from '@/store/settings';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

const LABELS = { playlists: 'Playlists', artists: 'Artists', albums: 'Albums', podcasts: 'Podcasts' };

/** Use both favorite surfaces so the per-page default symbol is visible. */
export function LibraryIconSettings() {
  useTheme();
  const t = useT();
  const chips = useSettings((s) => s.libraryChips);
  const visible = chips.filter((chip) => chip.enabled).map((chip) => chip.key);
  const samples: LibraryChipKey[] = visible.length ? visible : ['playlists', 'albums'];
  return <View style={styles.preview} pointerEvents="none" accessible>
    <View style={styles.categories}>
      {samples.map((key) => <View key={key} style={styles.category}>
        <LibraryCategoryIcon category={key} />
        <Text style={styles.caption} numberOfLines={1}>{t(LABELS[key])}</Text>
      </View>)}
    </View>
    <View style={styles.row}>
      <LibraryCategoryIcon category="favorites" />
      <Text style={styles.title} numberOfLines={1}>{t('Favorites')}</Text>
      <FavoritesArt size={36} />
      <Icon name="chevron-forward" size={17} color={colors.textMuted} />
    </View>
  </View>;
}

const styles = themed((c) => ({
  preview: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md },
  categories: { flexDirection: 'row', justifyContent: 'space-evenly', gap: spacing.xs },
  category: { flex: 1, alignItems: 'center', gap: spacing.xs },
  caption: { color: c.textSecondary, fontSize: fontSize.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.sm,
    borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceHighlight },
  title: { flex: 1, color: c.text, fontSize: fontSize.md, fontWeight: '600' },
}));
