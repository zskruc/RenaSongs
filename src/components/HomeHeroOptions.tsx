import { Pressable, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { HomeLayout } from '@/lib/discoveryPreferences';
import type { HomeHeroStyle, HomeHeroBackdrop } from '@/lib/homeHero';
import { colors, themed, useTheme } from '@/theme';

const layouts = [
  ['classic', 'Classic', 'grid-outline'],
  ['carousel', 'Cover carousel', 'albums-outline'],
  ['medium', 'Medium cards', 'browsers-outline'],
  ['large', 'Large cards', 'tablet-portrait-outline'],
  ['wall', 'Cover wall', 'apps-outline'],
] as const;
const backgrounds = [
  ['automatic', 'Automatic'], ['gradient', 'Gradient'], ['glow', 'Glow'], ['flow', 'Flow'],
] as const;

/** The same controls are available next to the pinned preview and the source picker. */
export function HomeHeroOptions({ layout, enabled, onStyle, onBackdrop }: {
  layout: HomeLayout; enabled: boolean;
  onStyle: (value: HomeHeroStyle) => void;
  onBackdrop: (value: HomeHeroBackdrop) => void;
}) {
  const t = useT();
  useTheme();
  const current = layout.heroStyle ?? 'classic';
  return <View style={styles.container}>
    <View style={styles.row}>
      {layouts.map(([style, label, icon]) => {
        const selected = enabled && current === style;
        return <Pressable key={style} accessibilityRole="button" accessibilityState={{ selected }}
          accessibilityLabel={t(label)} onPress={() => { if (!selected) onStyle(style); }}
          style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}>
          <Icon name={icon} color={selected ? colors.accent : colors.textSecondary} size={21} />
          <Text style={[styles.label, selected && styles.active]}>{t(label)}</Text>
        </Pressable>;
      })}
    </View>
    {!enabled ? <Text style={styles.note}>{t('Pick a style to show quick access on Home.')}</Text> : null}
    {enabled && (current === 'medium' || current === 'large') ? <View style={styles.row}>
      {backgrounds.map(([value, label]) => {
        const selected = (layout.heroBackdrop ?? 'automatic') === value;
        return <Pressable key={value} accessibilityRole="button" accessibilityLabel={t(label)} accessibilityState={{ selected }}
          onPress={() => { if (!selected) onBackdrop(value); }} style={({ pressed }) =>
            [styles.choice, styles.effect, selected && styles.selected, pressed && styles.pressed]}>
          <Text style={[styles.label, selected && styles.active]}>{t(label)}</Text>
        </Pressable>;
      })}
    </View> : null}
  </View>;
}

const styles = themed((c) => ({
  container: { paddingHorizontal: 10, paddingBottom: 12, gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  choice: { minWidth: 54, flex: 1, borderRadius: 13, borderWidth: 1, borderColor: 'transparent',
    gap: 4, paddingHorizontal: 3, paddingVertical: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surfaceHighlight },
  effect: { minHeight: 40, minWidth: 66, borderRadius: 18 },
  selected: { borderColor: c.accent },
  active: { color: c.text, fontWeight: '700' },
  pressed: { opacity: 0.65 },
  label: { color: c.textSecondary, fontWeight: '500', fontSize: 12, textAlign: 'center' },
  note: { color: c.textSecondary, fontSize: 13, textAlign: 'center' },
}));
