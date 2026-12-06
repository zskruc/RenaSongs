import { Text } from 'react-native';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

export function DownloadedFavoritesFilter({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) {
  const t = useT();
  const palette = useTheme();
  const label = t('Only downloaded');
  const color = enabled ? palette.accent : palette.text;
  return (
    <GlassPressable variant="subtle" style={styles.chip} accessibilityRole="switch"
      accessibilityLabel={label} accessibilityState={{ checked: enabled }} onPress={onToggle}>
      <Icon name={enabled ? 'arrow-down-circle' : 'arrow-down-circle-outline'} size={19} color={color} />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </GlassPressable>
  );
}

const styles = themed(() => ({
  chip: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, marginBottom: spacing.sm,
  },
  label: { fontSize: fontSize.sm, fontWeight: '600' },
}));
