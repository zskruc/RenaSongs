/**
 * Settings › Quality & playback: streaming bitrate, crossfade and autoplay.
 *
 * Offline, what is server-side stays where it is and is greyed out instead of
 * being taken away, so looking for a setting never ends in an empty screen
 * (#114). In the local profile it is taken away: there is no server that will
 * come back to make it work, and half a screen of permanent grey is not a
 * promise, it is furniture (see `useLocalProfile`). What is left is what the
 * phone can do on its own, which is the whole Sound section and the switches
 * that have nothing to do with a server.
 *
 * Download-related settings live in Settings › Downloads, and lyrics options in
 * Settings › Player.
 */
import { DockScrollView } from '@/components/DockScrollView';
import { Platform } from 'react-native';
import { useRouter } from 'expo-router';

import {
  SelectList,
  SettingRow,
  SettingsGroup,
  SettingsPage,
  settingsStyles,
  SliderRow,
  SwitchList,
} from '@/components/SettingsUI';
import { useLocalProfile } from '@/hooks/useLocalProfile';
import { useT } from '@/i18n';
import { useEqualizer } from '@/store/equalizer';
import { useAuthStore } from '@/store/auth';
import { useTheme } from '@/theme';
import {
  BITRATE_OPTIONS,
  clampReplayGainPreamp,
  PAUSE_FADE_OPTIONS,
  REPLAY_GAIN_PREAMP_LIMIT,
  SPOKEN_REWIND_OPTIONS,
  SPOKEN_SKIP_OPTIONS,
  SPOKEN_SPEED_OPTIONS,
  TRANSCODE_FORMATS,
  useSettings,
} from '@/store/settings';

