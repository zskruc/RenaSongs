import type { StyleProp, ViewStyle } from 'react-native';

import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { colors } from '@/theme';

export function LocateCurrentTrackButton({ onPress, color = colors.textSecondary, style }: {
  onPress: () => void;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useT();
  return (
    <GlassPressable variant="subtle" style={style} hitSlop={10} accessibilityRole="button"
      accessibilityLabel={t('Locate current song')} onPress={onPress}>
      <Icon name="locate-outline" size={23} color={color} />
    </GlassPressable>
  );
}
