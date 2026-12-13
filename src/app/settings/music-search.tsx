import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SettingsPage, SettingRow, SettingsGroup, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { DockScrollView } from '@/components/DockScrollView';
import { useT } from '@/i18n';
import { Dialog } from '@/components/Dialog';
import { ownsRecentSearches, useRecentSearches } from '@/store/recentSearches';
import { useSettings } from '@/store/settings';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useLibraries } from '@/store/libraries';
import { musicIndexIdentity, musicIndexStatus, rebuildMusicIndex } from '@/lib/musicDiscoveryIndex';
import { colors } from '@/theme';
export default function MusicSearchSettings() {
  useAuthStore((s) => s.auth); useAuthStore((s) => s.offline); useAuthStore((s) => s.offlineSource); useLibraries((s) => s.disabled);
  const identity = musicIndexIdentity();
  return <MusicSearchSettingsContent key={`${identity.profile}|${identity.source}`} />;
}
function MusicSearchSettingsContent() {
  useAuthStore((s) => s.auth); useAuthStore((s) => s.offline); useAuthStore((s) => s.offlineSource); useLibraries((s) => s.disabled);
  const identity = musicIndexIdentity(), t = useT(), controller = useRef<AbortController | null>(null);
  const saveSearchHistory = useSettings((s) => s.saveSearchHistory);
  const setSaveSearchHistory = useSettings((s) => s.setSaveSearchHistory);
  const preferencesReady = useSettings((s) => s.hydrated);
  const clearSearchHistory = useRecentSearches((s) => s.clear);
  const hasSearchHistory = useRecentSearches((s) => ownsRecentSearches(s.owner) && s.items.length > 0);
  const [clearOwner, setClearOwner] = useState<string | null>(null);
  const [count, setCount] = useState(0), [building, setBuilding] = useState(false), [error, setError] = useState(false);
  const status = useQuery({ queryKey: ['musicDiscoveryIndex', identity.profile, identity.source], queryFn: () => musicIndexStatus(identity) });
  const queryClient = useQueryClient();
  useEffect(() => () => { controller.current?.abort(); controller.current = null; }, [identity.profile, identity.source]);
  async function rebuild(forceFull = false) {
    if (controller.current) return;
    const request = new AbortController(); controller.current = request; setBuilding(true); setError(false); setCount(0);
    try {
      await rebuildMusicIndex(identity, request.signal, (value) => { if (controller.current === request) setCount(value); }, forceFull);
      await Promise.all([status.refetch(), queryClient.invalidateQueries({ queryKey: ['indexedMusicSearch', identity.profile, identity.source] })]);
    }
    catch { if (!request.signal.aborted) setError(true); }
    finally { if (controller.current === request) { controller.current = null; setBuilding(false); } }
  }
  return <SettingsPage title={t('Music search index')}><DockScrollView contentContainerStyle={settingsStyles.content}>
    <SettingsGroup title={t('Search history')}>
      <SwitchList options={[{ label: t('Save search history'), value: saveSearchHistory,
        disabled: !preferencesReady, onChange: setSaveSearchHistory }]} />
      <SettingRow label={t('Clear search history')} disabled={!hasSearchHistory} onPress={() => setClearOwner(profileScopeId())} />
    </SettingsGroup>
    <Text style={settingsStyles.sectionDescription}>{t('Build a device-only metadata index for full pinyin, initials, file paths and listening intentions. No audio or artwork is downloaded. Rebuild after changing your library.')}</Text>
    <SettingsGroup><SettingRow label={t('Indexed songs')} right={String(status.data?.count ?? 0)} />
      <SettingRow label={t('Last indexed')} right={status.data?.updatedAt ? new Date(status.data.updatedAt).toLocaleString() : t('Not yet indexed')} />
      <SettingRow label={t(building ? 'Cancel indexing' : 'Build or refresh index')} onPress={() => building ? controller.current?.abort() : void rebuild()} />
      {status.data?.updatedAt ? <SettingRow label={t('Rebuild full music index')} disabled={building} onPress={() => void rebuild(true)} /> : null}
    </SettingsGroup>
    {building ? <View style={{ flexDirection: 'row', gap: 12 }}><ActivityIndicator color={colors.accent} /><Text style={{ color: colors.text }}>{t('Reading library: {n} songs', { n: count })}</Text></View> : null}
    {error ? <Text style={{ color: colors.text }}>{t('Indexing failed. Your previous complete index has been kept.')}</Text> : null}
    <Text style={settingsStyles.sectionDescription}>{t('Examples: zhoujielun or zjl finds 周杰伦. Paths only match metadata exposed by your music source. Searches use the last complete index and never a partial build.')}</Text>
  </DockScrollView>
    <Dialog visible={clearOwner === profileScopeId()} title={t('Clear search history?')}
      confirmLabel={t('Clear')} destructive onCancel={() => setClearOwner(null)}
      onConfirm={() => {
        if (clearOwner === profileScopeId()) clearSearchHistory();
        setClearOwner(null);
      }} />
  </SettingsPage>;
}
