/** A short settings directory organized around listening, interface and maintenance. */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { SettingsDestinationRow } from '@/components/SettingsCategoryPage';
import SettingsDirectorySearch from '@/components/SettingsDirectorySearch';
import { SettingRow, SettingsGroup, SettingsSafeArea, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { SETTINGS_HOME_GROUPS, SETTINGS_MAINTENANCE_GROUP } from '@/lib/settingsNavigation';
import { useAuthStore } from '@/store/auth';
import { anyDownloads, useDownloads } from '@/store/downloads';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { useTheme } from '@/theme';

export default function SettingsScreen({ asTab = false }: { asTab?: boolean }) {
  const theme = useTheme();
  const router = useRouter(), t = useT();
  useSettings((s) => s.appFont);
  const auth = useAuthStore((s) => s.auth), offline = useAuthStore((s) => s.offline);
  const [accountExpanded, setAccountExpanded] = useState(offline && !!auth);
  const logout = useAuthStore((s) => s.logout), goOnline = useAuthStore((s) => s.goOnline), goOffline = useAuthStore((s) => s.goOffline);
  const hasDownloads = useDownloads((s) => !s.hydrated || anyDownloads(s));
  const downloading = useDownloads((s) => s.queue.reduce((count, item) => count + Number(item.status === 'downloading'), 0));
  const toast = useToast((s) => s.show);
  const serverOffline = offline && !!auth;
  const local = offline && !auth;
  const accountDetail = local ? t('Local profile') : serverOffline ? t('Offline') : auth?.username;
  const downloadDetail = downloading > 0 && !offline ? t('Downloading · {n}', { n: downloading }) : undefined;

  return <SettingsSafeArea directory>
    <View style={settingsStyles.pane}>
      <SettingsDirectorySearch asTab={asTab} renderDirectory={(recent) => <>
        {recent}
        {SETTINGS_HOME_GROUPS.map((group) => <SettingsGroup compact iconInset key={group.title} title={t(group.title)}>
          {group.title === 'Library' && <>
            <SettingRow compact label={t('Account & connection')} right={accountDetail}
              icon={local ? 'phone-portrait-outline' : 'person-outline'} iconColor={theme.accent} chevron
              expanded={accountExpanded} onPress={() => setAccountExpanded((expanded) => !expanded)} />
            {accountExpanded ? <>
              {auth ? <SettingRow compact label={t('Server account')} icon="person-outline"
                description={serverOffline ? t('Offline · your downloads') : undefined}
                right={serverOffline ? auth.username : undefined}
                chevron onPress={() => router.push('/settings/account')} /> : null}
              {auth && (serverOffline || hasDownloads) ? <SwitchList options={[{
                label: t('Offline mode'), value: serverOffline,
                onChange: (on) => { if (on) { void goOffline(false); toast(t('Offline')); } else { void goOnline(); } router.replace('/(tabs)'); },
              }]} /> : null}
              {auth ? <SettingRow compact label={t('Network')} icon="git-network-outline" chevron onPress={() => router.push('/settings/network')} /> : null}
              <SettingRow compact label={local ? t('Exit local mode') : t('Change profile')} icon="people-outline" chevron onPress={() => logout()} />
            </> : null}
          </>}
          {group.rows.filter((item) => !(local && item.serverOnly)).map((item) =>
            <SettingsDestinationRow key={item.route} item={item} right={item.route === '/settings/download-manager' ? downloadDetail : undefined} />)}
        </SettingsGroup>)}
        <SettingsGroup compact iconInset title={t(SETTINGS_MAINTENANCE_GROUP.title)}>
          {SETTINGS_MAINTENANCE_GROUP.rows.map((item) => <SettingsDestinationRow key={item.route} item={item} />)}
        </SettingsGroup>
      </>} />
    </View>
  </SettingsSafeArea>;
}
