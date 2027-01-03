/**
 * What a server profile leaves on the device, and how to take it with it.
 *
 * Removing a profile used to remove only its line in the list. Its downloads,
 * which are the gigabytes, and its offline copy of the library stayed on disk
 * for good: counted by nobody, shown nowhere, and reachable only by adding the
 * same account back.
 *
 * Everything a profile owns hangs off one identifier, `<primary url>|<user>`,
 * hashed. That is the name of its download folder, of its mirror database, and
 * the suffix of every preference stored per profile, so one hash finds all of
 * it. SecureStore cannot be asked which keys exist, so the list below is the
 * only record of them: a new per-profile key belongs here too.
 */
import * as FileSystem from 'expo-file-system/legacy';

import type { SubsonicAuth } from '@/api/backend';
import { closeCatalog } from './downloadsDb';
import { hashKey } from './localLibrary';
import { closeMediaCacheFor } from './mediaCacheDb';
import { closeMirrorFor } from './mirrorDb';
import { removeMirrorCovers } from './mirrorCovers';
import { closePodcastDb, podcastDbDir } from './podcastDb';
import { primaryUrl } from './serverUrls';
import { closeCacheDb } from './songCacheDb';
import { deleteItemStrict } from './storage';

/** Preferences kept per profile, each stored as `<key>.<hash>`. */
const SCOPED_KEYS = [
  'resonus.settings',
  'resonus.catalogMaintenance',
  'resonus.settings.ratingShown',
  'resonus.pins',
  'resonus.lastPlayed',
  'resonus.autodl',
  'resonus.localFavorites',
  'resonus.localPlaylists',
  'resonus.localM3u',
  'resonus.localPlayCounts',
  'resonus.librarySizes',
  'resonus.lyricOffsets',
  'resonus.lyricDisplay',
  'resonus.shufflePolicy',
  'resonus.dailyRecommendations',
  'resonus.settingsSearchRecent',
  'resonus.podcastPreferences',
  'resonus.alignment.token',
];

const DOWNLOADS_DIR = `${FileSystem.documentDirectory}downloads/`;
const MIRROR_DIR = `${FileSystem.documentDirectory}library-mirror/`;
const SONG_CACHE_DIR = `${FileSystem.documentDirectory}song-cache/`;

async function remove(uri: string): Promise<void> {
  await FileSystem.deleteAsync(uri, { idempotent: true });
}

