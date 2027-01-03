import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useSettings } from '@/store/settings';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';

export function FavoriteFilterToggle({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }) {
  const t = useT();
  const colors = useTheme();
  const glyph = useSettings((s) => s.likeSymbolStyle === 'star' ? 'star' : 'heart');
  return <GlassPressable variant="subtle" hitSlop={8} accessibilityRole="switch"
    accessibilityLabel={t('Only favorites')} accessibilityState={{ checked: enabled }} onPress={onToggle}>
    <Icon name={enabled ? glyph : `${glyph}-outline`} size={22} color={enabled ? colors.accent : colors.textSecondary} />
  </GlassPressable>;
}
