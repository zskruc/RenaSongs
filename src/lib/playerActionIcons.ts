import type Icon from '@/components/Icon';
import type { PlayerAction } from './playerControlLayout';

/** Shared by the editor, its small preview and the actual player shortcuts. */
export const PLAYER_ACTION_ICONS: Record<PlayerAction, keyof typeof Icon.glyphMap> = {
  favorite: 'star-outline', lyrics: 'mic-outline', output: 'laptop-outline', queue: 'list-outline',
  shuffle: 'shuffle', repeat: 'repeat', sleep: 'moon-outline', speed: 'speedometer-outline',
  equalizer: 'options-outline', addToPlaylist: 'add-circle-outline', comments: 'chatbubbles-outline',
  abRepeat: 'sync-outline',
};
export const PLAYER_ACTION_LABELS: Record<PlayerAction, string> = {
  favorite: 'Favorite', lyrics: 'Lyrics', output: 'Devices', queue: 'View queue',
  shuffle: 'Shuffle', repeat: 'Repeat', sleep: 'Sleep timer', speed: 'Playback speed',
  equalizer: 'Equalizer', addToPlaylist: 'Add to a playlist', comments: 'View comments',
  abRepeat: 'A–B repeat',
};
