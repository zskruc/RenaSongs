/**
 * Settings › Home sections: draggable list (same engine as the queue and
 * playlists) to show/hide and reorder the album rows on Home. Changes are
 * applied and saved immediately.
 */
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { GlassSwitch, GlassPressable } from '@/components/glass';
import { DEFAULT_HOME_LAYOUT_ID, HOME_LAYOUT_LIMIT, createHomeLayout, homeLayoutSections, homeLayoutShelfPreset, selectHomeLayout, updateHomeLayout,
  type HomeLayoutSection, type HomeLayoutSectionKey, type ShelfPreference } from '@/lib/discoveryPreferences';
import { useHomeLayouts } from '@/hooks/useHomeLayouts';
import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { homeShelfItemLimit, maximumHomeShelfItems } from '@/lib/homeShelfLimits';
import { Dialog } from '@/components/Dialog';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import ReorderableList, { type ReorderableListReorderEvent } from 'react-native-reorderable-list';

import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';

import { ScreenHeader, SelectList, SettingRow, SettingsGroup, SettingsSafeArea, SliderRow } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import {
  colors,
  fontSize,
  spacing,
  SCREEN_BOTTOM_PADDING,
  themed,
  useTheme,
} from '@/theme';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';

import { defaultPreference, editShelf, HOME_SECTION_LABEL as LABEL } from '@/lib/homeEditor';

function SectionRow({ section, preference: saved, disabled, update, toggle }: {
  section: HomeLayoutSection; preference?: ShelfPreference; disabled: boolean;
  update: (patch: Partial<ShelfPreference>) => void; toggle: (enabled: boolean) => void;
}) {
  const t = useT();
  const preference = saved ?? defaultPreference(section.key);
  // From the store, not `colors.accent`: without subscription the switch would
  // keep the previous accent while the screen stays mounted.
  const { accent } = useTheme();
  return (
    <SettingsGroup embedded>
      <SettingsReorderRow label={t(LABEL[section.key])}>
        <GlassSwitch
          accessibilityLabel={t(LABEL[section.key])}
          value={section.enabled}
          onValueChange={toggle}
          disabled={disabled}
          trackColor={{ false: colors.control, true: accent }}
          thumbColor={colors.knob}
        />
      </SettingsReorderRow>
      {!['dailyRecommendations', 'listeningStats', 'listeningNow'].includes(section.key) ? <>
        {!['mostPlayedSongs', 'randomSongs', 'recentSongs'].includes(section.key) ? <SelectList
          label={t('Layout')}
          value={preference.layout}
          disabled={disabled}
          options={(['default', 'cards', 'rows', 'grid'] as const).map((layout) => ({ value: layout, label: t(layout === 'default' ? 'Default layout' : layout === 'cards' ? 'Cards' : layout === 'grid' ? 'Grid' : 'Rows') }))}
          onChange={(layout) => update({ layout })}
        /> : null}
        {!['mostPlayedSongs', 'randomSongs', 'recentSongs'].includes(section.key) && !['rows', 'compact'].includes(preference.layout) ? <SelectList
          label={t('Cover size')}
          value={preference.size}
          disabled={disabled}
          options={(['small', 'default', 'large'] as const).map((size) => ({ value: size, label: t(size === 'small' ? 'Small covers' : size === 'large' ? 'Large covers' : 'Default size') }))}
          onChange={(size) => update({ size })}
        /> : null}
        {preference.layout === 'grid' || ['mostPlayedSongs', 'randomSongs', 'recentSongs'].includes(section.key) ? <SelectList
          label={t('Rows per column')}
          disabled={disabled}
          value={preference.rows ?? (['mostPlayedSongs', 'randomSongs', 'recentSongs'].includes(section.key) ? 3 : 2)}
          options={([1, 2, 3] as const).map((rows) => ({ value: rows, label: t('{n} rows', { n: rows }) }))}
          onChange={(rows) => update({ rows })}
        /> : null}
        {section.key === 'playlists' ? <SettingsReorderRow label={t('Show every playlist')}>
          <GlassSwitch value={!!preference.allItems} accessibilityLabel={t('Show every playlist')} disabled={disabled}
            onValueChange={allItems => update({ allItems })} />
        </SettingsReorderRow> : null}
        {!preference.allItems ? <SliderRow label={t('Items per section')} value={homeShelfItemLimit(section.key, preference.limit)} min={3} max={maximumHomeShelfItems(section.key)}
          formatValue={String} onChange={(limit) => { if (!disabled) update({ limit }); }} /> : null}
      </> : null}
    </SettingsGroup>
  );
}