export default function PlaybackSettings() {
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const t = useT();
  const router = useRouter();
  // Setters are stable for the lifetime of this store. Only subscribe to the
  // preference values displayed on this page.
  const actions = useSettings.getState();
  const offline = useAuthStore((s) => s.offline);
  const local = useLocalProfile();
  const maxBitRate = useSettings((s) => s.maxBitRate);
  const setMaxBitRate = useSettings((s) => s.setMaxBitRate);
  const maxBitRateCellular = useSettings((s) => s.maxBitRateCellular);
  const setMaxBitRateCellular = useSettings((s) => s.setMaxBitRateCellular);
  const streamFormat = useSettings((s) => s.streamFormat);
  const setStreamFormat = useSettings((s) => s.setStreamFormat);
  const streamFormatCellular = useSettings((s) => s.streamFormatCellular);
  const setStreamFormatCellular = useSettings((s) => s.setStreamFormatCellular);
  const streamLosslessOnly = useSettings((s) => s.streamLosslessOnly);
  const setStreamLosslessOnly = useSettings((s) => s.setStreamLosslessOnly);
  const voiceSupported = useEqualizer((s) => s.supported);
  const autoplayOnLaunch = useSettings((s) => s.autoplayOnLaunch);
  const rememberMusicPosition = useSettings((s) => s.rememberMusicPosition);
  const queueKeepsOrder = useSettings((s) => s.queueKeepsOrder);
  const holdSeekMode = useSettings((s) => s.holdSeekMode);
  const applicationVolume = useSettings((s) => s.applicationVolume);
  const applicationVolumeEnabled = useSettings((s) => s.applicationVolumeEnabled);
  const lockScreenFavorite = useSettings((s) => s.lockScreenFavorite);
  const preloadCount = useSettings((s) => s.preloadCount);
  const spokenDefaultSpeed = useSettings((s) => s.spokenDefaultSpeed);
  const spokenSkipBackSec = useSettings((s) => s.spokenSkipBackSec);
  const spokenSkipForwardSec = useSettings((s) => s.spokenSkipForwardSec);
  const spokenRewindLimitSec = useSettings((s) => s.spokenRewindLimitSec);
  const spokenEnhanceVoice = useSettings((s) => s.spokenEnhanceVoice);
  const spokenShortenSilence = useSettings((s) => s.spokenShortenSilence);
  const skipOptions = SPOKEN_SKIP_OPTIONS.map((value) => ({
    value, label: value ? t('{n} seconds', { n: value }) : t('Keep original button'),
  }));
  const songRadioSource = useSettings((s) => s.songRadioSource);
  const gaplessEnabled = useSettings((s) => s.gaplessEnabled);
  const crossfadeMode = useSettings((s) => s.crossfadeMode);
  const autoplaySimilar = useSettings((s) => s.autoplaySimilar);
  const syncQueueFromServer = useSettings((s) => s.syncQueueFromServer);
  const setSyncQueueFromServer = useSettings((s) => s.setSyncQueueFromServer);
  const setAutoplaySimilar = useSettings((s) => s.setAutoplaySimilar);
  const crossfadeSec = useSettings((s) => s.crossfadeSec);
  const setCrossfadeSec = useSettings((s) => s.setCrossfadeSec);
  const pauseFadeMs = useSettings((s) => s.pauseFadeMs);
  const setPauseFadeMs = useSettings((s) => s.setPauseFadeMs);
  const preloadUpcoming = useSettings((s) => s.preloadUpcoming);
  const preferDownloads = useSettings((s) => s.preferDownloads);
  const setPreferDownloads = useSettings((s) => s.setPreferDownloads);
  const setPreloadUpcoming = useSettings((s) => s.setPreloadUpcoming);
  const replayGain = useSettings((s) => s.replayGain);
  const setReplayGain = useSettings((s) => s.setReplayGain);
  const replayGainPreampDb = useSettings((s) => s.replayGainPreampDb);
  const setReplayGainPreampDb = useSettings((s) => s.setReplayGainPreampDb);
  const headsetMultiTap = useSettings((s) => s.headsetMultiTap);
  const setHeadsetMultiTap = useSettings((s) => s.setHeadsetMultiTap);
  const keepScreenAwake = useSettings((s) => s.keepScreenAwake);
  const batteryWarning = useSettings((s) => s.batteryWarning);
  const setBatteryWarning = useSettings((s) => s.setBatteryWarning);
  const setKeepScreenAwake = useSettings((s) => s.setKeepScreenAwake);

  // Only "Original" is a word; the rest are a number and a unit that read the
  // same in every language.
  const bitrateOptions = BITRATE_OPTIONS.map((opt) => ({
    value: opt.value,
    label: opt.value === 0 ? t('Original') : opt.label,
  }));
  const codecOptions = TRANSCODE_FORMATS.map((v) => ({
    value: v,
    label: v === '' ? t('Server default') : v.toUpperCase(),
  }));

  return (
    <SettingsPage title={t('Playback & sound')}>
      <DockScrollView contentContainerStyle={settingsStyles.content}>
        <SettingsGroup title={t('On launch')}>
          <SwitchList options={[
            ...(Platform.OS === 'android' ? [{
              label: t('Play music on launch'),
              help: t('Resume the last song when opening the app from a cold start. Calls and audio from other apps take priority.'),
              value: autoplayOnLaunch,
              onChange: actions.setAutoplayOnLaunch,
            }] : []),
            {
              label: t('Remember music position'),
              help: t('When off, the restored song starts at the beginning. Podcast and audiobook progress is kept.'),
              value: rememberMusicPosition,
              onChange: actions.setRememberMusicPosition,
            },
          ]} />
        </SettingsGroup>

        <SettingsGroup title={t('Sound')}>
          <SliderRow
            label={t('Crossfade')}
            value={crossfadeSec}
            max={12}
            formatValue={(v) => (v === 0 ? t('No') : `${v} s`)}
            onChange={setCrossfadeSec}
          />
          {crossfadeSec > 0 ? (
            <SelectList label={t('Crossfade mode')}
              description={t('Smart mode uses the track tempo and duration. Consecutive album tracks stay together.')}
              options={[
                { value: 'fixed', label: t('Fixed duration') },
                { value: 'smart', label: t('Smart overlap') },
              ]}
              value={crossfadeMode}
              onChange={actions.setCrossfadeMode}
            />
          ) : (
            <SwitchList options={[{
              label: t('Gapless playback'),
              help: t('Prepare the next track in the player before this one ends. Available when crossfade is off.'),
              value: gaplessEnabled,
              onChange: actions.setGaplessEnabled,
            }]} />
          )}
          <SelectList
            label={t('Pause and resume fade')}
            options={PAUSE_FADE_OPTIONS.map((value) => ({
              value, label: value ? t('{n} ms', { n: value }) : t('Off'),
            }))}
            value={pauseFadeMs}
            onChange={setPauseFadeMs}
          />
          <SelectList
            label={t('Normalize volume')}
            description={t("Uses your files' ReplayGain tags.")}
            options={[
              { value: 'off', label: t('Off') },
              { value: 'auto', label: t('Automatic') },
              { value: 'track', label: t('By track') },
              { value: 'album', label: t('By album') },
            ]}
            value={replayGain}
            onChange={setReplayGain}
          />
          {/* Only with normalization on: with nothing normalizing, there is no
              level to move and the slider would do nothing at all. No description
              either: it sits right under the one that explains normalizing, and a
              paragraph that tall makes the row jump while the slider moves. */}
          {replayGain === 'off' ? null : (
            <SliderRow
              label={t('Pre-amp')}
              value={replayGainPreampDb}
              min={-REPLAY_GAIN_PREAMP_LIMIT}
              max={REPLAY_GAIN_PREAMP_LIMIT}
              step={0.5}
              formatValue={(v) => `${v > 0 ? '+' : ''}${clampReplayGainPreamp(v).toFixed(1)} dB`}
              // The slider covers the whole range in half dB steps; the tenths
              // that a finger can't land on are what the pad is for.
              fineTune={{ step: 0.1, doneLabel: t('Done') }}
              onChange={setReplayGainPreampDb}
            />
          )}
          <SwitchList options={[{
            label: t('Independent app volume'),
            help: t('The player slider adjusts this app only. Hardware buttons still control system volume.'),
            value: applicationVolumeEnabled,
            onChange: actions.setApplicationVolumeEnabled,
          }]} />
          {applicationVolumeEnabled ? (
            <SliderRow label={t('App volume level')} min={0} max={100} step={1}
              value={Math.round(applicationVolume * 100)}
              formatValue={(v) => `${v}%`}
              onChange={(percent) => actions.setApplicationVolume(percent / 100)}
            />
          ) : null}
          <SettingRow
            icon="options-outline" label={t('Equalizer')}
            chevron
            onPress={() => router.push('/settings/equalizer')}
          />
          <SettingRow icon="pulse-outline" label={t('Local loudness analysis')} chevron onPress={() => router.push('/settings/loudness-analysis')} />
        </SettingsGroup>

        <SettingsGroup title={t('Playback')}>
          <SelectList
            label={t('Hold previous or next')}
            options={[
              { value: 'off', label: t('Preview adjacent tracks') },
              { value: 'smooth', label: t('Seek at constant speed') },
              { value: 'accelerate', label: t('Seek with acceleration') },
            ]}
            value={holdSeekMode}
            onChange={actions.setHoldSeekMode}
          />
          <SwitchList options={[{
            label: t('Keep queue in order'),
            help: t('Show the full queue as a single list. The highlight follows playback without moving tracks.'),
            value: queueKeepsOrder,
            onChange: actions.setQueueKeepsOrder,
          }]} />
          {local ? null : (
            <SwitchList
              options={[
                {
                  label: t('Autoplay'),
                  help: t('Play similar songs when the queue ends. Mixes always do.'),
                  value: autoplaySimilar,
                  onChange: setAutoplaySimilar,
                  disabled: offline,
                },
                {
                  label: t('Pick up the queue from other players'),
                  help: t(
                    'On opening with nothing playing, take the newer queue another player left on the server.',
                  ),
                  value: syncQueueFromServer,
                  onChange: setSyncQueueFromServer,
                  disabled: offline,
                },
              ]}
            />
          )}
          {local ? null : (
            <SelectList
              label={t('Song radio source')}
              description={t('For mixes and autoplay. Server first fills gaps with related tracks. Server only stops if the server has no matches.')}
              options={[
                { value: 'automatic', label: t('Automatic') },
                { value: 'serverFirst', label: t('Server first') },
                { value: 'serverOnly', label: t('Server only') },
              ]}
              value={songRadioSource}
              onChange={actions.setSongRadioSource}
              disabled={offline}
            />
          )}
          {/* Its own screen: two sliders and a line of explanation is more than
              fits under a heading here, and it is a thing somebody sets once. */}
          <SettingRow icon="repeat-outline" label={t('A–B repeat')} chevron onPress={() => router.push('/playback-range')} />
          <SettingRow icon="shuffle-outline" label={t('Shuffle preference')} chevron onPress={() => router.push('/settings/shuffle')} />
          <SettingRow icon="headset-outline" label={t('Playback assists')} chevron onPress={() => router.push('/settings/playback-assists')} />
          <SettingRow icon="link-outline" label={t('Linked songs in shuffle')} chevron onPress={() => router.push('/settings/shuffle-links')} />
          <SettingRow icon="cut-outline" label={t('Skip leading and trailing silence')} chevron onPress={() => router.push('/settings/silence-trim')} />
          <SettingRow
            icon="musical-notes-outline" label={t('Scrobbling')}
            chevron
            onPress={() => router.push('/settings/scrobbling')}
          />
        </SettingsGroup>

        <SettingsGroup title={t('Podcasts and audiobooks')}>
          <SelectList
            label={t('Default spoken audio speed')}
            description={t('Settings saved for a show or book take priority.')}
            options={SPOKEN_SPEED_OPTIONS.filter((rate) => Platform.OS === 'android' || rate <= 2).map((value) => ({
              value, label: value ? `${value}×` : t('Follow music speed'),
            }))}
            value={spokenDefaultSpeed}
            onChange={actions.setSpokenDefaultSpeed}
          />
          <SelectList label={t('Skip back instead of previous')} options={skipOptions}
            value={spokenSkipBackSec} onChange={actions.setSpokenSkipBackSec} />
          <SelectList label={t('Skip forward instead of next')} options={skipOptions}
            value={spokenSkipForwardSec} onChange={actions.setSpokenSkipForwardSec} />
          <SelectList
            label={t('Smart rewind on resume')}
            description={t('Longer pauses rewind further, up to the selected limit.')}
            options={SPOKEN_REWIND_OPTIONS.map((value) => ({
              value, label: value ? t('{n} seconds', { n: value }) : t('Off'),
            }))}
            value={spokenRewindLimitSec}
            onChange={actions.setSpokenRewindLimitSec}
          />
          {Platform.OS === 'android' ? (
            <SwitchList options={[
              ...(voiceSupported ? [{
                label: t('Enhance speech'),
                value: spokenEnhanceVoice,
                onChange: actions.setSpokenEnhanceVoice,
              }] : []),
              {
                label: t('Shorten silent pauses'),
                value: spokenShortenSilence,
                onChange: actions.setSpokenShortenSilence,
              },
            ]} />
          ) : null}
        </SettingsGroup>

        {/* Nothing here exists without a server to stream from, so the local
            profile does not get the section at all: it is the one profile where
            these will never do anything (see `useLocalProfile`). Everything
            below it stands on its own and stays. */}
        {local ? null : (
          <>
            {/* The first title sticks to the header (no section margin). */}
            {/* Offline there is no stream, so none of this does anything. It is
                greyed out rather than taken away: a setting that is not where you
                left it sends you hunting through every other screen before you work
                out it was never there (#114). What each one says still holds for
                when the connection is back. A line saying as much used to stand
                here; a whole section in grey already says it, and being told twice
                reads like being talked down to (raised by @ztx-lyghters). */}
            {/* First, because it is the question of whether any of the quality
                settings below apply to a song at all. It used to sit under them,
                which read fine while they were four plain rows; under a heading it
                would have looked like one more mobile data setting. */}
            <SettingsGroup title={t('Streaming')}>
              <SelectList
                label={t('Play downloaded songs from the phone')}
                description={t(
                  'Playing the file costs no data. Choose otherwise if your downloads are smaller copies. Offline, the file is always used.',
                )}
                options={[
                  { value: 'always', label: t('Always') },
                  { value: 'cellular', label: t('On mobile data only') },
                  { value: 'original', label: t('Only if it is the original file') },
                  { value: 'never', label: t('Never') },
                ]}
                value={preferDownloads}
                onChange={setPreferDownloads}
                disabled={offline}
              />
              <SwitchList
                options={[
                  {
                    label: t('Preload upcoming tracks'),
                    value: preloadUpcoming,
                    onChange: setPreloadUpcoming,
                    disabled: offline,
                  },
                ]}
              />
              {preloadUpcoming ? (
                <SliderRow label={t('Tracks to preload')} min={1} max={8} step={1} value={preloadCount}
                  formatValue={(v) => String(v)} disabled={offline}
                  onChange={actions.setPreloadCount} />
              ) : null}
              <SwitchList
                options={[
                  {
                    label: t('Transcode lossless files only'),
                    help: t(
                      'MP3, AAC, Opus and other lossy files stream as they are. Only files like FLAC are transcoded.',
                    ),
                    value: streamLosslessOnly,
                    onChange: setStreamLosslessOnly,
                    // Nothing to skip when neither network transcodes.
                    disabled: offline || (maxBitRate === 0 && maxBitRateCellular === 0),
                  },
                ]}
              />
            </SettingsGroup>
            {/* One set per network, each under a heading of its own, instead of
                four rows in a row telling them apart by what is in brackets. The
                brackets stay: read on its own, out of the group it is under, a row
                still has to say which network it is about. Last in the section, so
                nothing after them falls under a heading it has nothing to do
                with. */}
            <SettingsGroup title="Wi-Fi">
              <SelectList
                label={t('Streaming quality (Wi-Fi)')}
                options={bitrateOptions}
                value={maxBitRate}
                onChange={setMaxBitRate}
                disabled={offline}
              />
              {/* Each codec right under its own quality: the codec only applies
                  where a bitrate is set. At "Original" nothing is transcoded, so the
                  codec of that network has nothing to do and is greyed out rather
                  than silently ignored (#72). */}
              <SelectList
                label={t('Streaming codec (Wi-Fi)')}
                description={
                  maxBitRate > 0
                    ? t('Your server must support it.')
                    : t('At “Original” quality nothing is transcoded.')
                }
                options={codecOptions}
                value={streamFormat}
                onChange={setStreamFormat}
                disabled={offline || maxBitRate === 0}
                // "Not used" is about the quality above being "Original", which is
                // still worth saying offline; being offline is not, or every row in
                // the section would repeat the line already above it.
                disabledLabel={maxBitRate === 0 ? t('Not used') : undefined}
              />
            </SettingsGroup>
            {/* No descriptions in this group on purpose: they would be the same two
                paragraphs as above, in the same section. The Wi-Fi pair explains
                both. */}
            <SettingsGroup title={t('Mobile data')}>
              <SelectList
                label={t('Streaming quality (mobile data)')}
                options={bitrateOptions}
                value={maxBitRateCellular}
                onChange={setMaxBitRateCellular}
                disabled={offline}
              />
              <SelectList
                label={t('Streaming codec (mobile data)')}
                options={codecOptions}
                value={streamFormatCellular}
                onChange={setStreamFormatCellular}
                disabled={offline || maxBitRateCellular === 0}
                disabledLabel={maxBitRateCellular === 0 ? t('Not used') : undefined}
              />
            </SettingsGroup>
          </>
        )}

        <SettingsGroup title={t('System::section')}>
        <SwitchList
          options={[
            ...(Platform.OS === 'android' ? [{
              label: t('Show favorite on lock screen'),
              value: lockScreenFavorite,
              onChange: actions.setLockScreenFavorite,
            }, {
              label: t('Headset button shortcuts'),
              description: t('Press twice for next and three times for previous. A single press waits briefly for more taps.'),
              value: headsetMultiTap,
              onChange: setHeadsetMultiTap,
            }] : []),
            {
              label: t('Keep screen on'),
              value: keepScreenAwake,
              onChange: setKeepScreenAwake,
            },
            {
              label: t('Warn about battery optimization'),
              value: batteryWarning,
              onChange: setBatteryWarning,
            },
          ]}
        />
        </SettingsGroup>
      </DockScrollView>
    </SettingsPage>
  );
}
