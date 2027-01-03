/** Sample content only. Mirrors hw_widget_extras.xml and values[-night]/colors.xml
 * without starting the widget bridge, querying the catalog or pinning anything. */
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { ExtraWidgetKind } from '@/lib/widgetExtras';
import { useTheme, type ThemeMode } from '@/theme';

export function WidgetPreviewMode({ mode, select }: { mode: ThemeMode; select: (mode: ThemeMode) => void }) {
  const t = useT(), colors = useTheme();
  return <View style={styles.toolbar}>
    <View style={styles.heading}>
      <Text style={[styles.headingText, { color: colors.text }]}>{t('Widget preview')}</Text>
      <Text style={[styles.note, { color: colors.textSecondary }]}>{t('Sample content')}</Text>
    </View>
    <View style={[styles.tabs, { backgroundColor: colors.surface }]} accessibilityRole="tablist">
      {(['light', 'dark'] as const).map(value => {
        const active = value === mode;
        const color = active ? colors.onAccent : colors.text;
        return <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: active }}
          onPress={() => select(value)} style={[styles.tab, active && { backgroundColor: colors.accent }]}>
          <Icon name={value === 'light' ? 'sunny-outline' : 'moon-outline'} size={16} color={color} />
          <Text style={[styles.tabText, { color }]}>{value === 'light' ? t('Light') : t('Dark')}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

function example(kind: ExtraWidgetKind, t: ReturnType<typeof useT>) {
  switch (kind) {
    case 'podcast': return {
      title: t('Continue listening'),
      rows: [12, 24, 8].map((minutes, i) => `${t('Episode {n}', { n: 36 - i })}\n${minutes} ${t('min remaining')}`),
    };
    case 'stats': return {
      title: t('Last 30 days'),
      rows: [`${t('Listening time')}: 18.6 ${t('hours')}`, `${t('Play count')}: 304`, t('Night ferry')],
    };
    case 'lyrics': return {
      title: t('Night ferry'),
      rows: [t('The ferry leaves at midnight'), t('Its wake cuts through the stars'), t('The last lamp slips from sight')],
    };
  }
}

export function WidgetSettingsPreview({ kind, mode }: { kind: ExtraWidgetKind; mode: ThemeMode }) {
  const t = useT();
  const { title, rows } = example(kind, t);
  const dark = mode === 'dark';
  return <LinearGradient colors={dark ? ['#173652', '#655584', '#411f3e'] : ['#79b5d8', '#b6aeec', '#f2b7ac']}
    start={{ x: 0, y: 0.1 }} end={{ x: 1, y: 0.78 }} style={styles.wallpaper} pointerEvents="none"
    accessible accessibilityLabel={[t('Sample content'), title, ...rows].join(', ')}>
    <View style={[styles.widget, { backgroundColor: dark ? '#181818f2' : '#fffffff2' }]}>
      <Text style={[styles.title, { color: dark ? '#b3b3b3' : '#5f5f5f' }]} numberOfLines={1}>{title}</Text>
      {rows.map((text, index) => <Text key={index} numberOfLines={2}
        style={[styles.line, { color: dark ? '#ffffff' : '#121212' }]}>{text}</Text>)}
    </View>
  </LinearGradient>;
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginVertical: 6 },
  heading: { gap: 2 },
  headingText: { fontSize: 16, fontWeight: '600' },
  note: { fontSize: 13 },
  tabs: { flexDirection: 'row', borderRadius: 22, padding: 3 },
  tab: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 5, paddingHorizontal: 12, borderRadius: 19 },
  tabText: { fontSize: 13, fontWeight: '600' },
  wallpaper: { margin: 8, marginBottom: 0, padding: 14, borderRadius: 17, alignItems: 'center' },
  widget: { width: '100%', maxWidth: 420, padding: 16, borderRadius: 24 },
  title: { fontSize: 13, marginBottom: 8 },
  line: { minHeight: 32, verticalAlign: 'middle', fontSize: 16 },
});
