/**
 * The menu for choosing how fast what is playing runs (#151).
 *
 * Compact buttons keep the whole range close together for repeated changes.
 * The grid adapts to the available card width and font scale, and can scroll
 * on a short screen without reducing the user's chosen text size.
 *
 * Unlike every other sheet in the app, choosing does NOT close it: the change
 * is heard on the spot, so closing after each pick would mean reopening to
 * correct it. The close button, backdrop, and system Back are the way out.
 *
 * In its own component, and memoized, because it holds its own visibility:
 * opening it re-renders the modal instead of the player behind it.
 */
import { memo, useState } from 'react';
import { Platform, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { MenuGlassCardHeader } from '@/components/MenuGlassCard';
import { SheetModal } from '@/components/SheetModal';
import { MenuMorphItem } from '@/components/MenuMorphItem';
import { SliderRow, SwitchList } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { SPOKEN_PLAYBACK_SPEEDS } from '@/lib/spokenPlayback';
import { MAX_PITCH_SEMITONES } from '@/lib/trackTuning';
import { useEqualizer } from '@/store/equalizer';
import { canTuneCurrentTrack, currentTrackTuning, PLAYBACK_SPEEDS, currentSong, spokenSettingsKey, usePlayerStore } from '@/store/player';
import { usePodcastPreferences } from '@/store/podcastPreferences';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { useUpnp } from '@/store/upnp';
import { useJukebox } from '@/store/jukebox';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

export const SpeedSheet = memo(function SpeedSheet({
  openRef,
}: {
  openRef: React.MutableRefObject<() => void>;
}) {
  const t = useT();
  // Memoized, so the player repainting is not enough to bring this one along.
  const colors = useTheme();
  const { fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  // The longest label is 1.75×. Leave room for it at the chosen font scale
  // instead of truncating or shrinking it when three columns no longer fit.
  const minimumButtonWidth = Math.max(76, 52 * fontScale + 24);
  const columns = gridWidth > 0
    ? Math.max(1, Math.min(3, Math.floor((gridWidth + spacing.sm) / (minimumButtonWidth + spacing.sm))))
    : 3;
  const buttonWidth = gridWidth > 0 ? (gridWidth - (columns - 1) * spacing.sm) / columns : undefined;
  const globalSpeed = usePlayerStore((s) => s.speed);
  const songId = usePlayerStore((s) => currentSong(s)?.id);
  const remoteUpnp = useUpnp((s) => !!s.connected);
  const jukebox = useJukebox((s) => s.active);
  const temporary = usePlayerStore(currentTrackTuning);
  const canTune = usePlayerStore(canTuneCurrentTrack) && !remoteUpnp && !jukebox;
  const spokenKey = usePlayerStore((s) => spokenSettingsKey(currentSong(s)));
  const spoken = usePodcastPreferences((s) => spokenKey ? s.values[spokenKey] : undefined);
  const defaultSpeed = useSettings((s) => spokenKey ? s.spokenDefaultSpeed || undefined : undefined);
  const defaultVoice = useSettings((s) => spokenKey && s.spokenEnhanceVoice);
  const defaultSilence = useSettings((s) => spokenKey && s.spokenShortenSilence);
  const supported = useEqualizer((s) => s.supported);
  const toast = useToast((s) => s.show);
  const speechOnAndroid = Platform.OS === 'android' && !!spokenKey;
  const speed = Math.min(speechOnAndroid ? 3 : 2, spoken?.speed ?? defaultSpeed ?? temporary?.rate ?? globalSpeed);
  const speeds = speechOnAndroid ? SPOKEN_PLAYBACK_SPEEDS : PLAYBACK_SPEEDS;
  const setSpeed = usePlayerStore((s) => s.setSpeed);
  const setTrackTuning = usePlayerStore((s) => s.setTrackTuning);
  const setOption = (key: 'enhanceVoice' | 'shortenSilence', on: boolean) => {
    if (!spokenKey || spokenSettingsKey(currentSong(usePlayerStore.getState())) !== spokenKey) return;
    void usePodcastPreferences.getState().update(spokenKey, { [key]: on })
      .catch(() => toast(t("Couldn't save playback settings.")));
  };
  return (
    <SheetModal openRef={openRef} presentation="card">
      {(close) => (
        <>
          <MenuGlassCardHeader title={t('Playback speed')} onClose={close} />
          <ScrollView style={styles.options} contentContainerStyle={styles.optionsContent}
            showsVerticalScrollIndicator={false}>
            <View style={styles.row} onLayout={(event) => {
              const width = event.nativeEvent.layout.width;
              setGridWidth((old) => old === width ? old : width);
            }}>
              {speeds.map((v) => {
                const active = v === speed;
                return (
                  <MenuMorphItem
                    key={v}
                    menuItemId={`speed:${v}`}
                    keepOpen selected={active} fullWidth={false}
                    style={({ pressed }) => [
                      styles.chip,
                      buttonWidth != null ? { width: buttonWidth } : styles.initialChip,
                      active && { backgroundColor: colors.accent },
                      pressed && { opacity: 0.6 },
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    disabled={remoteUpnp || jukebox}
                    onPress={() => {
                      if (temporary && songId) setTrackTuning(songId, { rate: v });
                      else setSpeed(v);
                    }}
                  >
                    <Text style={[styles.chipText, active && { color: colors.onAccent }]}>
                      {`${v}×`}
                    </Text>
                  </MenuMorphItem>
                );
              })}
            </View>
            {canTune && songId ? (
              <>
                <SwitchList options={[{
                  label: t('Only this song'),
                  value: temporary !== null,
                  onChange: (enabled) => setTrackTuning(songId, enabled ? {} : null),
                }]} />
                {Platform.OS === 'android' && temporary ? (
                  <SliderRow
                    label={t('Pitch')}
                    value={temporary.semitones}
                    min={-MAX_PITCH_SEMITONES}
                    max={MAX_PITCH_SEMITONES}
                    formatValue={(value) => `${value > 0 ? '+' : ''}${value} ${t('Semitones')}`}
                    onChange={(semitones) => setTrackTuning(songId, { semitones })}
                  />
                ) : null}
              </>
            ) : null}
            {spokenKey ? <Text style={styles.note}>{t('Playback settings are saved for this show or audiobook.')}</Text> : null}
            {speechOnAndroid ? <SwitchList options={[
              ...(supported ? [{ label: t('Enhance speech'), value: spoken?.enhanceVoice ?? !!defaultVoice,
                onChange: (on: boolean) => setOption('enhanceVoice', on) }] : []),
              { label: t('Shorten silent pauses'), description: t('Keep original chapter and transcript timestamps.'),
                value: spoken?.shortenSilence ?? !!defaultSilence, onChange: (on) => setOption('shortenSilence', on) },
            ]} /> : null}
            {spokenKey && spoken && (spoken.speed != null || spoken.enhanceVoice != null || spoken.shortenSilence != null) ? (
              <MenuMorphItem menuItemId="speech:inherit" keepOpen accessibilityRole="button"
                disabled={remoteUpnp || jukebox}
                onPress={() => {
                  if (spokenSettingsKey(currentSong(usePlayerStore.getState())) !== spokenKey) return;
                  void usePodcastPreferences.getState().update(spokenKey, {
                    speed: undefined, enhanceVoice: undefined, shortenSilence: undefined,
                  }).catch(() => toast(t("Couldn't save playback settings.")));
                }}>
                <Text style={styles.note}>{t('Use default spoken audio settings')}</Text>
              </MenuMorphItem>
            ) : null}
          </ScrollView>
        </>
      )}
    </SheetModal>
  );
});

const styles = themed((colors) => ({
  options: { flexGrow: 0, flexShrink: 1 },
  optionsContent: { paddingBottom: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  note: { color: colors.textSecondary, fontSize: fontSize.sm, marginTop: spacing.md, marginBottom: spacing.sm },
  initialChip: { width: '30%' },
  chip: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: radius.lg,
    backgroundColor: colors.surfaceHighlight,
  },
  chipText: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
}));
