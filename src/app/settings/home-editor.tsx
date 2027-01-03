import { updateHeroCards } from '@/lib/homeHero';
/** In-place, read-only Home canvas inspired by Primuse's HomeInterfaceEditor. */
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { BackChevron } from '@/components/BackChevron';
import { Dialog } from '@/components/Dialog';
import { HomeArrangeSheet } from '@/components/HomeArrangeSheet';
import { HomeEditorBlock, HomeEditorFrame } from '@/components/HomeEditorBlock';
import { HomeFeed, type HomeFeedEditor } from '@/components/HomeFeed';
import { HomeHeroOptions } from '@/components/HomeHeroOptions';
import Icon from '@/components/Icon';
import { SettingRow, SettingsSafeArea } from '@/components/SettingsUI';
import { SheetModal } from '@/components/SheetModal';
import { useHomeLayouts } from '@/hooks/useHomeLayouts';
import { useT } from '@/i18n';
import {
  createHomeLayout, HOME_LAYOUT_LIMIT, homeLayoutSections, homeLayoutShelfPreset,
  selectHomeLayout, updateHomeLayout, type HomeLayoutSectionKey,
} from '@/lib/discoveryPreferences';
import { haptic } from '@/lib/haptics';
import { moveHomeSection } from '@/lib/homeArrange';
import { availableOnHome, editShelf, resetHomeAppearance } from '@/lib/homeEditor';
import { useAuthStore } from '@/store/auth';
import { DEFAULT_HOME_SECTIONS, useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { colors, themed, useTheme } from '@/theme';

function Tool({ name, label, onPress }: { name: keyof typeof Icon.glyphMap; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.tool, pressed && styles.pressed]}>
    <Icon name={name} size={21} color={colors.text} />
  </Pressable>;
}

export default function HomeEditorSettings() {
  const home = useHomeLayouts();
  const t = useT();
  useTheme();
  // Bind outstanding sheets and dialogs to the owning profile and scheme.
  return <SettingsSafeArea>
    {home.loaded ? <HomeCanvas key={JSON.stringify([home.profile, home.layout.id])} home={home} /> :
      <View style={styles.toolbar}><BackChevron />
        {home.error ? <Text style={styles.note}>{t("Couldn't load home layouts")}</Text> : <ActivityIndicator color={colors.accent} />}
      </View>}
  </SettingsSafeArea>;
}

