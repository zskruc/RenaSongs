import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { DockScrollView } from '@/components/DockScrollView';
import { ReleaseNewsContent } from '@/components/ReleaseNewsContent';
import { SettingsPage, SettingRow, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { currentVersion, installedReleaseNotes, type Release } from '@/lib/appUpdate';
import { RELEASES_PAGE } from '@/lib/project';
import { installedReleaseContent } from '@/lib/releaseNews';
import { useSettings } from '@/store/settings';
import { colors, spacing } from '@/theme';

export default function WhatsNewSettings() {
  const t = useT(), language = useSettings((state) => state.language), version = currentVersion();
  const [result, setResult] = useState<{ version: string; release: Release | null; failed: boolean }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void installedReleaseNotes(version, controller.signal).then((release) => {
      if (!controller.signal.aborted) setResult({ version, release, failed: false });
    }).catch(() => { if (!controller.signal.aborted) setResult({ version, release: null, failed: true }); });
    return () => controller.abort();
  }, [version, retry]);
  const ready = result?.version === version;
  const release = installedReleaseContent(version, language, ready ? result.release : null);
  return <SettingsPage title={t("What's new")}>
    <DockScrollView contentContainerStyle={[settingsStyles.content, { gap: spacing.md }]}>
      {release ? <ReleaseNewsContent release={release} installed /> : !ready ? <ActivityIndicator color={colors.accent} />
        : <ReleaseNewsContent release={{ version, pageUrl: RELEASES_PAGE }} installed
          emptyMessage={result.failed ? t('Could not load release notes.') : undefined} />}
      {ready && result.failed ? <SettingRow icon="refresh-outline" label={t('Retry')} onPress={() => setRetry((value) => value + 1)} /> : null}
    </DockScrollView>
  </SettingsPage>;
}
