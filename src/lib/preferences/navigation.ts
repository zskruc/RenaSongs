import type { TabSegment } from '@/lib/tabOrigin';

/** Home section row. `recentlyPlayed` and `discover` are server-only; `discover`
 *  rediscovers albums played long ago; `randomAlbums`/`randomArtists`
 *  are purely random. `newReleases` is by the year on the tags, which is a
 *  different list from `recentlyAdded`: that one is when the server got it. */
export type HomeSectionKey =
  | 'dailyRecommendations'
  | 'recentlyAdded'
  | 'newReleases'
  | 'recentlyPlayed'
  | 'mostPlayed'
  | 'mostPlayedSongs'
  | 'recentSongs'
  | 'randomSongs'
  | 'discover'
  | 'playlists'
  | 'podcasts'
  | 'nextPodcastEpisode'
  | 'savedQueues'
  | 'artistRadios'
  | 'randomAlbums'
  | 'randomArtists';

/** Home section with its state (order is determined by its position in the list). */
export interface HomeSection {
  key: HomeSectionKey;
  enabled: boolean;
}

const HOME_SECTION_KEYS: HomeSectionKey[] = [
  'dailyRecommendations',
  'recentlyAdded',
  'newReleases',
  'recentlyPlayed',
  'mostPlayed',
  'mostPlayedSongs',
  'recentSongs',
  'randomSongs',
  'discover',
  'playlists',
  'podcasts',
  'nextPodcastEpisode',
  'savedQueues',
  'artistRadios',
  'randomAlbums',
  'randomArtists',
];

/**
 * Default order and state: all of them on.
 *
 * Five of these used to start off, to keep Home short. It kept them secret
 * instead: a section nobody has seen is a section nobody knows to look for in
 * the settings, and the ones held back were the discoveries (random albums and
 * artists, new releases) rather than the obvious lists. Showing everything and
 * letting Home be scrolled is the way round somebody can act on, since turning
 * one off is a switch away and turning on a row you have never heard of is not.
 *
 * A section that is off is not drawn and asks the server nothing (see Home's
 * own `if (!s.enabled) return null`), so this is nine requests on a first run
 * where it used to be four. Which is also the only cost of it.
 */
export const DEFAULT_HOME_SECTIONS: HomeSection[] = [
  { key: 'dailyRecommendations', enabled: true },
  { key: 'discover', enabled: true },
  { key: 'playlists', enabled: true },
  // Draws nothing without a subscription, so it costs nobody a row.
  { key: 'podcasts', enabled: true },
  { key: 'nextPodcastEpisode', enabled: true },
  { key: 'savedQueues', enabled: true },
  { key: 'recentlyAdded', enabled: true },
  { key: 'newReleases', enabled: true },
  { key: 'recentlyPlayed', enabled: true },
  { key: 'mostPlayed', enabled: true },
  { key: 'mostPlayedSongs', enabled: true },
  { key: 'recentSongs', enabled: true },
  { key: 'randomSongs', enabled: true },
  { key: 'randomAlbums', enabled: true },
  { key: 'randomArtists', enabled: true },
  { key: 'artistRadios', enabled: false },
];

/**
 * Same as the Home chips: keeps the saved order and state, drops what it does
 * not know, and appends anything a later version added.
 *
 * A string where an entry should be is the shape this setting had before it
 * had switches, and it means on: somebody who ordered their chips keeps that
 * order and loses nothing by the upgrade.
 */

/**
 * Sanitizes the saved list: preserves user order and state, discards unknown
 * keys, and appends new sections not present (so a future version with more
 * sections doesn't break existing config).
 */
export function normalizeHomeSections(raw: unknown): HomeSection[] {
  if (!Array.isArray(raw)) return DEFAULT_HOME_SECTIONS.map((s) => ({ ...s }));
  const seen = new Set<HomeSectionKey>();
  const out: HomeSection[] = [];
  for (const item of raw) {
    const key = item?.key as HomeSectionKey;
    if (HOME_SECTION_KEYS.includes(key) && !seen.has(key)) {
      seen.add(key);
      out.push({ key, enabled: typeof item.enabled === 'boolean' ? item.enabled : true });
    }
  }
  for (const def of DEFAULT_HOME_SECTIONS) {
    if (!seen.has(def.key)) out.push({ ...def });
  }
  return out;
}