function HomeCanvas({ home }: { home: ReturnType<typeof useHomeLayouts> }) {
  const t = useT();
  useTheme();
  const router = useRouter();
  const toast = useToast(s => s.show);
  const { layout, layouts, sections, change } = home;
  const offline = useAuthStore(s => s.offline);
  const supportsSessions = useAuthStore(s => !!s.auth && s.auth.serverType !== 'jellyfin');
  const legacyGrid = useSettings(s => s.showQuickGrid);
  const grid = layout.heroVisible ?? legacyGrid;
  const elsewhere = useSettings(s => s.showPlayingElsewhere);
  const setElsewhere = useSettings(s => s.setShowPlayingElsewhere);
  const layoutMenu = useRef<() => void>(() => {});
  const options = useRef<() => void>(() => {});
  const [arrange, setArrange] = useState<{ key?: HomeLayoutSectionKey }>();
  const [dialog, setDialog] = useState<'duplicate' | 'reset'>();
  const save = async (update: Parameters<typeof change>[0]) => {
    if (!await change(current => current.activeId === layout.id ? update(current) : current)) toast(t("Couldn't save changes"));
  };
  const edit = (update: Parameters<typeof updateHomeLayout>[1]) => void save(current => updateHomeLayout(current, update));
  const toggle = (key: HomeLayoutSectionKey, enabled: boolean) => edit(row => ({
    ...row, sections: homeLayoutSections(row, sections).map(item => item.key === key ? { ...item, enabled } : item),
  }));
  const reorder = (key?: HomeLayoutSectionKey) => {
    haptic('medium');
    setArrange({ key });
  };
  const editor: HomeFeedEditor = {
    onCardChange: (key, patch) => edit(row => ({ ...row, heroCards: updateHeroCards(row.heroCards, key, patch) })),
    fixed: ({ header, chips, hero, elsewhere: playing }) => <>
      <Text style={styles.note}>{t('Changes are saved as you edit. Hold a section to rearrange it.')}</Text>
      <Text style={styles.group}>{t('Shared across layouts')}</Text>
      <HomeEditorFrame title={t('Home title')} visible onEdit={() => router.push('/settings/home-title')}>{header}</HomeEditorFrame>
      {!offline && supportsSessions ? <HomeEditorFrame title={t('Playing on other devices')} visible={elsewhere} onToggle={setElsewhere}>{playing}</HomeEditorFrame> : null}
      <HomeEditorFrame title={t('Home chips')} visible onEdit={() => router.push('/settings/home-chips')}>{chips}</HomeEditorFrame>
      <Text style={styles.group}>{layout.name || t('Original layout')}</Text>
      <HomeEditorFrame title={t('Quick grid')} visible={grid}
        editablePreview={layout.heroStyle === 'medium' || layout.heroStyle === 'large'} onToggle={heroVisible => edit(row => ({ ...row, heroVisible }))} onEdit={() => router.push('/settings/quick-grid')}
        controls={<HomeHeroOptions layout={layout} enabled={grid}
          onStyle={heroStyle => edit(row => ({ ...row, heroStyle, heroVisible: true }))}
          onBackdrop={heroBackdrop => edit(row => ({ ...row, heroBackdrop }))} />}>
        {hero}
      </HomeEditorFrame>
    </>,
    block: (section, content) => <HomeEditorBlock section={section} preference={layout.shelves[section.key]} artistCards={layout.artistCards}
      onToggle={enabled => toggle(section.key, enabled)}
      onArrange={() => reorder(section.key)}
      onPatch={patch => edit(row => editShelf(row, section.key, patch))}
      onArtistCards={artistCards => edit(row => ({ ...row, artistCards }))}
      onPlaylists={() => router.push('/settings/home-playlist-groups')}>
      {content}
    </HomeEditorBlock>,
  };

  return <>
    <View style={styles.toolbar}>
      <BackChevron />
      <View style={styles.heading}>
        <Text numberOfLines={1} style={styles.title}>{t('Home')}</Text>
        <Text numberOfLines={1} style={styles.subtitle}>{layout.name || t('Original layout')}</Text>
      </View>
      <View style={styles.tools}>
        <Tool name="layers-outline" label={t('Saved home layouts')} onPress={() => layoutMenu.current()} />
        <Tool name="swap-vertical-outline" label={t('Arrange sections')} onPress={() => reorder()} />
        <Tool name="options-outline" label={t('Home appearance')} onPress={() => options.current()} />
      </View>
    </View>
    <HomeFeed editor={editor} />
    {arrange ? <HomeArrangeSheet sections={sections.filter(section => availableOnHome(section.key, offline))}
      shelves={layout.shelves} focusedKey={arrange.key} onToggle={toggle}
      onMove={(key, to) => edit(row => ({ ...row, sections: moveHomeSection(homeLayoutSections(row, sections), key, to, offline) }))}
      onClose={() => setArrange(undefined)} /> : null}
    <SheetModal openRef={layoutMenu}>{close => <View style={styles.menu}>
      <Text style={styles.title}>{t('Saved home layouts')}</Text>
      {layouts.items.map(row => <SettingRow key={row.id} label={row.name || t('Original layout')}
        icon={layout.id === row.id ? 'checkmark-circle' : 'ellipse-outline'}
        onPress={() => close(() => void save(current => selectHomeLayout(current, row.id)))} />)}
      <SettingRow label={t('Save as new layout')} icon="copy-outline" disabled={layouts.items.length >= HOME_LAYOUT_LIMIT}
        onPress={() => close(() => setDialog('duplicate'))} />
      <SettingRow label={t('Manage layouts')} icon="create-outline" chevron onPress={() => close(() => router.push('/settings/home-sections'))} />
      <SettingRow label={t('Reset this layout')} icon="refresh-outline" destructive onPress={() => close(() => setDialog('reset'))} />
    </View>}</SheetModal>
    <SheetModal openRef={options}>{close => <View style={styles.menu}>
      <Text style={styles.title}>{t('Home appearance')}</Text>
      {(['default', 'compact', 'covers'] as const).map(preset => <SettingRow key={preset}
        icon={preset === 'default' ? 'grid-outline' : preset === 'compact' ? 'list-outline' : 'albums-outline'}
        label={t(preset === 'default' ? 'Default layout' : preset === 'compact' ? 'Compact shelves' : 'Cover focus')}
        onPress={() => close(() => edit(row => ({ ...row,
          shelves: homeLayoutShelfPreset(row.shelves, homeLayoutSections(row, sections).map(section => section.key), preset),
        })))} />)}
      <SettingRow icon="sunny-outline" label={t('Greeting')} chevron onPress={() => close(() => router.push('/settings/greeting'))} />
      <SettingRow icon="apps-outline" label={t('Home buttons')} chevron onPress={() => close(() => router.push('/settings/home-buttons'))} />
      <SettingRow icon="grid-outline" label={t('Quick grid')} chevron onPress={() => close(() => router.push('/settings/quick-grid'))} />
      <SettingRow icon="musical-notes-outline" label={t('Home playlist groups')} chevron onPress={() => close(() => router.push('/settings/home-playlist-groups'))} />
    </View>}</SheetModal>
    <Dialog visible={!!dialog}
      title={t(dialog === 'reset' ? 'Reset this layout' : 'Save as new layout')}
      message={dialog === 'reset' ? t('Restore section order, visibility and card styles? Playlist groups and other layouts are kept.') : undefined}
      input={dialog === 'duplicate' ? { placeholder: t('Layout name') } : undefined}
      confirmLabel={t(dialog === 'reset' ? 'Reset' : 'Save')} destructive={dialog === 'reset'}
      onCancel={() => setDialog(undefined)} onConfirm={name => {
        if (dialog === 'reset') edit(row => resetHomeAppearance(row, DEFAULT_HOME_SECTIONS));
        if (dialog === 'duplicate') {
          if (!name.trim()) { toast(t('Enter a layout name')); return; }
          void save(current => createHomeLayout(current, 'layout-' + Date.now(), name));
        }
        setDialog(undefined);
      }} />
  </>;
}

const styles = themed(c => ({
  toolbar: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 6 },
  heading: { flex: 1 },
  title: { fontWeight: '700', fontSize: 19, color: c.text },
  subtitle: { fontSize: 12, color: c.textSecondary, marginTop: 1 },
  tools: { flexDirection: 'row', alignItems: 'center', borderRadius: 24, backgroundColor: c.surface },
  tool: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  group: { fontSize: 14, fontWeight: '600', color: c.textSecondary, marginHorizontal: 5, marginBottom: 9 },
  note: { color: c.textSecondary, fontSize: 13, lineHeight: 19, paddingVertical: 10, paddingHorizontal: 5 },
  menu: { paddingHorizontal: 14, paddingVertical: 12 },
}));
