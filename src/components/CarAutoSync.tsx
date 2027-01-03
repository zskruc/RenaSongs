/**
 * Keeps Android Auto in sync with playback:
 *  - Pushes the browse tree (on mount and when the profile changes).
 *  - Mirrors the current track / queue / state to the native module.
 *  - Receives touch (play) and car transport buttons and applies them
 *    to the player store (which drives expo-audio).
 *
 * Renders nothing. On platforms without the native module it is a no-op.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { CACHED_COVER, COVER, songCoverUrl, type Song } from '@/api/data';
import {
  carAutoAvailable,
  onCarConnected,
  onCarBrowse,
  onCarSessionReady,
  notifyCarBrowseChanged,
  onPlay,
  onTransport,
  setNodes,
  setNowPlaying,
  setPlaybackState,
  setQueue,
  setQueueIndex,
  type CarTrack,
} from '@/lib/carAuto';
import { useSettings } from '@/store/settings';
import { buildBrowseTree, carLayoutKey, buildLatestRecent, handleBrowsePlay } from '@/lib/carAutoTree';
import { bump } from '@/lib/perfLog';
import { getItem, setItem } from '@/lib/storage';
import { useAuthStore } from '@/store/auth';
import { useLastPlayed } from '@/store/lastPlayed';
import { favoriteLabel, favoriteState, onFavoritesChange, toggleFavorite } from '@/lib/remoteFavorite';
import { currentPlaybackRate, currentSong, playbackUserSeekVersion, usePlayerStore, type StreamInfo } from '@/store/player';
import { usePodcastPreferences } from '@/store/podcastPreferences';
import { CAR_SMART_PODCAST_FOLDER, requestPodcastCarPage, resetPodcastCarTree } from '@/lib/carPodcastTree';
import { queryClient } from '@/lib/query';

const REBUILD_DEBOUNCE_MS = 600;
/** How long after opening before the tree is filled in. Long enough that the
 *  app has finished starting; short enough to be ready for a drive. */
const DEEP_REBUILD_MS = 45_000;
/** How often a connecting car is allowed to set off a full rebuild. It asks
 *  for the root more than once per drive, and each one is dozens of requests. */
const DEEP_MIN_INTERVAL_MS = 5 * 60_000;
const POSITION_PUSH_MS = 1000;
const BACKGROUND_POSITION_PUSH_MS = 5000;
/**
 * Written the first time a car asks for the tree, and never cleared. The full
 * tree is dozens of requests (a report for #221 had it at 64, a minute of
 * network), and it was being built on every Android phone at every launch and
 * after every album started, car or no car. The lists alone are still built
 * for everyone; the songs inside them wait for a phone that has been in a car,
 * and a car connecting always gets them at once.
 */
const CAR_SEEN_KEY = 'resonus.carSeen';

/** Offline, a cover only in the image cache is no address the car can load. */
function carArtwork(url: string | undefined): string | undefined {
  return url && !url.startsWith(CACHED_COVER) ? url : undefined;
}

/** `live` is what a radio says it is playing, which replaces the title and the
 *  artist and nothing else: the station is not an album. */
function toCarTrack(song: Song, live?: StreamInfo | null): CarTrack {
  return {
    id: song.id,
    title: live?.title ?? song.title ?? undefined,
    artist: live?.artist ?? song.artist ?? undefined,
    album: song.album || undefined,
    artworkUrl: carArtwork(songCoverUrl(song, COVER.card)),
    durationMs: Math.round((song.duration ?? 0) * 1000),
  };
}

