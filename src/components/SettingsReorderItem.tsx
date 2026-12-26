import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useIsActive, useReorderableDrag } from 'react-native-reorderable-list';

import Icon from '@/components/Icon';
import { settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { haptic } from '@/lib/haptics';
import { useTheme } from '@/theme';

/** Each cell draws its share of the group so the drag can leave its bounds. */
export function SettingsReorderItem({ index, count, children }: { index: number; count: number; children: ReactNode }) {
  useTheme();
  const active = useIsActive();
  return (
    <View style={[
      settingsStyles.groupedPanel,
      styles.item,
      !active && index > 0 && styles.squareTop,
      !active && index < count - 1 && styles.squareBottom,
      active && settingsStyles.pressedRow,
    ]}>
      {children}
      {!active && index > 0 ? <View pointerEvents="none" style={[settingsStyles.groupedDivider, styles.divider]} /> : null}
    </View>
  );
}

export function SettingsReorderRow({ label, icon, muted, children }: {
  label: string;
  icon?: keyof typeof Icon.glyphMap;
  muted?: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  const t = useT();
  const drag = useReorderableDrag();
  return (
    <View style={[settingsStyles.row, settingsStyles.groupedRow, muted && settingsStyles.disabledRow]}>
      {icon ? <Icon name={icon} size={21} color={theme.textSecondary} /> : null}
      <Text style={[settingsStyles.rowLabel, styles.label]}>{label}</Text>
      {children}
      <Pressable style={styles.handle} accessibilityRole="button" accessibilityLabel={t('Reorder')} onPressIn={() => {
        haptic('medium');
        drag();
      }}>
        <Icon name="reorder-two" size={22} color={theme.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { overflow: 'visible' },
  squareTop: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  squareBottom: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  // Moving between the first and later rows must not change the measured height.
  divider: { position: 'absolute', left: 0, right: 0, top: 0 },
  label: { flex: 1, flexShrink: 1 },
  handle: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
