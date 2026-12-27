import type { Song } from '@/api/subsonic';
import type { ListeningSession } from './listeningTools';
import { currentRecommendationSongs } from './recommendationPlaybackSource';
import { getSong } from '@/api/data';
import { getRadioStations, getSong as getServerSong } from '@/api/backend';
import { resolveStationPlayback } from './radioStationPlayback';
import { hashKey } from './localLibrary';
import * as PodcastDb from './podcastDb';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { podcastFile, usePodcastDownloads } from '@/store/podcastDownloads';
import { isManualOffline } from '@/api/netGate';

/** Preserve repeated occurrences and the selected occurrence when missing rows are omitted. */
type RestoreOccurrence = (song: Song, savedIndex: number) => Song;

export function resolveSessionOccurrences(session: ListeningSession, resolved: ReadonlyMap<string, Song>,
  restoreOccurrence?: RestoreOccurrence, allowFallback = false): { songs: Song[]; index: number; savedIndex: number; originalSongs?: Song[] } | undefined {
  const songs: Song[] = [], savedIndices: number[] = [];
  let index = -1;
  session.songs.forEach((entry, original) => {
    const song = resolved.get(entry.id); if (!song || song.unavailable) return;
    if (index < 0 && (original === session.index || (allowFallback && original > session.index))) index = songs.length;
    savedIndices.push(original);
    songs.push(restoreOccurrence ? restoreOccurrence(song, original) : song);
  });
  if (index < 0 && allowFallback && songs.length > 0) index = 0;
  const originalSongs = session.originalSongs?.flatMap((entry) => { const song = resolved.get(entry.id); return song && !song.unavailable ? [song] : []; });
  return index < 0 ? undefined : { songs, index, savedIndex: savedIndices[index], originalSongs };
}
/** Media URLs are rebuilt from this account's catalog, never loaded from a backup. */
export async function prepareListeningSession(
  session: ListeningSession, current: () => boolean, restoreOccurrence?: RestoreOccurrence, offlineFallback = false,
) {
  const check = () => { if (!current()) throw new Error('Listening session changed'); };
  check(); let songs = new Map<string, Song>();
  if (session.space === 'radio') {
    const auth = useAuthStore.getState().auth;
    if (isManualOffline()) return;
    const { exportDiscoveryPreferences } = await import('@/store/discoveryPreferences'); check();
    const local = await exportDiscoveryPreferences(profileScopeId()); check();
    const stations = auth && !useAuthStore.getState().offline ? await getRadioStations(auth) : []; check();
    const requested = new Set(session.songs.map((entry) => entry.id));
    for (const station of [...local.stations, ...stations]) {
      if (!requested.has(station.id)) continue;
      const song = await resolveStationPlayback(station, auth).catch(() => null);
      check();
      if (song) songs.set(song.id, song);
    }
  } else if (session.space === 'podcast') {
    const scope = hashKey(profileScopeId());
    const added = await PodcastDb.addedIds(scope); check();
    await usePodcastDownloads.getState().hydrate(); check();
    const { episodeToSong } = await import('@/api/podcasts'); check();
    const channelReads = new Map<string, ReturnType<typeof PodcastDb.getChannel>>();
    const entries = [...new Map(session.songs.map((song) => [song.id, song])).values()]; let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, entries.length) }, async () => {
      while (cursor < entries.length) {
        check(); const entry = entries[cursor++];
        if (!entry.podcastChannelId || !added.has(entry.podcastChannelId)) continue;
        const episode = await PodcastDb.getEpisode(scope, entry.id); check();
        if (!episode || episode.channelId !== entry.podcastChannelId) continue;
        let read = channelReads.get(entry.podcastChannelId);
        if (!read) { read = PodcastDb.getChannel(scope, entry.podcastChannelId); channelReads.set(entry.podcastChannelId, read); }
        const channel = await read; check(); if (!channel) continue;
        const song = episodeToSong(episode, channel), local = podcastFile(song);
        if (useAuthStore.getState().offline && !local) continue;
        if (local) song.localUri = local;
        songs.set(song.id, song);
      }
    }));
  } else {
    songs = await currentRecommendationSongs([...session.songs, ...(session.originalSongs ?? [])], current); check();
    const selectedId = session.songs[session.index].id;
    const { auth, offline } = useAuthStore.getState();
    let selected = songs.get(selectedId);
    if (auth && !offline) {
      // Preserve safe same-account metadata for the rest of the queue.
      for (const saved of [...session.songs, ...(session.originalSongs ?? [])]) {
        const song = songs.get(saved.id);
        if (song) songs.set(saved.id, { ...song, ...saved });
      }
      // Only the selected song needs immediate validation. It may have been
      // played from Search or Random without ever entering the local mirror.
      const cached = await getSong(selectedId); check();
      selected = cached ?? await getServerSong(auth, selectedId) ?? undefined;
      check();
    }
    if (selected?.id === selectedId && !selected.unavailable && !selected.podcastChannelId &&
      (!selected.url || selected.cueSourceId)) songs.set(selectedId, selected);
    else if (offlineFallback && offline) songs.delete(selectedId);
    else return;
  }
  check(); return resolveSessionOccurrences(session, songs, restoreOccurrence, offlineFallback && useAuthStore.getState().offline);
}
