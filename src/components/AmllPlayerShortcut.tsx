import { useRef } from 'react';
import { View } from 'react-native';

import { canGoIntoPlaylist, type Song } from '@/api/data';
import { MediaButton } from '@/components/AmllPlayerControls';
import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import { PLAYER_ACTION_ICONS, PLAYER_ACTION_LABELS } from '@/lib/playerActionIcons';
import type { PlayerAction } from '@/lib/playerControlLayout';
import { pushOnce } from '@/lib/pushOnce';
import { isAudiobookTrack } from '@/store/albumProgress';
import { useEqualizer } from '@/store/equalizer';
import { currentSong, currentTrackTuning, spokenSettingsKey, usePlayerStore } from '@/store/player';
import { usePodcastPreferences } from '@/store/podcastPreferences';
import { useSettings } from '@/store/settings';
import { usePlaylistPicker } from '@/store/playlistPicker';
import { useRepeatSection } from '@/store/repeatRange';
import { canShowComments, openComments } from '@/store/songComments';

type Shortcut = Exclude<PlayerAction, 'favorite'>;
interface Props {
  action: Shortcut;
  location: 'header' | 'edge' | 'bar';
  song: Song;
  active: boolean;
  showLyrics: boolean;
  canSpeed: boolean;
  remote: boolean;
  onLyrics: () => void;
  onOutput: () => void;
  onSleep: () => void;
  onSpeed: () => void;
}

/** Subscribe only to the state indicated by this button. Playback ticks should
 * never rebuild the shortcut layout or cause a cover transition. */
export function AmllPlayerShortcut({ action, location, song, active, showLyrics, canSpeed, remote,
  onLyrics, onOutput, onSleep, onSpeed }: Props) {
  const t = useT();
  const lastOpen = useRef(0);
  const spoken = action === 'speed' ? spokenSettingsKey(song) : undefined;
  const speed = usePodcastPreferences(s => spoken ? s.values[spoken]?.speed : undefined);
  const spokenDefault = useSettings(s => spoken ? s.spokenDefaultSpeed || undefined : undefined);
  const mode = usePlayerStore(s => {
    switch (action) {
      case 'shuffle': return s.shuffle;
      case 'repeat': return s.repeat === 'off' ? false : s.repeat;
      case 'sleep': return !!(s.sleepEndsAt || s.sleepAtSongEnd || s.sleepSongsLeft > 0);
      case 'speed': return (speed ?? spokenDefault ?? currentTrackTuning(s)?.rate ?? s.speed) !== 1;
      default: return false;
    }
  });
  const loop = useRepeatSection(s => action === 'abRepeat' && s.section?.songId === song.id);
  const eq = useEqualizer(s => action === 'equalizer' && s.enabled);
  const selected = !!mode || loop || eq || (action === 'lyrics' && showLyrics) || (action === 'output' && remote);
  const available = action === 'speed' ? canSpeed
    : action === 'comments' ? canShowComments(song) && !isAudiobookTrack(song)
    : action === 'addToPlaylist' ? canGoIntoPlaylist(song)
    : action === 'abRepeat' ? !remote && canSpeed && (!song.url || !!song.vod || !!song.cueSourceId) : true;
  const press = () => {
    const state = usePlayerStore.getState();
    if (!active || !available || currentSong(state) !== song) return;
    switch (action) {
      case 'lyrics': return onLyrics();
      case 'output': return onOutput();
      case 'queue': return pushOnce('/queue');
      case 'shuffle': return state.toggleShuffle();
      case 'repeat': return state.cycleRepeat();
      case 'sleep': return onSleep();
      case 'speed': return onSpeed();
      case 'equalizer': return pushOnce('/settings/equalizer');
      case 'addToPlaylist': return usePlaylistPicker.getState().open([song]);
      case 'comments': {
        // Serial numbers differ even on a double tap. Debounce before opening a session.
        const now = Date.now();
        if (now - lastOpen.current < 600) return;
        lastOpen.current = now;
        return pushOnce(`/song-comments?session=${openComments(song, true)}`);
      }
      case 'abRepeat': return pushOnce('/playback-range');
    }
  };
  const header = location === 'header';
  const size = location === 'bar' ? 48 : 44;
  const label = action === 'lyrics' && showLyrics ? t('Show cover')
    : action === 'repeat' && mode ? (mode === 'one' ? t('Repeat one song') : t('Repeat all songs'))
    : t(PLAYER_ACTION_LABELS[action]);
  return (
    <View style={{ opacity: !available ? .32 : selected || header ? 1 : .82 }}>
      <MediaButton kind={header ? 'menu' : 'toggle'} label={label} active={active && available}
        selected={selected} size={size} visualSize={header ? 28 : size} onPress={press}>
        <View style={{ width: header ? 28 : 34, height: header ? 28 : 34, alignItems: 'center',
          justifyContent: 'center', borderRadius: 10, backgroundColor: selected ? '#FFFFFFE6' : 'transparent' }}>
          <Icon name={action === 'repeat' && mode === 'one' ? 'repeat-outline' : PLAYER_ACTION_ICONS[action]}
            color={selected ? '#212124' : '#FFFFFF'} size={header ? 18 : 23} />
        </View>
      </MediaButton>
    </View>
  );
}
