import { useQuery } from '@tanstack/react-query';
import { useIsFocused, useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { homeListeningTotals } from '@/lib/listeningDb';
import { listeningDurationParts } from '@/lib/listeningPresentation';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useSettings } from '@/store/settings';
import { fontSize, spacing, themed, useTheme } from '@/theme';

/** Only the summary is needed on Home. Opening the dashboard loads the rankings. */
export function HomeListeningStats() {
  const t = useT(), router = useRouter(), theme = useTheme();
  const language = useSettings((s) => s.language);
  const profile = useAuthStore(profileScopeId), focused = useIsFocused();
  const { data } = useQuery({
    queryKey: ['home-listening-totals', profile],
    enabled: focused, staleTime: 60_000, retry: false, networkMode: 'always',
    queryFn: () => homeListeningTotals(profile),
  });
  const duration = listeningDurationParts(data?.seconds ?? 0, language);
  const metrics = data && [
    [duration.value, t(duration.unit)],
    [data.activeDays.toLocaleString(language), t('Active days')],
    [data.songs.toLocaleString(language), t('Songs')],
  ];
  return <Pressable accessibilityRole="button" onPress={() => router.push('/settings/listening-stats')} style={styles.panel}>
    <View style={styles.header}>
      <Text style={styles.title}>{t('Listening statistics')}</Text>
      <Icon name="chevron-forward" size={18} color={theme.textSecondary} />
    </View>
    {metrics ? <View style={styles.row}>
      {metrics.map(([value, unit]) => <View key={unit} style={styles.metric}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={styles.value}>{value}</Text>
        <Text style={styles.label}>{unit}</Text>
      </View>)}
    </View> : null}
  </Pressable>;
}

const styles = themed((colors) => ({
  panel: { padding: spacing.lg, marginHorizontal: spacing.lg, marginBottom: spacing.xl, borderRadius: 20, backgroundColor: colors.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: colors.text, fontSize: fontSize.lg, fontWeight: '600', flexShrink: 1 },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  metric: { flex: 1, gap: spacing.xs },
  value: { color: colors.text, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  label: { color: colors.textSecondary, fontSize: fontSize.sm },
}));