export function CarAutoSync() {
  useEffect(() => {
    if (!carAutoAvailable) return;
    let cancelled = false;
    let rebuildTimer: ReturnType<typeof setTimeout> | null = null;

    // ── Browse tree ──
    // Twice: the lists as soon as there is a session, and the songs of every
    // album in them once the app is done opening. Filling it in is dozens of
    // requests, and doing that within a second of launch competed with the
    // start itself for anyone who was never going to plug in a car (#50).
    let layoutDirty = false;
    const rebuild = (deep: boolean) => {
      if (rebuildTimer) clearTimeout(rebuildTimer);
      rebuildTimer = setTimeout(async () => {
        const { auth, offline } = useAuthStore.getState();
        if (!auth && !offline) return;
        const layout = carLayoutKey();
        const tree = await buildBrowseTree(deep).catch(() => null);
        if (!cancelled && tree && layout === carLayoutKey()) {
          const keep = layoutDirty && !tree.failed;
          setNodes(keep ? { ...tree, keep } : tree);
          if (keep) {
            layoutDirty = false;
            notifyCarBrowseChanged('root');
            notifyCarBrowseChanged('tab:home');
          }
          if (carSeen) notifyCarBrowseChanged(CAR_SMART_PODCAST_FOLDER);
        }
      }, REBUILD_DEBOUNCE_MS);
    };
    // The lists now, the songs once the app has settled. `scheduleDeep` is also
    // what any later change restarts: the session store emits several times
    // while hydrating, and each of those used to mean the full fetch again.
    let deepTimer: ReturnType<typeof setTimeout> | null = null;
    let lastDeepAt = 0;
    let carSeen = false;
    const scheduleDeep = (delay = DEEP_REBUILD_MS) => {
      if (!carSeen) return;
      if (deepTimer) clearTimeout(deepTimer);
      deepTimer = setTimeout(() => {
        lastDeepAt = Date.now();
        // So a report can say how often this runs, which is what #221 needed.
        bump('car · full tree built');
        rebuild(true);
      }, delay);
    };
    rebuild(false);
    void getItem(CAR_SEEN_KEY)
      .then((seen) => {
        if (cancelled || !seen) return;
        carSeen = true;
        scheduleDeep();
      })
      .catch(() => {});
    // The session or the mode, not every write to the store: it also holds the
    // profiles and the hydration flag, and each of those restarted the build.
    const unsubAuth = useAuthStore.subscribe((s, prev) => {
      if (s.auth === prev.auth && s.offline === prev.offline && s.offlineSource === prev.offlineSource && s.autoOffline === prev.autoOffline) return;
      resetPodcastCarTree();
      rebuild(false);
      scheduleDeep();
    });
    let layoutNow = carLayoutKey();
    const unsubLayout = useSettings.subscribe((s, prev) => {
      if (s.carTabs === prev.carTabs && s.carHome === prev.carHome) return;
      const next = carLayoutKey();
      if (next === layoutNow) return;
      layoutNow = next;
      layoutDirty = true;
      rebuild(false);
      scheduleDeep();
    });
    // Starting an album or a playlist writes it down as recently played, and
    // the car's Recents tab is built out of exactly that. Without this the tab
    // only ever knew what had been played before the app opened. The lists,
    // plus the songs of what has just moved to the top, the likeliest thing to
    // be tapped next. Not the full tree: that was dozens of requests per album
    // started (a report had 201 getAlbum in 47 minutes).
    let recentTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubRecent = useLastPlayed.subscribe(() => {
      if (!carSeen) return;
      if (recentTimer) clearTimeout(recentTimer);
      recentTimer = setTimeout(async () => {
        const { auth, offline } = useAuthStore.getState();
        if (!auth && !offline) return;
        const layout = carLayoutKey();
        const lists = await buildBrowseTree(false).catch(() => null);
        if (cancelled || !lists || layout !== carLayoutKey()) return;
        setNodes(lists);
        const latest = await buildLatestRecent().catch(() => null);
        if (!cancelled && latest) setNodes(latest);
      }, REBUILD_DEBOUNCE_MS);
    });
    // Plugging into a car is the one moment the tree is certain to be needed,
    // and the wait was being counted from the launch: forty five seconds of
    // app in the foreground is a thing that never happens to somebody who
    // opens Resonus, puts the phone in a pocket and drives off, so what the
    // car got were the lists with no songs inside them.
    const connectSub = onCarConnected(() => {
      if (!carSeen) {
        carSeen = true;
        void setItem(CAR_SEEN_KEY, String(Date.now())).catch(() => {});
      }
      if (Date.now() - lastDeepAt > DEEP_MIN_INTERVAL_MS) scheduleDeep(0);
    });
    const browseSub = onCarBrowse(({ parentId }) => {
      void requestPodcastCarPage(parentId).then((result) => {
        if (!cancelled && result?.current()) { setNodes(result.tree); notifyCarBrowseChanged(parentId); }
      }).catch(() => {});
    });
    const unsubPodcastChanges = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'invalidate') return;
      const key = event.query.queryKey[0];
      if (key !== 'podcastChannels' && key !== 'podcastLibrary' && key !== 'podcastFavorites' && key !== 'podcastSmartLists') return;
      resetPodcastCarTree(); if (carSeen) rebuild(false);
    });

    // ── Mirror playback state ──
    const pushNowPlaying = () => {
      const { queue, index, streamInfo } = usePlayerStore.getState();
      const current = queue[index] ?? null;
      setNowPlaying(current ? toCarTrack(current, current.url ? streamInfo : null) : null);
    };
    const pushQueue = () => {
      const { queue, index } = usePlayerStore.getState();
      // The queue holds the station, not what it happens to be playing.
      setQueue(
        queue.map((s) => toCarTrack(s)),
        index,
      );
    };
    let lastPositionPushAt = Number.NEGATIVE_INFINITY, statePushes = 0;
    let lastSeekVersion = playbackUserSeekVersion();
    let speedPushed = 1;
    const pushState = () => {
      if (cancelled) return;
      const state = usePlayerStore.getState();
      const { isPlaying, positionSec, shuffle, repeat } = state;
      const favorite = favoriteState(currentSong(state));
      speedPushed = currentPlaybackRate(state);
      setPlaybackState({
        isPlaying,
        positionMs: Math.round(positionSec * 1000),
        shuffle,
        repeatMode: repeat,
        speed: speedPushed,
        isBuffering: state.isBuffering,
        favorite,
        favoriteLabel: favorite == null ? undefined : favoriteLabel(favorite),
      });
      lastPositionPushAt = Date.now(); statePushes++;
    };
    const seedPlayback = () => {
      if (cancelled) return;
      pushQueue();
      pushNowPlaying();
      pushState();
    };
    const sessionSub = onCarSessionReady(seedPlayback);
    seedPlayback();

    const unsubPlayer = usePlayerStore.subscribe((state, prev) => {
      const positionChanged = state.positionSec !== prev.positionSec;
      const seekVersion = positionChanged ? playbackUserSeekVersion() : lastSeekVersion;
      const userSeek = positionChanged && seekVersion !== lastSeekVersion;
      // seekTo may publish recovery/chapter state before its new position.
      // Only that position event consumes the intent, regardless of source.
      if (positionChanged) lastSeekVersion = seekVersion;
      const queueChanged = state.queue !== prev.queue;
      const indexChanged = state.index !== prev.index;
      if (queueChanged || (indexChanged && !setQueueIndex(state.index))) {
        pushQueue();
      }
      // A radio changes track without the queue moving: it is one item for the
      // whole broadcast, and only the stream knows when a song ends.
      if (queueChanged || indexChanged || state.streamInfo !== prev.streamInfo) pushNowPlaying();
      if (
        state.isPlaying !== prev.isPlaying ||
        state.shuffle !== prev.shuffle ||
        state.repeat !== prev.repeat ||
        queueChanged ||
        indexChanged ||
        state.streamInfo !== prev.streamInfo ||
        state.speed !== prev.speed ||
        state.isBuffering !== prev.isBuffering ||
        userSeek
      ) {
        pushState();
      } else if (positionChanged) {
        // Piggyback the audio engine's heartbeat; Android Auto extrapolates
        // between these anchors. No second JS clock wakes an idle phone.
        const now = Date.now(), interval = AppState.currentState === 'active' ? POSITION_PUSH_MS : BACKGROUND_POSITION_PUSH_MS;
        if (now < lastPositionPushAt || now - lastPositionPushAt >= interval) pushState();
      }
    });
    // The heart follows a song starred anywhere in the app.
    const unsubFavorites = onFavoritesChange(pushState);
    const unsubSpokenDefaults = useSettings.subscribe((s, prev) => {
      if (s.spokenDefaultSpeed !== prev.spokenDefaultSpeed && currentPlaybackRate(usePlayerStore.getState()) !== speedPushed) pushState();
    });
    const unsubSpokenSpeed = usePodcastPreferences.subscribe(() => {
      const rate = currentPlaybackRate(usePlayerStore.getState());
      if (rate !== speedPushed) pushState();
    });

    // ── Events from the car ──
    let browsePlayIntent = 0;
    const playSub = onPlay((e) => {
      // Something is playing from the car, so the wait no longer applies: fill
      // the tree in now rather than at the end of the delay. Once per drive, like
      // a connect: every tap in the car was a full rebuild.
      if (Date.now() - lastDeepAt > DEEP_MIN_INTERVAL_MS) scheduleDeep(0);
      const intent = ++browsePlayIntent;
      void (async () => {
        const session = useAuthStore.getState();
        if (session.hydrating) await session.hydrate();
        const { auth, offline } = useAuthStore.getState();
        if (!cancelled && intent === browsePlayIntent && (auth || offline)) {
          await handleBrowsePlay(e.mediaId, e.parentId);
        }
      })().catch(() => {});
    });
    const transportSub = onTransport((e) => {
      const beforePush = statePushes;
      const store = usePlayerStore.getState();
      // One count per button pressed in the car, so a report says what was
      // asked for out there. Everything below this line happens with the app in
      // the background, and the only other record of it is whatever the player
      // ends up doing.
      bump(`car · ${e.action}`);
      switch (e.action) {
        case 'play':
          if (!store.isPlaying) store.toggle();
          break;
        case 'pause':
          if (store.isPlaying) store.toggle();
          break;
        case 'next':
          store.next();
          break;
        case 'previous':
          store.previous();
          break;
        case 'seek':
          store.seekTo((e.value ?? 0) / 1000);
          break;
        case 'seekToIndex':
          store.jumpTo(Math.round(e.value ?? 0));
          break;
        case 'shuffle':
          if (Boolean(e.value) !== store.shuffle) store.toggleShuffle();
          break;
        case 'favorite':
          void toggleFavorite(currentSong(store));
          break;
        case 'repeat': {
          // The store cycles off→all→one; advance until the target is reached.
          for (let i = 0; i < 3 && usePlayerStore.getState().repeat !== e.value; i++) {
            usePlayerStore.getState().cycleRepeat();
          }
          break;
        }
      }
      // A seek is position-only and may land inside the heartbeat throttle.
      // Async commands are acknowledged now, then their changed state pushes
      // again through the subscription when the real operation completes.
      if (statePushes === beforePush) pushState();
    });

    return () => {
      cancelled = true;
      if (rebuildTimer) clearTimeout(rebuildTimer);
      if (deepTimer) clearTimeout(deepTimer);
      if (recentTimer) clearTimeout(recentTimer);
      unsubAuth();
      unsubLayout();
      unsubRecent();
      unsubPlayer();
      unsubFavorites();
      unsubSpokenSpeed();
      unsubSpokenDefaults();
      connectSub?.remove();
      sessionSub?.remove();
      browseSub?.remove();
      unsubPodcastChanges();
      playSub?.remove();
      transportSub?.remove();
    };
  }, []);

  return null;
}
