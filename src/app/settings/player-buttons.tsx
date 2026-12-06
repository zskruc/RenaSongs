/** Settings › Player › Bottom row. */
import { PlayerButtonsEditor } from '@/components/PlayerButtonsEditor';
import { ScreenHeader, SettingsSafeArea } from '@/components/SettingsUI';
import { useT } from '@/i18n';

export default function PlayerButtonsSettings() {
  const t = useT();
  return (
    <SettingsSafeArea>
      <ScreenHeader title={t('Bottom row')} />
      <PlayerButtonsEditor />
    </SettingsSafeArea>
  );
}
