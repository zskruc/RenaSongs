import { useIsFocused } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SettingRow, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import { readRadioHistory } from '@/lib/radioHistory';
import { radioHistoryCsv, type RadioHistoryEntry } from '@/lib/radioHistoryFormat';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import { colors, spacing, useTheme } from '@/theme';

export default function RadioHistoryScreen() {
  const scope = useAuthStore(profileScopeId);
  const focused = useIsFocused();
  const t = useT();
  const theme = useTheme();
  const dockScroll = useLiquidDockScrollHandler();
  const bottom = useScreenBottomPadding();
  const [exporting, setExporting] = useState(false);
  const history = useQuery({
    queryKey: ['radio-broadcast-history', scope], queryFn: () => readRadioHistory(scope),
    enabled: focused, refetchInterval: focused ? 15_000 : false,
  });
  async function exportHistory() {
    if (exporting) return;
    setExporting(true);
    try {
      const collection = await readRadioHistory(scope);
      if (scope !== profileScopeId() || !collection.length) return;
      if (!await Sharing.isAvailableAsync()) throw new Error('Sharing is unavailable');
      if (scope !== profileScopeId()) return;
      const directory = new Directory(Paths.cache, 'radio-history');
      directory.create({ intermediates: true, idempotent: true });
      for (const old of directory.list()) {
        if (old instanceof File && (old.modificationTime ?? Date.now()) < Date.now() - 86_400_000) {
          try { old.delete(); } catch { /* A receiving app can still own it. */ }
        }
      }
      const file = new File(directory, `RenaSongs-radio-${Date.now()}.csv`);
      file.create();
      file.write(radioHistoryCsv(collection));
      await Sharing.shareAsync(file.uri, { mimeType: 'text/csv' });
    } catch {
      if (scope === profileScopeId()) useToast.getState().show(t("Couldn't complete the action"));
    } finally {
      setExporting(false);
    }
  }
  return (
    <SettingsPage title={t('Radio track history')}>
      <Animated.FlatList<RadioHistoryEntry> data={history.data ?? []} keyExtractor={(row) => String(row.id)}
        contentContainerStyle={[settingsStyles.content, { paddingBottom: bottom }]}
        onScroll={dockScroll} scrollEventThrottle={16}
        ListHeaderComponent={<>
          <SettingRow label={t('Export CSV')} icon="download-outline" disabled={exporting || !history.data?.length} onPress={exportHistory} />
          <Text style={settingsStyles.sectionDescription}>{t('Only stations that broadcast track information appear here.')}</Text>
        </>}
        ListEmptyComponent={history.isPending ? <ActivityIndicator color={theme.accent} />
          : history.isError ? <SettingRow label={t('Retry')} onPress={() => void history.refetch()} />
            : <Text style={settingsStyles.sectionDescription}>{t('No radio tracks yet')}</Text>}
        renderItem={({ item }) => (
          <View style={{ paddingVertical: spacing.sm, borderBottomColor: theme.border, borderBottomWidth: 1 }}>
            <Text numberOfLines={2} style={settingsStyles.rowLabel}>{item.title}</Text>
            <Text numberOfLines={1} style={settingsStyles.rowDescription}>{[item.artist, item.station].filter(Boolean).join(' · ')}</Text>
            <Text style={{ color: colors.textMuted }}>{new Date(item.heardAt).toLocaleString()}</Text>
          </View>
        )}
      />
    </SettingsPage>
  );
}
