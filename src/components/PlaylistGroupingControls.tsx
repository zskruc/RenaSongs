import { Link } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useAccent } from '@/hooks/useAccent';
import { useT } from '@/i18n';
import type { PlaylistGroup } from '@/lib/playlistOrganization';
import { colors, fontSize, radius, spacing, themed } from '@/theme';

export function PlaylistGroupFilter({ groups, group, onChange, padding }: {
  groups: readonly PlaylistGroup[];
  group: string | undefined;
  onChange: (id: string | undefined) => void;
  padding: number;
}) {
  const t = useT();
  const accent = useAccent();
  if (!groups.some((item) => !item.hidden)) return null;
  const options = [{ id: undefined, name: t('All playlists') }, ...groups.filter((item) => !item.hidden)];
  return (
    <ScrollView horizontal style={{ flexGrow: 0 }} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.filters, { paddingHorizontal: padding }]}>
      {options.map((item) => (
        <GlassPressable key={item.id ?? 'all'} variant={group === item.id ? 'prominent' : 'regular'}
          tint={group === item.id ? accent : undefined} style={[styles.chip, group === item.id && { backgroundColor: accent }]}
          onPress={() => onChange(item.id)}
          accessibilityRole="button" accessibilityState={{ selected: group === item.id }}>
          <Text numberOfLines={1} style={[styles.chipText, group === item.id && { color: colors.onAccent }]}>{item.name}</Text>
        </GlassPressable>
      ))}
    </ScrollView>
  );
}

export function PlaylistOrganizationLinks({ hasHidden }: { hasHidden: boolean }) {
  const t = useT();
  return (
    <View style={styles.links}>
      <Link href="/playlist-organization" asChild>
        <GlassPressable accessibilityRole="button" variant="subtle" style={styles.link}>
          <Icon name="folder-open-outline" color={colors.textSecondary} size={20} />
          <Text style={styles.linkText}>{t('Organize playlists')}</Text>
        </GlassPressable>
      </Link>
      {hasHidden ? <Link href={{ pathname: '/playlist-organization', params: { hidden: '1' } }} asChild>
        <GlassPressable accessibilityRole="button" variant="subtle" style={styles.link}>
          <Icon name="eye-off-outline" color={colors.textSecondary} size={20} />
          <Text style={styles.linkText}>{t('Hidden playlists')}</Text>
        </GlassPressable>
      </Link> : null}
    </View>
  );
}

const styles = themed((colors) => ({
  filters: { gap: spacing.sm, alignItems: 'center', paddingBottom: spacing.md },
  chip: { borderRadius: radius.pill, minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', maxWidth: 210,
    backgroundColor: colors.surfaceHighlight },
  chipText: { color: colors.text, fontSize: fontSize.sm, fontWeight: '600' },
  links: { alignItems: 'flex-start', paddingTop: spacing.md, gap: 4 },
  link: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  linkText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '600' },
}));
