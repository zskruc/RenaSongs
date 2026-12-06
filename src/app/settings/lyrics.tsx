/** Lyrics display and typography; song-specific editing stays in Lyrics tools. */
import { DockScrollView } from '@/components/DockScrollView';
import { LyricsPreferenceSections } from '@/components/LyricsPreferenceSections';
import { SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';

export default function LyricsSettings() {
  const t = useT();
  return (
    <SettingsPage title={t('Lyrics')}>
      <DockScrollView contentContainerStyle={settingsStyles.content}>
        <LyricsPreferenceSections />
      </DockScrollView>
    </SettingsPage>
  );
}