/** One of the chips in the row at the top of Home. `genres` and `radio`
 *  are server-only; `podcasts` is the phone's own. */
export type HomeChipKey =
  | 'shuffle'
  | 'favorites'
  | 'albums'
  | 'artists'
  | 'songs'
  | 'genres'
  | 'podcasts'
  | 'radio'
  | 'history'
  | 'audiobooks';

/** Chip with its state (order is determined by its position in the list). */
export interface HomeChip {
  key: HomeChipKey;
  enabled: boolean;
}

const HOME_CHIP_KEYS: HomeChipKey[] = [
  'shuffle',
  'favorites',
  'albums',
  'artists',
  'songs',
  'genres',
  'podcasts',
  'radio',
  'history',
  'audiobooks',
];

/** Default order and state: the usual ones, all hidden until
 *  someone turns them on. */
export const DEFAULT_HOME_CHIPS: HomeChip[] = [
  { key: 'shuffle', enabled: false },
  { key: 'favorites', enabled: false },
  { key: 'history', enabled: false },
  { key: 'albums', enabled: false },
  { key: 'artists', enabled: false },
  { key: 'songs', enabled: false },
  { key: 'genres', enabled: false },
  { key: 'podcasts', enabled: false },
  { key: 'radio', enabled: false },
  { key: 'audiobooks', enabled: false },
];

/**
 * The bar at the bottom: which tabs are on it and in what order.
 *
 * Same shape as the Home chips, and for the same reason — it is a list the
 * user rearranges — but with one rule they do not have: **Home cannot be
 * turned off**. The chips can all go and the row simply disappears; a bar with
 * nothing on it is an app with no way out of wherever you are standing.
 */
export interface BottomTab {
  key: TabSegment;
  enabled: boolean;
}

const BOTTOM_TAB_KEYS: TabSegment[] = ['index', 'search', 'library', 'explore', 'options'];

/**
 * The order they start in, all of them on.
 *
 * "Your library" goes last, behind Explore. It used to sit third, from when it
 * was the only way to a playlist; Explore now holds those as well as the rest
 * of the catalogue, so it is the one being reached for, and what is left over
 * there is the smaller, more personal half.
 */
export const DEFAULT_BOTTOM_TABS: BottomTab[] = [
  { key: 'index', enabled: true },
  { key: 'search', enabled: true },
  { key: 'explore', enabled: true },
  { key: 'library', enabled: true },
  // Settings, for whoever goes there often enough to want it one tap away. Off:
  // the gear on Home already leads there.
  { key: 'options', enabled: false },
];

/** The same sanitising the chips get, plus Home's exemption. */
export function normalizeBottomTabs(raw: unknown): BottomTab[] {
  if (!Array.isArray(raw)) return DEFAULT_BOTTOM_TABS.map((t) => ({ ...t }));
  const seen = new Set<TabSegment>();
  const out: BottomTab[] = [];
  for (const item of raw) {
    const key = item?.key as TabSegment;
    if (BOTTOM_TAB_KEYS.includes(key) && !seen.has(key)) {
      seen.add(key);
      out.push({
        key,
        enabled: key === 'index' ? true : typeof item.enabled === 'boolean' ? item.enabled : true,
      });
    }
  }
  // A tab added by a later version arrives on, at the end, rather than the
  // update quietly hiding something new.
  for (const def of DEFAULT_BOTTOM_TABS) {
    if (!seen.has(def.key)) out.push({ ...def });
  }
  return out;
}

/** Home toolbar actions, in display order. The title opens Settings if the gear is hidden. */
export type HomeButtonKey = 'connection' | 'queue' | 'search' | 'history' | 'settings';

