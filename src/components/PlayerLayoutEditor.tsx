import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';

import { COVER, songCoverUrl } from '@/api/data';
import { Cover } from '@/components/Cover';
import { DockScrollView } from '@/components/DockScrollView';
import Icon from '@/components/Icon';
import { ExpandPlayerPreview } from '@/components/PlayerPreviewStage';
import { MenuGlassCardHeader } from '@/components/MenuGlassCard';
import { MenuMorphItem } from '@/components/MenuMorphItem';
import { SelectList, SettingRow, SettingsGroup, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { SheetModal } from '@/components/SheetModal';
import { toneOf } from '@/hooks/useDominantColor';
import { useT } from '@/i18n';
import { PLAYER_ACTION_ICONS, PLAYER_ACTION_LABELS } from '@/lib/playerActionIcons';
import {
  MAX_BAR_ACTIONS, PLAYER_ACTIONS, PLAYER_LAYOUT_PRESETS,
  assignPlayerAction, moveBarAction, playerLayoutFor, withPlayerLayout,
  type PlayerAction, type PlayerControlLayout, type PlayerLayoutConfig, type PlayerLayoutKind, type PlayerSlot,
} from '@/lib/playerControlLayout';
import { profileScopeId } from '@/store/auth';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

type Page = 'player' | 'lyrics';
type Translate = ReturnType<typeof useT>;
const SINGLE = ['header', 'leading', 'trailing'] as const;
const PRESETS = ['default', 'primuse', 'minimal', 'extended'] as const;

function position(t: Translate, slot: PlayerSlot) {
  if (typeof slot === 'number') return t('Bottom button {n}', { n: slot + 1 });
  if (slot === 'header') return t('By the title');
  return slot === 'leading' ? t('Left of playback') : t('Right of playback');
}

function actionAt(layout: PlayerControlLayout, slot: PlayerSlot) {
  return (typeof slot === 'number' ? layout.bar[slot] : layout[slot]) ?? null;
}

function sameButtons(a: PlayerControlLayout, b: PlayerControlLayout) {
  return SINGLE.every(slot => a[slot] === b[slot]) &&
    a.bar.length === b.bar.length && a.bar.every((action, index) => action === b.bar[index]);
}

/** Touch targets in this preview edit shortcuts. None of them control playback. */
function Preview({ config, lyrics, layout, edit, volume }: {
  config: PlayerLayoutConfig; lyrics: boolean; layout: PlayerControlLayout;
  edit: (slot: PlayerSlot) => void; volume: boolean;
}) {
  const t = useT();
  const { accent } = useTheme();
  const song = usePlayerStore(currentSong);
  const artist = song?.artist || t('Sample artist');
  const album = song ? song.album : t('Sample album');
  const editable = !lyrics || !!config.lyrics;
  const controls = !lyrics || config.showLyricBar;
  const slotButton = (slot: PlayerSlot) => {
    const action = actionAt(layout, slot);
    if (!editable) return <View key={slot} style={styles.target}>
      {action && <Icon name={PLAYER_ACTION_ICONS[action]} size={21} color="white" />}
    </View>;
    return <Pressable key={slot} accessibilityRole="button" accessibilityLabel={position(t, slot)}
      accessibilityValue={{ text: action ? t(PLAYER_ACTION_LABELS[action]) : t('Leave empty') }}
      onPress={() => edit(slot)} style={({ pressed }) => [styles.target, pressed && styles.pressed]}>
      <View style={styles.placeholder}>
        <Icon name={action ? PLAYER_ACTION_ICONS[action] : 'add'} size={20} color="white" />
      </View>
    </Pressable>;
  };
  const level = volume && !lyrics && <View style={styles.level}>
    <Icon name="volume-low" size={13} color="#FFFFFFB8" />
    <View style={[styles.track, styles.flex]}><View style={styles.volume} /></View>
    <Icon name="volume-high" size={13} color="#FFFFFFB8" />
  </View>;
  return (
    <LinearGradient colors={[toneOf(accent, .31, .42), toneOf(accent, .14, .36)]} style={styles.preview}>
      <View style={styles.title}>
        <Cover size={42} uri={song ? songCoverUrl(song, COVER.thumb) : undefined} />
        <View style={styles.flex}>
          <Text numberOfLines={1} style={styles.song}>{song?.title || t('Sample track')}</Text>
          <Text numberOfLines={1} style={styles.artist}>{config.showAlbum && album ? [artist, album].join(' · ') : artist}</Text>
        </View>
        {(editable || controls) && slotButton('header')}
        <Icon name="ellipsis-horizontal-circle-outline" size={27} color="white" />
      </View>
      {lyrics && <View style={styles.words}>
        {[1, 2].map(n => <Text key={n} numberOfLines={1} style={[styles.song, n === 2 && styles.dim]}>
          {t('Sample lyric line {n}', { n })}
        </Text>)}
      </View>}
      {controls && <>
        <View style={styles.track}><View style={styles.progress} /></View>
        {!config.volumeBelow && level}
        <View style={styles.buttons}>
          {slotButton('leading')}
          <Icon name="play-skip-back" size={21} color="white" />
          <Icon name="play" size={31} color="white" />
          <Icon name="play-skip-forward" size={21} color="white" />
          {slotButton('trailing')}
        </View>
        {config.volumeBelow && level}
        {layout.bar.length > 0 && <View style={[styles.buttons, styles.bottom]}>
          {layout.bar.map((_, index) => slotButton(index))}
        </View>}
      </>}
    </LinearGradient>
  );
}

export function PlayerLayoutEditor({ initialPage }: { initialPage: Page }) {
  const t = useT();
  const colors = useTheme();
  const { height, width, fontScale } = useWindowDimensions();
  const [page, setPage] = useState(initialPage);
  const [kind, setKind] = useState<PlayerLayoutKind>('music');
  const layouts = useSettings(s => s.playerLayout);
  const config = playerLayoutFor(layouts, kind);
  const follows = kind !== 'music' && !layouts.overrides?.[kind];
  const media = { music: t('Music'), podcast: t('Podcasts'), audiobook: t('Audiobooks'), radio: t('Radio') };
  const volume = useSettings(s => s.showSystemVolume);
  const lyrics = page === 'lyrics';
  const layout = lyrics ? config.lyrics ?? config.cover : config.cover;
  const independent = !lyrics || !!config.lyrics;
  const controls = !lyrics || config.showLyricBar;
  // Freeze the picker while it closes. Adding or removing an item changes
  // its indices, but the selection should already be saved on pointer-up.
  const [picker, setPicker] = useState<{ slot: PlayerSlot; buttons: PlayerControlLayout; owner: string }>();
  const open = useRef<() => void>(() => {});
  const edit = (slot: PlayerSlot) => {
    setPicker({ slot, buttons: layout, owner: profileScopeId() });
    open.current();
  };
  const { slot, buttons } = picker ?? { slot: 'header', buttons: layout };
  const selected = actionAt(buttons, slot);
  const adding = slot === buttons.bar.length;
  const selectKind = (next: PlayerLayoutKind) => {
    setPicker(undefined);
    setKind(next);
  };
  const change = (patch: Partial<PlayerLayoutConfig> | null) => {
    const state = useSettings.getState();
    if (state.hydrated && state.playerLayout === layouts) state.setPlayerLayout(withPlayerLayout(layouts, kind, patch));
  };
  const place = (buttons: PlayerControlLayout) => {
    if (independent && !sameButtons(buttons, layout)) change(lyrics ? { lyrics: buttons } : { cover: buttons });
  };
  const choose = (action: PlayerAction | null) => {
    if (picker?.owner === profileScopeId() && buttons === layout) place(assignPlayerAction(buttons, slot, action));
  };
  const confirm = (title: string, body: string, button: string, apply: () => void) => {
    const profile = profileScopeId();
    Alert.alert(title, body, [
      { text: t('Cancel'), style: 'cancel' },
      { text: button, onPress: () => { if (profile === profileScopeId()) apply(); } },
    ]);
  };
  const restore = () => {
    if (kind === 'music') {
      confirm(t('Restore player layout?'), t('This resets the music cover and lyrics layouts. Independent layouts are kept.'),
        t('Restore defaults'), () => change(null));
    } else {
      confirm(t('Use the music layout for {type}?', { type: media[kind] }),
        t('The separate layout for {type} will be removed. Other layouts stay the same.', { type: media[kind] }),
        t('Follow music layout'), () => change(null));
    }
  };
  const separate = (value: boolean) => {
    if (value) change({ lyrics: config.cover });
    else if (!config.lyrics || sameButtons(config.lyrics, config.cover)) change({ lyrics: null });
    else confirm(t('Use the cover buttons on lyrics?'), t('Turn off to use the cover layout and discard the separate buttons.'),
      t('Continue'), () => change({ lyrics: null }));
  };
  const labels = {
    default: t('Default'), primuse: t('Primuse'), minimal: t('Minimal::playerPreset'), extended: t('Extended::playerPreset'),
  };
  // Keep the preview in sight while arranging the buttons, unless it would
  // take too much room from the settings list and the dock below.
  const pin = height >= 740 && width >= 328 && fontScale <= 1.35;
  const preview = <View style={styles.stage}>
    <View accessibilityRole="tablist" style={styles.tabs}>
      {(['player', 'lyrics'] as const).map(key => <Pressable key={key} accessibilityRole="tab"
        accessibilityState={{ selected: page === key }} onPress={() => setPage(key)}
        style={[styles.tab, page === key && styles.activeTab]}>
        <Text style={[styles.label, page === key && { color: colors.accent }]}>
          {key === 'player' ? t('Cover art') : t('Lyrics')}
        </Text>
      </Pressable>)}
      <ExpandPlayerPreview page={page} kind={kind} />
    </View>
    <Preview config={config} lyrics={lyrics} layout={layout} edit={edit} volume={volume} />
    {independent && <Text style={styles.hint}>{t('Tap a dashed circle to change its button.')}</Text>}
  </View>;

  return <>
    {pin && <View style={styles.pinned}>{preview}</View>}
    <DockScrollView key={page} style={styles.flex} contentContainerStyle={settingsStyles.content}>
      <SelectList<PlayerLayoutKind> label={t('Media type')} value={kind}
        description={kind === 'music' ? undefined : follows ? t('Follows music until edited.') : t('Uses a separate layout.')}
        options={([
          'music', 'podcast', 'audiobook', 'radio',
        ] as const).map(value => ({ value, label: media[value] }))}
        onChange={selectKind} />
      {!pin && preview}
      {lyrics && <SwitchList options={[
        { label: t('Show playback controls on lyrics'), value: config.showLyricBar, onChange: showLyricBar => change({ showLyricBar }) },
        { label: t('Use separate lyrics buttons'), value: !!config.lyrics, onChange: separate },
      ]} />}
      {independent && controls && <View accessibilityRole="radiogroup" accessibilityLabel={t('Button presets')} style={styles.presets}>
        {PRESETS.map(key => {
          const preset = PLAYER_LAYOUT_PRESETS[key];
          const checked = sameButtons(layout, preset);
          return <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked }} accessibilityLabel={labels[key]}
            onPress={() => place(preset)} style={({ pressed }) => [
              styles.preset, checked && { borderColor: colors.accent }, pressed && styles.pressed,
            ]}>
            <Text style={[styles.label, checked && { color: colors.accent }]}>{labels[key]}</Text>
          </Pressable>;
        })}
      </View>}
      {independent && <SettingsGroup title={t('Button positions')}>
        {SINGLE.filter(key => key === 'header' || controls).map(key => {
          const button = layout[key];
          return <SettingRow key={key} label={position(t, key)}
            right={button ? t(PLAYER_ACTION_LABELS[button]) : t('Leave empty')}
            icon={button ? PLAYER_ACTION_ICONS[button] : 'add-circle-outline'} onPress={() => edit(key)} />;
        })}
      </SettingsGroup>}
      {independent && controls && <SettingsGroup title={t('Bottom row')}
        description={t('Up to {n} buttons. Choosing an existing button swaps its position or moves it to the empty spot.', { n: MAX_BAR_ACTIONS })}>
        {layout.bar.map((action, index) => {
          const button = t(PLAYER_ACTION_LABELS[action]);
          return <View key={action} style={styles.barRow}>
            <Pressable accessibilityRole="button" accessibilityLabel={position(t, index)} accessibilityValue={{ text: button }}
              style={({ pressed }) => [styles.barMain, pressed && styles.pressed]} onPress={() => edit(index)}>
              <Icon name={PLAYER_ACTION_ICONS[action]} size={21} color={colors.textSecondary} />
              <Text style={[settingsStyles.rowLabel, styles.flex]}>{button}</Text>
            </Pressable>
            {([-1, 1] as const).map(delta => {
              const dest = index + delta;
              const disabled = dest < 0 || dest >= layout.bar.length;
              return <Pressable key={delta} disabled={disabled} accessibilityState={{ disabled }} accessibilityRole="button"
                accessibilityLabel={delta < 0 ? t('Move {button} left', { button }) : t('Move {button} right', { button })}
                style={({ pressed }) => [styles.target, disabled && styles.dim, pressed && styles.pressed]}
                onPress={() => place(moveBarAction(layout, index, dest))}>
                <Icon name={delta < 0 ? 'arrow-back' : 'arrow-forward'} size={20}
                  color={disabled ? colors.textSecondary : colors.accent} />
              </Pressable>;
            })}
          </View>;
        })}
        {layout.bar.length < MAX_BAR_ACTIONS && <SettingRow label={t('Add button')} icon="add-circle-outline"
          iconColor={colors.accent} onPress={() => edit(layout.bar.length)} />}
      </SettingsGroup>}
      {!lyrics && <SettingsGroup>
        <SwitchList options={[
          { label: t('Show album next to artist'), value: config.showAlbum, onChange: showAlbum => change({ showAlbum }) },
          { label: t('Volume below playback controls'), disabled: !volume,
            value: config.volumeBelow, onChange: volumeBelow => change({ volumeBelow }) },
        ]} />
      </SettingsGroup>}
      {!follows && <SettingRow icon="refresh-outline"
        label={kind === 'music' ? t('Restore player layout') : t('Follow music layout')} onPress={restore} />}
    </DockScrollView>

    <SheetModal key={kind} openRef={open} presentation="card">
      {close => <>
        <MenuGlassCardHeader title={adding ? t('Add button') : position(t, slot)} onClose={() => close()} />
        <ScrollView key={slot} style={styles.menu}>
          {!adding && <MenuMorphItem accessibilityRole="button" style={styles.option}
            onPress={() => close.select(() => choose(null))}>
            <Icon name="remove-circle-outline" size={21} color={colors.textSecondary} />
            <Text style={[styles.flex, settingsStyles.rowLabel]}>{typeof slot === 'number' ? t('Remove button') : t('Leave empty')}</Text>
            {!selected && <Icon name="checkmark" size={20} color={colors.accent} />}
          </MenuMorphItem>}
          {PLAYER_ACTIONS.map(action => {
            const barIndex = buttons.bar.indexOf(action);
            if (adding && barIndex !== -1) return null;
            const existing = barIndex !== -1 ? barIndex : SINGLE.find(key => buttons[key] === action);
            const checked = action === selected;
            return <MenuMorphItem key={action} menuItemId={action} accessibilityRole="radio" accessibilityState={{ checked }}
              style={({ pressed }) => [styles.option, pressed && styles.pressed]}
              onPress={() => close.select(() => choose(action))}>
              <Icon name={PLAYER_ACTION_ICONS[action]} size={21} color={checked ? colors.accent : colors.textSecondary} />
              <View style={styles.flex}>
                <Text style={settingsStyles.rowLabel}>{t(PLAYER_ACTION_LABELS[action])}</Text>
                {!checked && existing !== undefined && <Text style={settingsStyles.rowDescription}>{position(t, existing)}</Text>}
              </View>
              {checked && <Icon name="checkmark" size={20} color={colors.accent} />}
            </MenuMorphItem>;
          })}
        </ScrollView>
      </>}
    </SheetModal>
  </>;
}

