import { useContext, useMemo, useState } from 'react';
import { FlatList, Text } from 'react-native';

import { SettingRow, SettingsGroup, SettingsPage, settingsStyles, SwitchList } from '@/components/SettingsUI';
import { SettingsScrollPaddingContext } from '@/components/SettingsScrollPaddingContext';
import { useT } from '@/i18n';
import { usePlaybackAdaptations } from '@/store/playbackAdaptations';
import { useToast } from '@/store/toast';

export default function PlaybackAssistsSettings() {
  const t = useT();
  return <SettingsPage title={t('Playback assists')}><PlaybackAssistsList /></SettingsPage>;
}

function PlaybackAssistsList() {
  const t = useT(), state = usePlaybackAdaptations();
  const [saving, setSaving] = useState(false);
  const dislikes = useMemo(() => [...state.disliked.values()].sort((a, b) => a.title.localeCompare(b.title)), [state.disliked]);
  const bottom = useContext(SettingsScrollPaddingContext);
  const save = (work: Promise<void>) => {
    setSaving(true);
    void work.catch(() => useToast.getState().show(t('Couldn’t save playback preferences'))).finally(() => setSaving(false));
  };

  return <FlatList data={dislikes} keyExtractor={(song) => song.id} contentContainerStyle={[settingsStyles.content, bottom === undefined ? null : { paddingBottom: bottom }]}
      ListHeaderComponent={<>
        <SwitchList options={[
          { label: t('Fill missing artwork during playback'), description: t('Look up an exact album match and save its cover in this app.'), value: state.autoCover,
            disabled: !state.ready || saving, onChange: (value) => save(state.setOption('autoCover', value)) },
          { label: t('Suggest checking lyric timing'), description: t('Show a shortcut to lyric timing tools when the timestamps extend well past the track.'), value: state.lyricTimingPrompt,
            disabled: !state.ready || saving, onChange: (value) => save(state.setOption('lyricTimingPrompt', value)) },
        ]} />
        <SettingsGroup title={t('Disliked songs')} description={t('Skipped in automatic playback. You can still play these songs directly.')}>
          {!state.ready ? <SettingRow label={t('Load playback preferences')} onPress={() => save(state.hydrate())} disabled={saving} /> : null}
        </SettingsGroup>
      </>}
      ListEmptyComponent={state.ready ? <Text style={settingsStyles.sectionDescription}>{t('No disliked songs')}</Text> : null}
      renderItem={({ item }) => <SettingRow label={item.title} description={item.artist} right={t('Undo dislike')}
        disabled={saving} onPress={() => save(state.setDisliked(item, false))} />} />;
}
