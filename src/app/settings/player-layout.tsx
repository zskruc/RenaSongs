import { useLocalSearchParams } from 'expo-router';

import { PlayerLayoutEditor } from '@/components/PlayerLayoutEditor';
import { SettingRow, SettingsPage } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { useSettings } from '@/store/settings';

export default function PlayerLayoutSettings() {
  const t = useT();
  const classic = useSettings(state => state.playerPresentation === 'resonus');
  const setPresentation = useSettings(state => state.setPlayerPresentation);
  const { page } = useLocalSearchParams<{ page?: string }>();
  return (
    <SettingsPage title={t('Player style and controls')}>
      {classic && <SettingRow label={t('Use AMLL player')} description={t('Switch to AMLL to use this layout.')}
        onPress={() => setPresentation('amll')} />}
      <PlayerLayoutEditor initialPage={page === 'lyrics' ? 'lyrics' : 'player'} />
    </SettingsPage>
  );
}