const styles = themed(colors => ({
  flex: { flex: 1, minWidth: 0 },
  pinned: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  stage: { gap: spacing.sm },
  tabs: { flexDirection: 'row', borderRadius: radius.lg, backgroundColor: colors.surface, padding: 3 },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.lg - 3 },
  activeTab: { backgroundColor: colors.background },
  label: { color: colors.text, fontSize: fontSize.sm, fontWeight: '600', textAlign: 'center' },
  hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  presets: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' },
  preset: { flexGrow: 1, flexBasis: 68, borderRadius: radius.pill, minHeight: 44, paddingHorizontal: spacing.xs,
    justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: 'transparent' },
  preview: { padding: spacing.md, borderRadius: radius.lg, gap: spacing.xs },
  title: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  song: { color: 'white', fontWeight: '700', fontSize: fontSize.md },
  artist: { color: '#FFFFFFCA', fontSize: 13, marginTop: 2 },
  words: { paddingBottom: spacing.sm, gap: 2 },
  dim: { opacity: .38 },
  track: { height: 3, borderRadius: radius.pill, backgroundColor: '#FFFFFF42', overflow: 'hidden' },
  progress: { width: '38%', height: '100%', backgroundColor: 'white' },
  volume: { width: '68%', height: '100%', backgroundColor: '#FFFFFFB8' },
  level: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: spacing.xs },
  buttons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bottom: { flexWrap: 'wrap', justifyContent: 'space-evenly' },
  placeholder: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderStyle: 'dashed',
    borderColor: '#FFFFFFAD', backgroundColor: '#FFFFFF14', alignItems: 'center', justifyContent: 'center' },
  target: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  pressed: { opacity: .55 },
  barRow: { flexDirection: 'row', alignItems: 'center', paddingRight: spacing.sm, minHeight: 52 },
  barMain: { flex: 1, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingLeft: spacing.lg, minHeight: 52 },
  menu: { minHeight: 0, flexShrink: 1 },
  option: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', minHeight: 48, paddingVertical: spacing.xs },
}));
