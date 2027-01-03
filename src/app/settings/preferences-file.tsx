import { useState } from 'react';
import { DockScrollView } from '@/components/DockScrollView';
import { Dialog } from '@/components/Dialog';
import { SettingRow, SettingsGroup, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { applySettingsFile, fromThisAccount, pickSettingsFile, shareSettingsFile, type SettingsFile } from '@/lib/settingsFile';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';

export default function PreferencesFileSettings() {
  const t = useT(), toast = useToast((s) => s.show);
  const resetToDefaults = useSettings((s) => s.resetToDefaults);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, setPending] = useState<SettingsFile | null>(null);
  const [importing, setImporting] = useState(false);
  const importMessage = [
    t('Your preferences will be replaced by the ones in the file. Your language and accounts stay.'),
    pending?.equalizer && t('The equalizer curve will be adapted to this device.'),
    pending?.library && (fromThisAccount(pending.library)
      ? t('Pins and playlist groups will be merged with this account.')
      : t('Pins and playlist groups belong to a different account and will be skipped.')),
  ].filter(Boolean).join('\n\n');
  return <SettingsPage title={t('Settings backup & reset')}>
    <DockScrollView contentContainerStyle={settingsStyles.content}>
      <SettingsGroup title={t('Backup & restore')} description={t('Back up preferences and equalizer settings. Pins and playlist groups merge only on the same server account.')}>
        <SettingRow disabled={importing} icon="share-outline" label={t('Export settings')} onPress={() => {
          shareSettingsFile().then((ok) => { if (!ok) toast(t("Couldn't export the settings")); }).catch(() => toast(t("Couldn't export the settings")));
        }} />
        <SettingRow disabled={importing} icon="download-outline" label={t('Import settings')} onPress={() => {
          pickSettingsFile().then((settings) => { if (settings) setPending(settings); }).catch(() => toast(t("Couldn't read this settings file")));
        }} />
      </SettingsGroup>
      <SettingsGroup title={t('Reset preferences')} description={t('Your preferences will go back to their defaults. Your language stays.')}>
        <SettingRow disabled={importing} icon="arrow-undo-outline" label={t('Restore default settings')} destructive onPress={() => setConfirmReset(true)} />
      </SettingsGroup>
    </DockScrollView>
    <Dialog visible={confirmReset} title={t('Restore default settings')} message={t('Your preferences will go back to their defaults. Your language stays.')}
      confirmLabel={t('Restore')} onCancel={() => setConfirmReset(false)} onConfirm={() => { setConfirmReset(false); resetToDefaults(); toast(t('Settings restored')); }} />
    <Dialog visible={pending !== null} title={t('Import settings')} message={importMessage}
      confirmLabel={t('Import')} onCancel={() => setPending(null)} onConfirm={() => {
        if (!pending || importing) return;
        setPending(null);
        setImporting(true);
        applySettingsFile(pending).then(() => toast(t('Settings imported')))
          .catch(() => toast(t("Couldn't import the settings"))).finally(() => setImporting(false));
      }} />
  </SettingsPage>;
}
