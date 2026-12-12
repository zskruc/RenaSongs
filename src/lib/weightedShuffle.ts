/** Weighted sampling without replacement; every queue occurrence survives. */
export const SHUFFLE_MODES = ['uniform', 'smart', 'frequentSongs', 'rareSongs', 'frequentArtists', 'rareArtists'] as const;
export type ShuffleMode = typeof SHUFFLE_MODES[number];
export interface ShuffleTrack { id: string; artist?: string; artistId?: string; artists?: { id: string; name: string }[]; albumId?: string; playCount?: number }
export function normalizeShuffleMode(value: unknown): ShuffleMode {
  return (SHUFFLE_MODES as readonly unknown[]).includes(value) ? value as ShuffleMode : 'uniform';
}
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(value, 1_000_000_000) : 0;
/** Server and local observations overlap; adding them would double-count listening. */
export const shufflePlayCount = (song: ShuffleTrack, local: Readonly<Record<string, number>>) => Math.max(count(song.playCount), count(local[song.id]));
const artistKey = (song: ShuffleTrack) => song.artistId || song.artists?.[0]?.id
  || song.artist?.normalize('NFKC').trim().toLocaleLowerCase() || `unknown:${song.id}`;
const unit = (random: () => number) => {
  const value = random();
  return Number.isFinite(value) ? Math.min(1 - Number.EPSILON, Math.max(Number.EPSILON, value)) : 0.5;
};

export function shuffleByRecentListening<T extends ShuffleTrack>(songs: readonly T[], recent: ReadonlyMap<string, number>,
  skipped: ReadonlyMap<string, number>, now = Date.now(), random: () => number = Math.random): T[] {
  if (!recent.size && !skipped.size) return weightedShuffle(songs, 'uniform', {}, random);
  const ageWeight = (timestamp: number | undefined, window: number) => timestamp === undefined ? 0
    : Math.max(0, 1 - Math.max(0, now - timestamp) / window);
  return songs.map((song, index) => {
    const recency = ageWeight(recent.get(song.id), 72 * 60 * 60 * 1000);
    const skippedRecently = ageWeight(skipped.get(song.id), 4 * 60 * 60 * 1000);
    return { song, index, priority: -Math.log(unit(random)) * (1 + 3 * recency + 6 * skippedRecently) };
  }).sort((left, right) => left.priority - right.priority || left.index - right.index).map(({ song }) => song);
}

/** Reorder a random sequence of intact groups using only its in-memory metadata.
 * A short window bounds work even for a full library and preserves randomness
 * among candidates with the same recent artist/album overlap. */
export function spreadShuffleGroups<T extends ShuffleTrack>(ordered: T[][], played: readonly T[] = []): T[][] {
  const windowSize = 16;
  const recentArtists: string[] = [];
  const recentAlbums: string[] = [];
  const remember = (song: T) => {
    recentArtists.unshift(artistKey(song));
    recentAlbums.unshift(song.albumId ?? '');
    recentArtists.splice(4);
    recentAlbums.splice(6);
  };
  for (const song of played.slice(-6)) remember(song);
  const candidates: { group: T[]; artist: string; album: string | undefined }[] = [];
  const result: T[][] = [];
  let cursor = 0;
  while (cursor < ordered.length || candidates.length) {
    while (candidates.length < windowSize && cursor < ordered.length) {
      const group = ordered[cursor++];
      if (group.length) candidates.push({ group, artist: artistKey(group[0]), album: group[0].albumId });
    }
    if (!candidates.length) break;
    let best = 0;
    let lowest = Infinity;
    for (let index = 0; index < candidates.length; index++) {
      const { artist, album } = candidates[index];
      const artistAt = recentArtists.indexOf(artist);
      const albumAt = album ? recentAlbums.indexOf(album) : -1;
      const score = (artistAt < 0 ? 0 : 2 * (4 - artistAt)) + (albumAt < 0 ? 0 : 6 - albumAt);
      if (score < lowest) { best = index; lowest = score; }
      if (score === 0) break;
    }
    const [{ group }] = candidates.splice(best, 1);
    for (const song of group) remember(song);
    result.push(group);
  }
  return result;
}

/**
 * Log-compressed counts keep every track eligible. Artist modes first allocate
 * a weight to each artist, then share it among that artist's queue entries,
 * so a prolific artist does not win simply for occupying more list rows.
 * O(n log n) time / O(n) memory; no catalogue queries or source mutation.
 */
export function weightedShuffle<T extends ShuffleTrack>(
  source: readonly T[], mode: ShuffleMode = 'uniform', localCounts: Readonly<Record<string, number>> = {},
  random: () => number = Math.random,
): T[] {
  mode = normalizeShuffleMode(mode);
  if (mode === 'uniform' || mode === 'smart') {
    const copy = source.slice();
    for (let index = copy.length - 1; index > 0; index--) {
      const at = Math.min(index, Math.floor(unit(random) * (index + 1)));
      [copy[index], copy[at]] = [copy[at], copy[index]];
    }
    return mode === 'smart' ? spreadShuffleGroups(copy.map((song) => [song])).flat() : copy;
  }
  const artists = new Map<string, { plays: number; occurrences: number; seen: Set<string> }>();
  if (mode === 'frequentArtists' || mode === 'rareArtists') for (const song of source) {
    const key = artistKey(song);
    let artist = artists.get(key);
    if (!artist) artists.set(key, artist = { plays: 0, occurrences: 0, seen: new Set() });
    artist.occurrences++;
    if (!artist.seen.has(song.id)) { artist.plays += shufflePlayCount(song, localCounts); artist.seen.add(song.id); }
  }
  const rare = mode === 'rareSongs' || mode === 'rareArtists';
  return source.map((song, index) => {
    const artist = artists.get(artistKey(song));
    const strength = 1 + Math.log1p(artist?.plays ?? shufflePlayCount(song, localCounts));
    const weight = (rare ? 1 / strength : strength) / (artist?.occurrences ?? 1);
    return { song, index, priority: -Math.log(unit(random)) / weight };
  }).sort((left, right) => left.priority - right.priority || left.index - right.index).map(({ song }) => song);
}
