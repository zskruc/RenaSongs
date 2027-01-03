import { homeLayoutSections, type HomeLayout, type HomeLayoutSection, type HomeLayoutSectionKey, type ShelfPreference } from './discoveryPreferences';
import { homeShelfItemLimit } from './homeShelfLimits';

/** Label (i18n key) of each section. */
export const HOME_SECTION_LABEL: Record<HomeLayoutSectionKey, string> = {
  listeningStats: 'Listening statistics',
  listeningNow: 'Listening now',
  dailyRecommendations: 'Made for you',
  recentlyAdded: 'Recently added',
  newReleases: 'New releases',
  recentlyPlayed: 'Recently played',
  mostPlayed: 'Most played albums',
  mostPlayedSongs: 'Most played songs',
  mostPlayedArtists: 'Most played artists',
  recentSongs: 'Recently played songs',
  randomSongs: 'Random songs',
  discover: 'Discover',
  playlists: 'Playlists',
  podcasts: 'Recent episodes',
  nextPodcastEpisode: 'Next episode',
  savedQueues: 'Saved queues',
  artistRadios: 'Artist radios',
  randomAlbums: 'Random albums',
  randomArtists: 'Random artists',
};

/** A style change must not truncate an untouched shelf to the generic 20. */
export function defaultPreference(key: HomeLayoutSectionKey): ShelfPreference {
  if (key === 'playlists') return { layout: 'default', size: 'default', limit: 50, allItems: true };
  const limit = key === 'randomArtists' || key === 'discover' ? 10
    : key === 'randomSongs' || key === 'mostPlayedSongs' ? 30
    : key === 'mostPlayedArtists' ? 50 : undefined;
  return { layout: 'default', size: 'default', limit: homeShelfItemLimit(key, limit) };
}

export function availableOnHome(key: HomeLayoutSectionKey, offline: boolean) {
  return !offline || (key !== 'discover' && key !== 'listeningNow');
}

export function editShelf(layout: HomeLayout, key: HomeLayoutSectionKey, patch: Partial<ShelfPreference>): HomeLayout {
  const value = { ...(layout.shelves[key] ?? defaultPreference(key)), ...patch };
  if (patch.limit !== undefined && patch.allItems !== true) delete value.allItems;
  value.limit = homeShelfItemLimit(key, value.limit);
  return { ...layout, shelves: { ...layout.shelves, [key]: value } };
}

/** Reset presentation, not the account's playlists or other saved schemes. */
export function resetHomeAppearance(layout: HomeLayout, defaults: readonly HomeLayoutSection[]): HomeLayout {
  return { ...layout, sections: homeLayoutSections({ ...layout, sections: [] }, defaults),
    artistCards: 'circles', shelves: {}, heroVisible: false, heroCards: undefined, heroStyle: 'classic', heroBackdrop: 'automatic' };
}