/** Sections that don't exist locally: their row here would promise something
 *  Home never renders (same criteria as folder browsing in Appearance). */
const SERVER_ONLY: HomeLayoutSectionKey[] = ['discover', 'listeningNow'];
export default function HomeSectionsSettings() {
  const dockScroll = useLiquidDockScrollHandler();
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const bottomPad = useScreenBottomPadding();
  const { width } = useScreenSize();
  const t = useT();
  const router = useRouter();
  const toast = useToast((state) => state.show);
  const [dialog, setDialog] = useState<{ action: 'create' | 'rename' | 'delete'; profile: string; id: string }>();
  const offline = useAuthStore((s) => s.offline);
  const { profile, loaded, error, layouts, layout, sections: homeSections, change } = useHomeLayouts();
  const save = async (update: Parameters<typeof change>[0]) => {
    if (loaded && !await change(update)) toast(t("Couldn't save changes"));
  };
  const edit = (update: Parameters<typeof updateHomeLayout>[1]) => void save((current) =>
    current.activeId === layout.id ? updateHomeLayout(current, update) : current);
  const showDialog = (action: NonNullable<typeof dialog>['action']) => setDialog({ action, profile, id: layout.id });
  const layoutName = (name: string) => name || t('Original layout');
  const switchLayout = (id: string) => void save((current) => selectHomeLayout(current, id));
  const visible = offline
    ? homeSections.filter((s) => !SERVER_ONLY.includes(s.key))
    : homeSections;

  return (
    <SettingsSafeArea>
      <ScreenHeader title={t('Home sections')} />
      <ReorderableList
        onScroll={dockScroll}
        data={visible}
        ListHeaderComponent={<>
          <SettingsGroup title={t('Saved home layouts')} description={t('Each layout saves its own sections, cards and playlist groups.')}>
            <SelectList label={t('Home layout')} value={layout.id} disabled={!loaded || layouts.items.length < 2} applyAfterClose
              options={layouts.items.map((row) => ({ value: row.id, label: layoutName(row.name) }))} onChange={switchLayout} />
            <SettingRow label={t('Save as new layout')} disabled={!loaded || layouts.items.length >= HOME_LAYOUT_LIMIT} onPress={() => showDialog('create')} />
            <SettingRow label={t('Rename layout')} disabled={!loaded} onPress={() => showDialog('rename')} />
            {layout.id !== DEFAULT_HOME_LAYOUT_ID && layouts.items.length > 1 ?
              <SettingRow label={t('Delete layout')} destructive onPress={() => showDialog('delete')} /> : null}
          </SettingsGroup>
          <SettingsGroup title={t('Home appearance')}>
            <SettingRow label={t('Home playlist groups')} right={String(layout.playlistGroups.length)} disabled={!loaded} chevron
              onPress={() => router.push('/settings/home-playlist-groups')} />
            <SelectList label={t('Artist cards')} value={layout.artistCards} disabled={!loaded}
              options={[{ value: 'circles', label: t('Circular artwork') }, { value: 'portraits', label: t('Portrait and album covers') }]}
              onChange={(artistCards) => edit((row) => ({ ...row, artistCards }))} />
          </SettingsGroup>
          <Text style={styles.hint}>{error ? t("Couldn't load home layouts") : t('Drag to reorder, toggle to show or hide.')}</Text>
          <View style={styles.presets}>{(['default', 'compact', 'covers'] as const).map((preset) => (
            <GlassPressable key={preset} disabled={!loaded} onPress={() => edit((row) => ({
              ...row, shelves: homeLayoutShelfPreset(row.shelves, homeSections.map((section) => section.key), preset),
            }))} style={styles.presetButton}>
              <Text style={styles.presetLabel}>{t(preset === 'default' ? 'Default layout' : preset === 'compact' ? 'Compact shelves' : 'Cover focus')}</Text>
            </GlassPressable>
          ))}</View>
        </>}
        shouldUpdateActiveItem
        keyExtractor={(item) => item.key}
        renderItem={({ item, index }) => (
          <SettingsReorderItem index={index} count={visible.length}>
            <SectionRow section={item} preference={layout.shelves[item.key]} disabled={!loaded}
              toggle={(enabled) => edit((row) => ({ ...row, sections: homeLayoutSections(row, homeSections)
                .map((section) => section.key === item.key ? { ...section, enabled } : section) }))}
              update={(patch) => edit((row) => editShelf(row, item.key, patch))} />
          </SettingsReorderItem>
        )}
        onReorder={({ from, to }: ReorderableListReorderEvent) => {
          const nextVisible = visible.slice();
          const [moved] = nextVisible.splice(from, 1);
          if (!moved) return;
          nextVisible.splice(to, 0, moved);
          // Hidden ones go back to their absolute position: reordering locally
          // must not lose or reposition the config of server-only rows.
          let vi = 0;
          const next = homeSections.map((s) =>
            offline && SERVER_ONLY.includes(s.key) ? s : nextVisible[vi++],
          );
          edit((row) => {
            const current = new Map(homeLayoutSections(row, homeSections).map((section) => [section.key, section]));
            return { ...row, sections: next.map((section) => current.get(section.key) ?? section) };
          });
        }}
        contentContainerStyle={[
          styles.list,
          // Centred once the screen is wider than a list wants to be, like
          // every other settings screen (#131).
          { paddingBottom: bottomPad, paddingHorizontal: centredPadding(width, spacing.lg) },
        ]}
      />
      <Dialog visible={!!dialog && dialog.profile === profile && dialog.id === layout.id}
        title={t(dialog?.action === 'delete' ? 'Delete layout' : dialog?.action === 'rename' ? 'Rename layout' : 'Save as new layout')}
        message={dialog?.action === 'delete' ? t('Delete this saved home layout?') : undefined}
        input={dialog?.action === 'delete' ? undefined : { placeholder: t('Layout name'), initialValue: dialog?.action === 'rename' ? layoutName(layout.name) : '' }}
        confirmLabel={t(dialog?.action === 'delete' ? 'Delete' : 'Save')} destructive={dialog?.action === 'delete'}
        onCancel={() => setDialog(undefined)} onConfirm={(name) => {
          setDialog(undefined);
          if (!dialog || dialog.profile !== profile) return;
          void save((current) => {
            if (current.activeId !== dialog.id) return current;
            if (dialog.action === 'create') return createHomeLayout(current, `layout-${Date.now()}`, name);
            if (dialog.action === 'rename') return updateHomeLayout(current, (row) => ({ ...row, name: name.trim().slice(0, 64) }));
            const items = current.items.filter((row) => row.id !== dialog.id);
            return items.length ? { items, activeId: items[0]!.id } : current;
          });
        }} />
    </SettingsSafeArea>
  );
}

const styles = themed((colors) => ({
  hint: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    lineHeight: 20,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  list: { paddingHorizontal: spacing.lg, paddingBottom: SCREEN_BOTTOM_PADDING },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  presetButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center', borderRadius: 14, backgroundColor: colors.surfaceHighlight },
  presetLabel: { color: colors.text, fontSize: fontSize.sm, lineHeight: 20, fontWeight: '500' },
}));