// Never release the session lock while another cleanup in this wave is
// still running. A retry or a fresh sign-in could otherwise race its writes.
async function drain(work: unknown[]): Promise<void> {
  const results = await Promise.allSettled(work);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

/**
 * Removes everything belonging to a server account.
 *
 * Only server accounts: the local profile is the phone's own music, shared by
 * whoever uses it, and nothing here is its to delete.
 */
export async function deleteProfileData(auth: SubsonicAuth): Promise<void> {
  const rawScope = `${primaryUrl(auth)}|${auth.username}`;
  const scope = hashKey(rawScope);
  const dir = `${DOWNLOADS_DIR}${scope}/`;
  // Stop cleanup and its compensating file/DB work before removing this scope.
  const { stopCueProfile } = await import('./cueLibrary');
  const releaseCue = await stopCueProfile(rawScope);
  try {
  // The account list changes only after successful cleanup. Drain this
  // profile's queue now, before any store it can still write to is closed.
  const { stopDownloadProfile } = await import('@/store/downloads');
  await stopDownloadProfile(auth);
  const { clearStaleDownloadProfile } = await import('./staleDownloads');
  await clearStaleDownloadProfile(auth);
  const { clearNavidromeRepairProfile } = await import('./navidromeRepair');
  await clearNavidromeRepairProfile(auth);
  const { drainPersonalPlaylists } = await import('./localQueries');
  await drainPersonalPlaylists(rawScope);
  const { stopOfflineQueueProfile } = await import('@/store/offlineQueue');
  await stopOfflineQueueProfile(auth);
  const podcastStorage = await import('./podcastStorage');
  await podcastStorage.stopPodcastStorageProfile(scope);
  const [playbackCheckpoint, savedQueues, player, recentSearches] = await Promise.all([
    import('./playbackCheckpoint'),
    import('@/store/savedQueues'),
    import('@/store/player'),
    import('@/store/recentSearches'),
  ]);
  await player.clearPlayerQueueProfile(auth);
  const { clearCommentProfile } = await import('@/store/songComments');
  await clearCommentProfile(rawScope);
  await drain([
    playbackCheckpoint.clearPlaybackCheckpoint(rawScope),
    savedQueues.clearSavedQueuesProfile(rawScope),
    recentSearches.clearRecentSearchesProfile(auth),
  ]);

  // These modules read active-account state; importing them eagerly here would
  // make auth -> profileData -> tools -> auth a startup dependency cycle.
  const [musicTools, silenceTrim, longAudio, podcasts, customizations, discovery, listeningTools, recovery, musicIndex, pendingMarks, recoveryJournals, pins, personalPlayback, playlistOrganization, openList, radioHistory] = await Promise.all([
    import('./listeningDb'),
    import('@/store/silenceTrim'),
    import('@/store/longAudio'),
    import('@/store/podcastPreferences'),
    import('./localCustomizations'),
    import('@/store/discoveryPreferences'),
    import('@/store/listeningTools'),
    import('@/store/playlistRecovery'),
    import('./musicDiscoveryIndex'),
    import('@/store/pendingSongMarks'),
    import('@/store/playlistRecoveryJournal'),
    import('@/store/pins'),
    import('./personalPlaybackBackup'),
    import('@/store/playlistOrganization'),
    import('./openListLibrary'),
    import('./radioHistory'),
  ]);
  await drain([
    musicTools.clearMusicToolsProfile(rawScope),
    silenceTrim.clearSilenceTrimProfile(rawScope),
    longAudio.clearLongAudioProfile(rawScope),
    podcasts.clearPodcastPreferencesProfile(rawScope),
    customizations.clearLocalCustomizationsProfile(rawScope),
    discovery.clearDiscoveryProfile(rawScope),
    listeningTools.clearListeningToolsProfile(rawScope),
    recovery.clearPlaylistRecoveryProfile(rawScope),
    musicIndex.clearMusicDiscoveryProfile(rawScope),
    pendingMarks.clearPendingSongMarksProfile(rawScope),
    recoveryJournals.clearRecoveryJournalsProfile(rawScope),
    pins.clearPinsProfile(rawScope),
    personalPlayback.clearPersonalPlaybackProfile(rawScope, auth),
    playlistOrganization.clearPlaylistOrganizationProfile(rawScope),
    openList.clearOpenListProfile(rawScope),
    radioHistory.clearRadioHistory(rawScope),
  ]);

  const [{ clearMetadataProfile }, { clearRecentlyDeletedProfile }, { drainListeningExtrasProfile }, { clearCueProfile }] = await Promise.all([
    import('./metadata/repository'), import('./recentlyDeleted'), import('./listeningExtras'), import('./cueLibrary'),
  ]);
  await drain([clearMetadataProfile(rawScope), clearRecentlyDeletedProfile(rawScope)]);
  const { clearBulkMetadataProfile } = await import('@/store/metadataBulk');
  await clearBulkMetadataProfile(rawScope);
  const { drainAlignmentCredentialWrites } = await import('./lyricAlignmentService');
  await drainAlignmentCredentialWrites(rawScope);
  await drainListeningExtrasProfile(rawScope);
  await clearCueProfile(rawScope);

  // The covers' only manifest lives INSIDE mirror-<scope>.db. Drain writers
  // and consume the manifest before closing the handle and removing SQLite.
  // Keep the account selectable for retry if any file cannot be removed.
  await removeMirrorCovers(scope, async () => {
    await closeMirrorFor(scope);
    for (const name of [`mirror-${scope}.db`, `mirror-${scope}.db-wal`, `mirror-${scope}.db-shm`, `${scope}.json`, `${scope}.json.bak`]) {
      await remove(MIRROR_DIR + name);
    }
  });

  // The databases are closed before their files go, or the handles would
  // outlive what they point at and every later read would fail on a profile
  // that no longer exists.
  await closeCatalog(dir);
  await closeMediaCacheFor(scope);
  await closePodcastDb(scope);

  // The downloads: the audio, the covers and the catalog that indexed them.
  await remove(dir);

  // The podcast subscriptions.
  await remove(podcastDbDir(scope));

  // The song cache, index and all (#180).
  const cacheDir = `${SONG_CACHE_DIR}${scope}/`;
  await closeCacheDb(cacheDir);
  await remove(cacheDir);

  await remove(`${FileSystem.documentDirectory}restore-points/${scope}/`);

  // Shared lyrics and metadata records have a separate per-account database.
  for (const name of [
    `media-cache-${scope}.db`,
    `media-cache-${scope}.db-wal`,
    `media-cache-${scope}.db-shm`,
  ]) {
    await remove(`${MIRROR_DIR}${name}`);
  }

  for (const key of SCOPED_KEYS) {
    await deleteItemStrict(`${key}.${scope}`);
  }
  } finally { releaseCue(); }
}
