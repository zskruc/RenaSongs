import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { refreshStaleFavoriteShows } from '@/api/podcasts';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useNetworkType } from '@/store/networkType';

const SCAN_MS = 30 * 60_000;
let pull: (() => void) | undefined;

/** The mounted foreground owner supplies cancellation for Home's pull gesture. */
export function requestPodcastHomeRefresh() { pull?.(); }

/** Only check while awake. A short app switch cannot launch another scan;
 * a physical reconnect can retry a pass skipped while the device was offline. */
export function usePodcastAutoRefresh(enabled = true): void {
  const auth = useAuthStore((state) => state.auth), profile = profileScopeId();
  const [epoch, setEpoch] = useState(0);
  useEffect(() => useAuthStore.subscribe((next, previous) => {
    if (next.auth !== previous.auth || next.offline !== previous.offline || next.autoOffline !== previous.autoOffline
      || next.offlineSource !== previous.offlineSource) setEpoch((value) => value + 1);
  }), []);
  useEffect(() => {
    if (!enabled) return;
    const state = useAuthStore.getState();
    if (state.offline && !state.autoOffline) return;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let nextScan = 0;
    const active = () => AppState.currentState === 'active' && auth === useAuthStore.getState().auth
      && profile === profileScopeId();
    const schedule = (delay: number) => {
      clearTimeout(timer);
      if (active()) timer = setTimeout(() => check(false), delay);
    };
    const stop = () => {
      clearTimeout(timer);
      controller?.abort();
      controller = undefined;
    };
    const check = (home: boolean) => {
      if (!active()) return;
      clearTimeout(timer);
      const ticket = controller ??= new AbortController();
      const current = () => controller === ticket && active();
      void refreshStaleFavoriteShows({ signal: ticket.signal, expectedProfile: profile, current, home })
        .catch(() => {}).finally(() => {
          if (!current()) return;
          controller = undefined;
          nextScan = Date.now() + SCAN_MS;
          schedule(SCAN_MS);
        });
    };
    const manual = () => check(true);
    pull = manual;
    schedule(4000);
    const subscription = AppState.addEventListener('change', (value) => {
      if (value !== 'active') stop();
      else schedule(Math.max(1000, nextScan - Date.now()));
    });
    const network = useNetworkType.subscribe((next, previous) => {
      if (next.connected && !previous.connected && !controller) schedule(1000);
    });
    return () => {
      if (pull === manual) pull = undefined;
      stop(); network(); subscription.remove();
    };
  }, [enabled, auth, profile, epoch]);
}
