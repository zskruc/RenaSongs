/** Settings › Library: scanning, server libraries and cache clearing. */
import { DockScrollView } from '@/components/DockScrollView';
import { ProfileStorage } from '@/components/storage/ProfileStorage';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { MenuGlassCardFrame, MenuGlassCardHeader } from '@/components/MenuGlassCard';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';

import { localInfo, rescanLocal } from '@/api/data';
import { formatDateTime } from '@/lib/format';
import { getScanStatus, startScan } from '@/api/backend';
import { Field, SettingRow, SettingsGroup, SettingsPage, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { usePopupMorphPresence } from '@/hooks/usePopupMorphPresence';
import { clearExportCache } from '@/lib/exportSong';
import { ensureAudioPermission, folderNameFromUri, pickFolder } from '@/lib/localLibrary';
import { queryClient } from '@/lib/query';
import { useAuthStore } from '@/store/auth';
import { profileKeyOf, useLibraries } from '@/store/libraries';
import { useToast } from '@/store/toast';
import { useSettings } from '@/store/settings';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';

export default function LibrarySettings() {
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const t = useT();
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline);
  const local = offline && !auth;
  const language = useSettings((s) => s.language);
  const source = useAuthStore((s) => s.offlineSource);
  const setSource = useAuthStore((s) => s.setOfflineSource);
  const setFolders = useAuthStore((s) => s.setOfflineFolders);
  const toast = useToast((s) => s.show);
  // Server libraries (Navidrome multi-library): one switch per folder.
  const foldersMap = useLibraries((s) => s.folders);
  const disabledMap = useLibraries((s) => s.disabled);
  const setEnabled = useLibraries((s) => s.setEnabled);
  const profileKey = profileKeyOf(auth);
  const folders = profileKey ? foldersMap[profileKey] ?? [] : [];
  const disabled = new Set(profileKey ? disabledMap[profileKey] ?? [] : []);
  const enabledCount = folders.filter((f) => !disabled.has(f.id)).length;

  useEffect(() => {
    if (auth) void useLibraries.getState().load(auth);
  }, [auth]);

  function toggleLibrary(id: string, enabled: boolean) {
    if (!auth) return;
    // Never turn all off: at least one visible library.
    if (!enabled && enabledCount <= 1) {
      toast(t('Keep at least one library on'));
      return;
    }
    setEnabled(auth, id, enabled);
  }

  const info = useQuery({ queryKey: ['localInfo', source], queryFn: localInfo, enabled: local });
  const [rescanning, setRescanning] = useState(false);
  const [changing, setChanging] = useState(false);
  const sourcePopup = usePopupMorphPresence(changing);
  const closeSource = () => sourcePopup.close(() => setChanging(false));

  async function chooseFolder() {
    const uri = await pickFolder();
    if (!uri) return;
    await setSource({ mode: 'folder', uris: [uri] });
    closeSource();
    toast(t('Source updated'));
  }

  async function chooseDevice() {
    const ok = await ensureAudioPermission();
    if (!ok) {
      toast(t('We need permission to read your device music.'));
      return;
    }
    await setSource({ mode: 'device' });
    closeSource();
    toast(t('Source updated'));
  }

  const folderUris = source?.mode === 'folder' ? source.uris : [];

  async function addFolder() {
    const uri = await pickFolder();
    if (!uri) return;
    if (folderUris.includes(uri)) {
      toast(t('That folder is already there'));
      return;
    }
    await setFolders([...folderUris, uri]);
    toast(t('Rescanning your music…'));
  }

  async function removeFolder(uri: string) {
    // The same rule as the server's libraries: a local profile with no folder
    // is a profile with no music, and the way out of that is choosing another
    // source, not emptying this list.
    if (folderUris.length <= 1) {
      toast(t('Keep at least one folder'));
      return;
    }
    await setFolders(folderUris.filter((u) => u !== uri));
    toast(t('Rescanning your music…'));
  }

  async function rescanNow() {
    if (rescanning) return;
    setRescanning(true);
    toast(t('Rescanning your music…'));
    try {
      await rescanLocal();
      queryClient.invalidateQueries();
      toast(t('Library updated'));
    } catch {
      toast(t("Couldn't rescan"));
    } finally {
      setRescanning(false);
    }
  }

  const { data: scan, refetch: refetchScan } = useQuery({
    queryKey: ['scanStatus', profileKey, auth?.serverUrl],
    queryFn: () => getScanStatus(auth!),
    enabled: !!auth && !offline,
    // While the server is scanning, the count refreshes itself.
    refetchInterval: (query) => (query.state.data?.scanning ? 2000 : false),
  });
  const lastScan = typeof scan?.lastScan === 'string' ? Date.parse(scan.lastScan) : NaN;

  async function scanNow() {
    if (!auth || offline) return;
    try {
      await startScan(auth);
      toast(t('Scan started'));
      if (useAuthStore.getState().auth !== auth || useAuthStore.getState().offline) return;
      setTimeout(() => {
        if (useAuthStore.getState().auth === auth && !useAuthStore.getState().offline) void refetchScan();
      }, 1500);
    } catch {
      toast(t("Couldn't start the scan"));
    }
  }

  async function clearCache() {
    queryClient.clear();
    // The copy left behind by the last "send to another app" counts as cache
    // too, and it is the biggest thing in it: a whole song.
    const exportsCleared = clearExportCache();
    const results = await Promise.allSettled([Image.clearMemoryCache(), Image.clearDiskCache()]);
    toast(exportsCleared && results.every((r) => r.status === 'fulfilled' && r.value)
      ? t('Cache cleared') : t('Some temporary files could not be cleared. Try again.'));
  }

  return (
    <SettingsPage title={local ? t('Local music') : t('Library')}>
      <DockScrollView contentContainerStyle={settingsStyles.content}>
        {local ? (
          <>
            <SettingsGroup title={t('Local music')}>
            <Field
              label={t('Source')}
              value={source?.mode === 'folder' ? t('Folder') : t('Device')}
            />
            </SettingsGroup>
            {source?.mode === 'folder' ? (
              <SettingsGroup title={t('Music folders')}>
                {folderUris.map((uri) => (
                  <View key={uri} style={settingsStyles.row}>
                    <Icon name="folder-outline" size={20} color={colors.text} />
                    <View style={settingsStyles.rowLabelBox}>
                      <Text style={settingsStyles.rowLabel} numberOfLines={1}>
                        {folderNameFromUri(uri)}
                      </Text>
                    </View>
                    <GlassPressable
                      hitSlop={12}
                      accessibilityRole="button"
                      accessibilityLabel={t('Remove')}
                      onPress={() => removeFolder(uri)}
                    >
                      <Icon name="close" size={20} color={colors.textMuted} />
                    </GlassPressable>
                  </View>
                ))}
                <SettingRow icon="add" label={t('Add another folder')} onPress={addFolder} />
              </SettingsGroup>
            ) : null}
            <SettingsGroup title={t('Scan')}>
            <Field label={t('Songs')} value={(info.data?.songs ?? 0).toLocaleString(language)} />
            <Field label={t('Last checked')} value={info.data?.checkedAt ? formatDateTime(info.data.checkedAt, language) : t('Not checked yet')} />
            <SettingRow
              icon="refresh"
              label={rescanning ? t('Rescanning your music…') : t('Rescan')}
              onPress={rescanNow}
            />
            <SettingRow icon="pricetag-outline" label={t('Reread embedded tags')} chevron
              onPress={() => router.push({ pathname: '/metadata/bulk', params: { method: 'embedded' } })} />
            <SettingRow icon="swap-horizontal" label={t('Change source')} onPress={() => setChanging(true)} />
            </SettingsGroup>
          </>
        ) : (
          <>
            {/* The first title sticks to the header (no section margin). */}
            <SettingsGroup title={t('Scan')}>
            <Field
              label={t('Scan status')}
              value={scan?.scanning ? t('Scanning…') : t('{n} items', { n: scan?.count ?? 0 })}
            />
            {Number.isFinite(lastScan) && lastScan > 0 ? <Field label={t('Last scan')} value={formatDateTime(lastScan, language)} /> : null}
            <SettingRow icon="refresh" label={t('Scan now')} onPress={scanNow} disabled={offline} />
            </SettingsGroup>

            {folders.length >= 2 ? (
              <SettingsGroup title={t('Libraries')} description={t('Choose which libraries appear across the app.')}>

                <SwitchList
                  options={folders.map((f) => ({
                    label: f.name,
                    value: !disabled.has(f.id),
                    onChange: (v) => toggleLibrary(f.id, v),
                  }))}
                />
              </SettingsGroup>
            ) : null}
          </>
        )}

        <SettingsGroup>
          <SettingRow icon="cloud-outline" label={t('OpenList music')} chevron onPress={() => router.push('/openlist')} />
        </SettingsGroup>
        {local && <ProfileStorage />}
        <SettingsGroup title={t('Storage')}>
          <SettingRow icon="trash-outline" label={t('Clear cache')}
            description={t('Clear shared browsing data, temporary images and exports across profiles. Keep downloads, offline covers and local edits.')}
            onPress={clearCache} />
        </SettingsGroup>
      </DockScrollView>

      <Modal
        transparent
        statusBarTranslucent
        animationType="none"
        visible={sourcePopup.mounted}
        onShow={sourcePopup.animation.onModalShow}
        onRequestClose={closeSource}
      >
        <MenuGlassCardFrame onClose={closeSource} motion={sourcePopup.animation.motion}
          backdropStyle={sourcePopup.animation.backdropStyle} cardStyle={sourcePopup.animation.sheetStyle} onLayout={sourcePopup.animation.onSheetLayout}>
          <MenuGlassCardHeader title={t('Where should we get your music?')} onClose={closeSource} />
          <ScrollView style={{ flexShrink: 1, minHeight: 0 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
            <GlassPressable buttonMaterial={false} radius={radius.md} variant="regular" style={sheetStyles.option} onPress={chooseFolder}>
              <Icon name="folder-outline" size={26} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={sheetStyles.optionTitle}>{t('Choose a folder (recommended)')}</Text>
                <Text style={sheetStyles.optionSub}>{t('Only the music in the folder you choose.')}</Text>
              </View>
            </GlassPressable>

            <GlassPressable buttonMaterial={false} radius={radius.md} variant="regular" style={sheetStyles.option} onPress={chooseDevice}>
              <Icon name="phone-portrait-outline" size={26} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={sheetStyles.optionTitle}>{t('Scan the whole phone')}</Text>
                <Text style={sheetStyles.optionSub}>{t('All the music on your device.')}</Text>
              </View>
            </GlassPressable>
          </ScrollView>
        </MenuGlassCardFrame>
      </Modal>
    </SettingsPage>
  );
}

const sheetStyles = themed((colors) => ({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    backgroundColor: colors.surfaceHighlight,
    borderRadius: radius.md,
    padding: spacing.lg,
  },
  optionTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  optionSub: { color: colors.textSecondary, fontSize: fontSize.sm, marginTop: 2 },
}));
