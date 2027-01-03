import { useEffect, useState } from 'react';
import { PlayerMenuPreview } from '@/components/PlayerSettingsPreviews';
import { DockScrollView } from '@/components/DockScrollView';
import { SelectList, SettingRow, SettingsGroup, SettingsPage, SwitchList,
  settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { PLAYER_MENU_ACTIONS, type PlayerMenuKind } from '@/lib/playerMenuActions';
import { usePlayerMenuPrefs } from '@/store/playerMenuPrefs';
import { useToast } from '@/store/toast';

export default function PlayerMenuSettings() {
  const t = useT();
  const [kind, setKind] = useState<PlayerMenuKind>('music');
  const hidden = usePlayerMenuPrefs((state) => state.hidden[kind]);
  const hydrated = usePlayerMenuPrefs((state) => state.hydrated);
  useEffect(() => { void usePlayerMenuPrefs.getState().hydrate(); }, []);
  const save = (write: Promise<void>) => void write.catch(() => {
    useToast.getState().show(t("Couldn't save changes"));
  });

  return <SettingsPage title={t('Customize player menu')}>
    {hydrated && <PlayerMenuPreview kind={kind} hidden={hidden} />}
    <DockScrollView contentContainerStyle={settingsStyles.content}>
      <SettingsGroup>
        <SelectList
          label={t('Media type')}
          options={[
            { value: 'music', label: t('Music') },
            { value: 'podcast', label: t('Podcasts') },
            { value: 'audiobook', label: t('Audiobooks') },
          ]}
          value={kind}
          onChange={setKind}
        />
        <SettingRow label={t('Restore defaults')} disabled={!hydrated}
          onPress={() => save(usePlayerMenuPrefs.getState().reset(kind))} />
      </SettingsGroup>
      {hydrated ? <SettingsGroup title={t('More options')}>
        <SwitchList options={Object.entries(PLAYER_MENU_ACTIONS[kind]).map(([action, label]) => ({
          label: t(label),
          value: !hidden.includes(action),
          onChange: (visible) => save(usePlayerMenuPrefs.getState().setVisible(kind, action, visible)),
        }))} />
      </SettingsGroup> : null}
    </DockScrollView>
  </SettingsPage>;
}
