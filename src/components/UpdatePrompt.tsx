/**
 * Says that a newer Resonus is out, and installs it.
 *
 * The throttle lives in `checkForUpdate`, so asking here is cheap and this
 * asks on every occasion somebody could have come back to a newer release:
 * the launch, every return to the foreground, the moment the network comes
 * back, and a timer for the app left open. All four go through the same
 * throttled call, which turns them into "at most once every few hours".
 *
 * That list is the fix for a report that the switch did nothing. It used to be
 * the launch alone, once per process, and a music player's process outlives its
 * launches by days, so for anyone who never swipes the app away there was no
 * second occasion.
 *
 * The one state that stops all four is offline mode chosen by hand, which is
 * the only place anybody says "use no network" (#179). Not the app's offline
 * flag as a whole: that one is on for the local profile, where it means having
 * no music server rather than wanting no internet, and reading it as the latter
 * is what left those users never asked at all. Nor an automatic offline, where
 * the server is what stopped answering and the connection is very likely fine.
 *
 * Closing it asks again on the next round, and the switch in Settings › About
 * is the one that stops all of it. There is no per-version dismissal: a few
 * hours of quiet is short enough not to need one, and a release somebody said
 * no to once is the release they are still on when they report the bug it
 * fixed.
 *
 * The download has its own window rather than living in the dialog: 57 MB needs
 * a progress bar and a way out, and `Dialog` is built for a question.
 */
import { MenuGlassCardFrame, MenuGlassCardHeader } from '@/components/MenuGlassCard';
import { ReleaseNewsContent, ReleaseUpdateAction } from '@/components/ReleaseNewsContent';
import { usePopupMorphPresence } from '@/hooks/usePopupMorphPresence';
import { useEffect } from 'react';
import {
  AppState,
  Modal,
  ScrollView,
  Text,
} from 'react-native';

import { useT } from '@/i18n';
import { clearDownloadedApk, currentVersion } from '@/lib/appUpdate';
import { PROJECT_NAME } from '@/lib/project';
import { colors, fontSize, spacing } from '@/theme';
import { useAuthStore } from '@/store/auth';
import { useNetworkType } from '@/store/networkType';
import { useSettings } from '@/store/settings';
import { useUpdate } from '@/store/update';

/** Whether this launch has already cleaned up after the previous one. */
let swept = false;

/**
 * How often the app-left-open timer comes round. Not the throttle: that one is
 * in `checkForUpdate` and is what decides whether a tick does anything. This
 * only has to be short enough that a session spent inside the app crosses it,
 * and long enough to cost nothing when it doesn't.
 */
const TICK_MS = 30 * 60 * 1000;

export function UpdatePrompt() {
  const t = useT();
  const channel = useSettings((s) => s.updateChannel);
  const enabled = useSettings((s) => s.updateCheck);
  const hydrated = useSettings((s) => s.hydrated);
  const connected = useNetworkType((s) => s.connected);
  const cellular = useNetworkType((s) => s.cellular);
  // Offline mode as an instruction rather than as a circumstance: a server
  // account whose owner pressed the button in Settings. The local profile
  // (`offline` with no account) and a fall to offline are both `offline` too,
  // and neither of them is somebody asking for radio silence.
  const byChoice = useAuthStore((s) => s.offline && !s.autoOffline && !!s.auth);
  // Not on top of the welcome of a new install. Somebody who cannot get past
  // the sign in is still told: a newer version may be what they need.
  const noProfile = useAuthStore((s) => !s.auth && !s.offline && s.profiles.length === 0);
  const signInFailed = useUpdate((s) => s.signInFailed);
  const waiting = noProfile && !signInFailed;
  const phase = useUpdate((s) => s.phase);
  const release = useUpdate((s) => s.release);
  const progress = useUpdate((s) => s.progress);
  const check = useUpdate((s) => s.check);
  const start = useUpdate((s) => s.start);
  const resume = useUpdate((s) => s.resume);
  const close = useUpdate((s) => s.close);
  const downloadPopup = usePopupMorphPresence(phase === 'offered' || phase === 'downloading', release?.version);
  const cancelDownload = () => phase === 'downloading' ? close() : downloadPopup.close(close);

  // Whatever a previous run downloaded is 57 MB of somebody's storage, and by
  // now it has either been installed or given up on. Not tied to the switch:
  // the bytes are already spent and want clearing either way.
  useEffect(() => {
    if (swept) return;
    swept = true;
    clearDownloadedApk();
  }, []);

  // Only once the settings are read from disk: before that `updateCheck` is its
  // default (on), and someone who had turned it off would be checked on anyway.
  //
  // `connected` is in the dependencies rather than only in the guard, which is
  // what makes "the network came back" one of the occasions: the effect re-runs
  // on the change and the first thing it does is ask.
  useEffect(() => {
    if (!hydrated || !enabled || !connected || byChoice || waiting) return;
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    const timer = setInterval(() => void check(), TICK_MS);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [hydrated, enabled, connected, byChoice, waiting, check, channel]);

  // The answer to «install unknown apps» is not returned to us: the system
  // screen is another app, and coming back is the only news we get.
  useEffect(() => {
    if (phase !== 'permission') return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') resume();
    });
    return () => sub.remove();
  }, [phase, resume]);

  return <Modal visible={downloadPopup.mounted} transparent animationType="none"
    onRequestClose={cancelDownload} onShow={downloadPopup.animation.onModalShow}>
    <MenuGlassCardFrame onClose={cancelDownload} maxWidth={420} menuDragEnabled={phase !== 'downloading'}
      motion={downloadPopup.animation.motion} backdropStyle={downloadPopup.animation.backdropStyle}
      cardStyle={downloadPopup.animation.sheetStyle} onLayout={downloadPopup.animation.onSheetLayout}>
      <MenuGlassCardHeader title={t(phase === 'downloading' ? 'Downloading update' : 'Update available')} onClose={cancelDownload} />
      <ScrollView style={{ maxHeight: 390, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
        {cellular && phase === 'offered' && release?.size ? <Text style={{ color: colors.textSecondary, fontSize: fontSize.sm, lineHeight: 21, marginBottom: spacing.md }}>
          {t('{app} {new} is out. You have {old}. The download is about {mb} MB.', {
            app: PROJECT_NAME, new: release.version, old: currentVersion(), mb: Math.round(release.size / 1_000_000),
          })}
        </Text> : null}
        {release ? <ReleaseNewsContent release={release} /> : null}
      </ScrollView>
      <ReleaseUpdateAction progress={progress} downloading={phase === 'downloading'} start={start} cancel={cancelDownload} />
    </MenuGlassCardFrame>
  </Modal>;
}
