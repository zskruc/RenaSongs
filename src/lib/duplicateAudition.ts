/** Short, foreground-only comparison. Never enqueue a copy or install a new
 * lock screen player: neither play counts nor the real queue belong to previews. */
import { createAudioPlayer, type AudioPlayer, type AudioSource, type AudioStatus } from 'expo-audio';
import { AppState } from 'react-native';
import { streamUrl, type Song } from '@/api/backend';
import { isOfflineMode } from '@/api/netGate';
import { cueDeletionBlocked } from '@/lib/cueDeletionLease';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { isJukeboxActive, useJukebox } from '@/store/jukebox';
import { useLibraries } from '@/store/libraries';
import { localPlaybackVolume, localSourceFor, playbackIntentVersion, playbackUserSeekVersion, streamTargetFor, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { isUpnpConnected, useUpnp } from '@/store/upnp';

const seconds = 15;
const remote = () => isUpnpConnected() || isJukeboxActive();
export type AuditionState = { id: string; loading: boolean } | undefined;
type Notify = (state: AuditionState, error?: boolean) => void;
let stopActive: (() => void) | undefined;
export function stopDuplicateAudition() { stopActive?.(); }

function previewSource(song: Song): AudioSource | undefined {
  if (!song.id || song.podcastChannelId || (song.url && !song.cueSourceId) || cueDeletionBlocked(song)) return;
  const { auth, offline } = useAuthStore.getState();
  const start = song.cueSourceId ? song.cueStartSec ?? 0 : 0;
  const end = Math.min(start + seconds, song.cueSourceId ? song.cueEndSec ?? Infinity : Infinity);
  if (!Number.isFinite(start) || start < 0 || !(end > start)) return;
  let uri = localSourceFor(song);
  if (uri) {
    if (!/^(file|content):\/\//i.test(uri)) return;
  } else {
    if (!auth || offline || isOfflineMode() || song.cueSourceId || song.localUri) return;
    const { bitRate, format } = streamTargetFor(song);
    uri = streamUrl(auth, song.id, bitRate, 0, format);
  }
  return { uri, mediaId: song.id, clipStartSec: start, clipEndSec: end };
}

/** Keep the pause across A/B switches. Discard it on a new play or seek
 * intention, a sleep timer, an interruption or a change of library/output. */
export function createDuplicateAudition(notify: Notify) {
  const owner = useAuthStore.getState(), profile = profileScopeId(), folders = useLibraries.getState().disabled;
  let disposed = false;
  const current = () => {
    const state = useAuthStore.getState();
    return !disposed && AppState.currentState === 'active' && !remote() && !state.hydrating
      && profile !== 'default' && profile === profileScopeId() && state.auth === owner.auth
      && state.offlineSource === owner.offlineSource && state.offline === owner.offline
      && folders === useLibraries.getState().disabled;
  };
  let id: string | undefined, output: AudioPlayer | undefined, subscription: { remove(): void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lease: { resume: boolean; readyAt: number; valid: () => boolean; subscriptions: (() => void)[] } | undefined;

  function release() {
    clearTimeout(timer);
    const player = output;
    output = undefined;
    id = undefined;
    subscription?.remove();
    subscription = undefined;
    if (!player) return;
    // remove() unregisters from Expo Audio's registry. release() actually
    // releases the SharedObject and its Media3 decoder, even before GC.
    try { player.pause(); } catch { /* already detached */ }
    try { player.remove(); } catch { /* already detached */ }
    try { player.release(); } catch { /* already detached */ }
  }

  function stop(resume = true, error = false) {
    if (stopActive === stop) stopActive = undefined;
    const held = lease;
    lease = undefined;
    held?.subscriptions.forEach(unsubscribe => unsubscribe());
    release();
    notify(undefined, error);
    if (resume && held?.resume && held.valid()) usePlayerStore.getState().toggle();
  }

  function borrow() {
    stopDuplicateAudition();
    const before = usePlayerStore.getState();
    if (before.isPlaying) before.toggle();
    const intent = playbackIntentVersion(), seek = playbackUserSeekVersion();
    const valid = () => {
      const p = usePlayerStore.getState();
      return current() && !p.isPlaying && p.index === before.index && p.queue === before.queue
        && intent === playbackIntentVersion() && seek === playbackUserSeekVersion()
        && (!before.sleepEndsAt || before.sleepEndsAt > Date.now()) && p.sleepEndsAt === before.sleepEndsAt;
    };
    const check = () => { if (!valid()) stop(false); };
    const delay = before.isPlaying ? useSettings.getState().pauseFadeMs : 0;
    lease = {
      valid, resume: before.isPlaying, readyAt: Date.now() + (delay ? delay + 32 : 0),
      subscriptions: [usePlayerStore.subscribe(check), useSettings.subscribe((state, prev) => {
        if (output && (state.applicationVolumeEnabled !== prev.applicationVolumeEnabled
          || state.applicationVolume !== prev.applicationVolume)) output.volume = localPlaybackVolume();
      }), useAuthStore.subscribe(check), useLibraries.subscribe(check), useUpnp.subscribe(check), useJukebox.subscribe(check)],
    };
    stopActive = stop;
  }

  function start(song: Song, source: AudioSource) {
    if (song.id !== id) return;
    if (!lease?.valid()) { stop(false); return; }
    if (cueDeletionBlocked(song)) { stop(true, true); return; }
    try {
      const player = createAudioPlayer(source, { updateInterval: 250 });
      output = player;
      player.volume = localPlaybackVolume();
      let audible = false;
      subscription = player.addListener('playbackStatusUpdate', (status: AudioStatus & { playWhenReady?: boolean }) => {
        if (output !== player) return;
        if (!lease?.valid() || status.playWhenReady === false) { stop(false); return; }
        if (status.error) { stop(true, true); return; }
        if (status.didJustFinish || status.currentTime >= seconds) { stop(); return; }
        if (status.playing && status.isLoaded && !audible) {
          audible = true;
          clearTimeout(timer);
          timer = setTimeout(() => { if (output === player) stop(); }, (seconds + 5) * 1000);
          notify({ id: song.id, loading: false });
        } else if (audible && !status.playing && !status.isBuffering) stop(false);
      });
      timer = setTimeout(() => { if (output === player) stop(true, true); }, 12000);
      player.play();
    } catch { stop(true, true); }
  }

  return {
    toggle(song: Song) {
      if (disposed) return;
      if (id === song.id) { stop(); return; }
      if (!current()) { stop(false, true); return; }
      let source: AudioSource | undefined;
      try { source = previewSource(song); } catch { /* Keep credentials out of user messages. */ }
      if (!source) { stop(true, true); return; }
      release();
      if (!lease) borrow();
      id = song.id;
      notify({ id, loading: true });
      const delay = (lease?.readyAt ?? 0) - Date.now();
      if (delay > 0) timer = setTimeout(() => start(song, source), delay);
      else start(song, source);
    },
    dispose() {
      if (lease) stop();
      disposed = true;
    },
  };
}
