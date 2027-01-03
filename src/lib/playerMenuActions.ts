export const MUSIC_MENU_ACTIONS = {
  playlist: 'Add to a playlist',
  playNext: 'Play next',
  addToQueue: 'Add to queue',
  favorite: 'Favorite',
  playbackModes: 'Shuffle and repeat',
  album: 'Go to album',
  artist: 'Go to artist',
  download: 'Download',
  export: 'Export',
  comments: 'View comments',
  lyrics: 'Lyrics',
  lyricsTools: 'Lyrics tools',
  lyricSources: 'Lyric sources',
  lyricEditor: 'Edit and export lyrics',
  findMetadata: 'Metadata & scraping',
  localMetadata: 'Local song metadata',
  shuffleLinks: 'Linked shuffle groups',
  lyricPoster: 'Lyric poster',
  lyricTranslation: 'Offline lyric translation',
  wordAlignment: 'Align lyric words',
  repeatRange: 'A–B repeat',
  bookmarks: 'Long audio and bookmarks',
  chapters: 'Chapters and chapter stop',
  queue: 'View queue',
  devices: 'Output device',
  speed: 'Playback speed',
  mix: 'Start mix',
  rating: 'Rate',
  share: 'Share',
  sleep: 'Sleep timer',
  info: 'Song information',
  dislike: 'Dislike song',
  transition: 'Edit transition to next song',
} as const;

export const PODCAST_MENU_ACTIONS = {
  play: 'Play',
  favorite: 'Favorite',
  episodeDetails: 'Episode details',
  playNext: 'Play next',
  addToQueue: 'Add to queue',
  markPlayed: 'Mark as played',
  markUnplayed: 'Mark as unplayed',
  queue: 'View queue',
  speed: 'Playback speed',
  devices: 'Output device',
  sleep: 'Sleep timer',
  download: 'Download',
  removeDownload: 'Delete downloaded episodes',
} as const;

export const PLAYER_MENU_ACTIONS = {
  music: MUSIC_MENU_ACTIONS,
  podcast: PODCAST_MENU_ACTIONS,
  audiobook: Object.fromEntries(Object.entries(MUSIC_MENU_ACTIONS)
    .filter(([action]) => action !== 'dislike' && action !== 'transition' && action !== 'comments')),
} as const;

export type PlayerMenuKind = keyof typeof PLAYER_MENU_ACTIONS;
export type MusicMenuAction = keyof typeof MUSIC_MENU_ACTIONS;
export type PodcastMenuAction = keyof typeof PODCAST_MENU_ACTIONS;
export type HiddenPlayerMenuActions = Record<PlayerMenuKind, readonly string[]>;

export const DEFAULT_PLAYER_MENU: HiddenPlayerMenuActions = { music: [], podcast: [], audiobook: [] };

export function readHiddenPlayerMenuActions(value: unknown): HiddenPlayerMenuActions {
  if (!value || typeof value !== 'object') return DEFAULT_PLAYER_MENU;
  const data = value as Record<PlayerMenuKind, unknown>;
  const known = (kind: PlayerMenuKind) => {
    const actions = data[kind];
    return Array.isArray(actions)
      ? [...new Set(actions.filter((action) => typeof action === 'string' && Object.hasOwn(PLAYER_MENU_ACTIONS[kind], action)))]
      : [];
  };
  return { music: known('music'), podcast: known('podcast'), audiobook: known('audiobook') };
}
