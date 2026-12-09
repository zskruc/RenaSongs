import { useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';
import Icon from '@/components/Icon';
import { MenuMorphItem } from '@/components/MenuMorphItem';
import { useT } from '@/i18n';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';
import { parseSleepTimerValue, SLEEP_TIMER_RANGES, type SleepTimerUnit } from '@/lib/sleepTimerValue';

export function CustomSleepTimer({ unit, onBack, onStart }: {
  unit: SleepTimerUnit;
  onBack: () => void;
  onStart: (value: number) => void;
}) {
  const t = useT(), colors = useTheme();
  const [entry, setEntry] = useState('');
  const range = SLEEP_TIMER_RANGES[unit];
  const value = parseSleepTimerValue(entry, unit);
  const heading = unit === 'minutes' ? t('Custom minutes') : t('Custom song count');
  const submit = () => {
    if (value === null) return;
    Keyboard.dismiss();
    onStart(value);
  };
  return <View style={styles.content}>
    <MenuMorphItem keepOpen style={styles.row} onPress={onBack} accessibilityRole="button">
      <Icon name="chevron-back" size={20} color={colors.text} />
      <Text style={styles.label}>{heading}</Text>
    </MenuMorphItem>
    <TextInput accessibilityLabel={heading} style={styles.input}
      inputMode="numeric" keyboardType="number-pad" returnKeyType="done" value={entry}
      maxLength={3} onChangeText={setEntry} onSubmitEditing={submit}
      placeholder={`${range.min} – ${range.max}`} placeholderTextColor={colors.textSecondary} />
    <MenuMorphItem style={[styles.row, value === null && styles.disabled]} onPress={submit}
      accessibilityRole="button" disabled={value === null}>
      <Icon name="timer-outline" size={20} color={colors.text} />
      <Text style={styles.label}>{t('Start timer')}</Text>
    </MenuMorphItem>
  </View>;
}

const styles = themed((colors) => ({
  content: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  label: { color: colors.text, fontSize: fontSize.md },
  input: { color: colors.text, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md,
    backgroundColor: colors.surfaceHighlight, fontSize: fontSize.md },
  disabled: { opacity: 0.5 },
}));