export interface HomeButton {
  key: HomeButtonKey;
  enabled: boolean;
}

export const DEFAULT_HOME_BUTTONS: HomeButton[] = [
  { key: 'connection', enabled: true },
  // Off: the player and the mini player already lead there. For whoever hides
  // the player's buttons and wants it a tap from Home (#248).
  { key: 'queue', enabled: false },
  { key: 'search', enabled: true },
  { key: 'history', enabled: true },
  { key: 'settings', enabled: true },
];

/** The row of buttons under the player's controls, in order. */
export type PlayerButtonKey = 'devices' | 'lyrics' | 'speed' | 'sleep' | 'queue';

export interface PlayerButton {
  key: PlayerButtonKey;
  enabled: boolean;
}

/**
 * Devices and queue on, the rest off: lyrics have their card and the ⋯ menu,
 * the sleep timer the ⋯ menu, and speed is for the few who turn it on.
 */
export const DEFAULT_PLAYER_BUTTONS: PlayerButton[] = [
  { key: 'devices', enabled: true },
  { key: 'lyrics', enabled: false },
  { key: 'speed', enabled: false },
  { key: 'sleep', enabled: false },
  { key: 'queue', enabled: true },
];

/** Grouped in the middle, or spread across the width with equal gaps. */
export type PlayerButtonsLayout = 'centered' | 'spread';

/** Saved order kept, unknown keys dropped, new ones added at the end. */
export function normalizePlayerButtons(raw: unknown): PlayerButton[] {
  if (!Array.isArray(raw)) return DEFAULT_PLAYER_BUTTONS.map((b) => ({ ...b }));
  const known = new Set(DEFAULT_PLAYER_BUTTONS.map((b) => b.key));
  const seen = new Set<PlayerButtonKey>();
  const out: PlayerButton[] = [];
  for (const item of raw) {
    const key = item?.key as PlayerButtonKey;
    if (known.has(key) && !seen.has(key)) {
      seen.add(key);
      out.push({ key, enabled: typeof item.enabled === 'boolean' ? item.enabled : true });
    }
  }
  for (const def of DEFAULT_PLAYER_BUTTONS) {
    if (!seen.has(def.key)) out.push({ ...def });
  }
  return out;
}

export function normalizeHomeButtons(raw: unknown): HomeButton[] {
  if (!Array.isArray(raw)) return DEFAULT_HOME_BUTTONS.map((b) => ({ ...b }));
  const seen = new Set<HomeButtonKey>();
  const out: HomeButton[] = [];
  for (const item of raw) {
    const def = DEFAULT_HOME_BUTTONS.find((button) => button.key === item?.key);
    if (!def || seen.has(def.key)) continue;
    seen.add(def.key);
    out.push({
      key: def.key,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : def.enabled,
    });
  }
  for (const def of DEFAULT_HOME_BUTTONS) {
    if (seen.has(def.key)) continue;
    // Older profiles rendered the cloud before the configurable buttons.
    if (def.key === 'connection') out.unshift({ ...def });
    else out.push({ ...def });
  }
  return out;
}

/**
 * Sanitizes the saved list: preserves user order and state, discards unknown
 * keys, and appends new chips not present (so a future version with more chips
 * doesn't break existing config).
 */
export function normalizeHomeChips(raw: unknown): HomeChip[] {
  if (!Array.isArray(raw)) return DEFAULT_HOME_CHIPS.map((c) => ({ ...c }));
  const seen = new Set<HomeChipKey>();
  const out: HomeChip[] = [];
  for (const item of raw) {
    const key = item?.key as HomeChipKey;
    if (HOME_CHIP_KEYS.includes(key) && !seen.has(key)) {
      seen.add(key);
      out.push({ key, enabled: typeof item.enabled === 'boolean' ? item.enabled : true });
    }
  }
  for (const def of DEFAULT_HOME_CHIPS) {
    if (!seen.has(def.key)) out.push({ ...def });
  }
  return out;
}
