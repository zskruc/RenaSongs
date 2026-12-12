import { useState } from 'react';

import { DockScrollView } from '@/components/DockScrollView';
import { SettingRow, SettingsGroup, SettingsPage, settingsStyles, SliderRow } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { trackTransitionKey, validTrackTransition, type TrackTransition } from '@/lib/trackTransition';
import { formatLyricTimestamp } from '@/lib/lyricEditing';
import { usePlaybackAdaptations } from '@/store/playbackAdaptations';
import { currentTrackTransitionPair, previewTrackTransition, usePlayerStore } from '@/store/player';
import { useToast } from '@/store/toast';

const format = (sec: number) => formatLyricTimestamp(sec * 1000);
const round = (sec: number) => Math.floor(sec * 10) / 10;

export default function TransitionEditor() {
  const t = useT();
  const state = usePlaybackAdaptations();
  const [target] = useState(() => ({ key: state.key, pair: currentTrackTransitionPair() }));
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<TrackTransition>();
  const nowPlayingId = usePlayerStore((player) => player.queue[player.index]?.id);
  const pair = target.key === state.key ? target.pair : null;
  if (!pair) return <SettingsPage title={t('Track transition')}>
    <DockScrollView contentContainerStyle={settingsStyles.content}>
      <SettingRow label={t('Play two local or downloaded songs to edit their transition')} />
    </DockScrollView>
  </SettingsPage>;
  const fromDuration = pair.from.duration!, toDuration = pair.to.duration!;
  const saved = state.transitions.get(trackTransitionKey(pair.from.id, pair.to.id));
  const fadeLimit = Math.min(12, round(fromDuration - 1), round(toDuration - 1));
  const defaultFade = Math.min(5, fadeLimit);
  const value = draft ?? saved ?? { outgoingSec: round(fromDuration - defaultFade), incomingSec: 0, fadeSec: defaultFade };
  const maxIncoming = round(toDuration - value.fadeSec - 1);
  const valid = validTrackTransition(value, fromDuration, toDuration);
  const update = (work: Promise<void>, message: string) => {
    setSaving(true);
    void work.then(() => { setDraft(undefined); useToast.getState().show(message); })
      .catch(() => useToast.getState().show(t('Couldn’t save playback preferences'))).finally(() => setSaving(false));
  };

  return <SettingsPage title={t('Track transition')}>
    <DockScrollView contentContainerStyle={settingsStyles.content}>
      <SettingsGroup title={t('Song pair')}>
        <SettingRow label={pair.from.title} description={pair.from.artist} icon="musical-note-outline" />
        <SettingRow label={pair.to.title} description={pair.to.artist} icon="play-skip-forward-outline" />
      </SettingsGroup>
      <SettingsGroup title={t('Crossfade')}>
        <SliderRow label={t('Start fading out at')} value={value.outgoingSec} min={1} max={round(fromDuration - value.fadeSec)} step={0.1}
          formatValue={format} onChange={(outgoingSec) => setDraft({ ...value, outgoingSec })} />
        <SliderRow label={t('Start the next song at')} value={value.incomingSec} max={Math.max(0.1, maxIncoming)} step={0.1} disabled={maxIncoming <= 0}
          formatValue={format} onChange={(incomingSec) => setDraft({ ...value, incomingSec })} />
        <SliderRow label={t('Fade duration')} value={value.fadeSec} min={1} max={fadeLimit} step={0.1} formatValue={(sec) => `${sec.toFixed(1)} s`}
          onChange={(fadeSec) => setDraft({ fadeSec, outgoingSec: Math.min(value.outgoingSec, round(fromDuration - fadeSec)), incomingSec: Math.min(value.incomingSec, round(toDuration - fadeSec - 1)) })} />
      </SettingsGroup>
      <SettingsGroup>
        <SettingRow label={t('Preview transition')} description={t('Jump to four seconds before the transition in the current queue.')}
          icon="play-outline" disabled={!valid || nowPlayingId !== pair.from.id} onPress={() => {
            if (!previewTrackTransition(pair.from.id, pair.to.id, value)) useToast.getState().show(t('This transition is unavailable in the current queue'));
          }} />
        <SettingRow label={t('Save transition')} icon="checkmark-outline" disabled={saving || !state.ready || !valid}
          onPress={() => update(state.setTransition(pair.from, pair.to, value), t('Transition saved'))} />
        {saved ? <SettingRow label={t('Remove transition')} icon="trash-outline" destructive disabled={saving}
          onPress={() => update(state.setTransition(pair.from, pair.to), t('Transition removed'))} /> : null}
      </SettingsGroup>
    </DockScrollView>
  </SettingsPage>;
}
