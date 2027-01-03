/** Settings › Player: looks and extras for the playback screen. */
import { PlayerPreviewStage } from '@/components/PlayerPreviewStage';
import { DockScrollView } from '@/components/DockScrollView';
import { PlayerPreferenceSections } from '@/components/PlayerPreferenceSections';
import { SettingRow, SettingsGroup, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';

// Stable search links from earlier versions still open the moved lyric control.
const LEGACY_LYRIC_ANCHORS = new Set([
  'Lyrics source', 'Lyrics size', 'Lyrics weight', 'Lyrics alignment',
  'Blur inactive lyrics', 'Show lyrics card', 'Lyrics background', 'Lyrics card background',
]);

export default function PlayerSettings() {
  const t = useT();
  const router = useRouter();
  const params = useLocalSearchParams<{ setting?: string; settingVisit?: string }>();

  const legacyTool = params.setting ? ({ 'Lyrics tools': '/settings/lyrics-tools', 'Long audio and bookmarks': '/settings/long-audio', 'Shuffle preference': '/settings/shuffle', 'Skip leading and trailing silence': '/settings/silence-trim' } as Record<string, string>)[params.setting] : undefined;
  if (legacyTool) return <Redirect href={legacyTool} />;
  if (params.setting && LEGACY_LYRIC_ANCHORS.has(params.setting)) {
    return <Redirect href={{ pathname: '/settings/lyrics', params: { setting: params.setting, settingVisit: params.settingVisit } }} />;
  }

  return (
    <SettingsPage title={t('Player & lyrics')}>
      <PlayerPreviewStage initial="player">
        <DockScrollView contentContainerStyle={settingsStyles.content}>
          <SettingsGroup>
            <SettingRow icon="options-outline" label={t('Customize player')} chevron onPress={() => router.push('/settings/customize-player')} />
            <SettingRow icon="chatbox-ellipses-outline" label={t('Lyrics')} chevron onPress={() => router.push('/settings/lyrics')} />
            <SettingRow icon="chatbubbles-outline" label={t('Comment services')} chevron onPress={() => router.push('/settings/comments')} />
          </SettingsGroup>
          <PlayerPreferenceSections />
        </DockScrollView>
      </PlayerPreviewStage>
    </SettingsPage>
  );
}
