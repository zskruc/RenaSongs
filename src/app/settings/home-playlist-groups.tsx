import { useMemo, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useQuery } from '@tanstack/react-query';
import { getPlaylists } from '@/api/data';
import { Dialog } from '@/components/Dialog';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { SettingsGroup, SettingsListItem, SettingsPage, SettingRow, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { useHomeLayouts } from '@/hooks/useHomeLayouts';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { HOME_PLAYLIST_GROUP_LIMIT, HOME_PLAYLIST_SELECTION_LIMIT, homeLayoutSections, updateHomeLayout, type HomePlaylistGroup } from '@/lib/discoveryPreferences';
import { listPerf } from '@/lib/listPerf';
import { useAuthStore } from '@/store/auth';
import { usePlaylistOrganization } from '@/store/playlistOrganization';
import { useToast } from '@/store/toast';
import { spacing, themed, useTheme } from '@/theme';

type Props = ReturnType<typeof useHomeLayouts>;
type EditorRow = { key: string; kind: 'heading'; label: string }
  | { key: string; kind: 'playlist'; id: string; label: string; selected: boolean; loaded: boolean; index: number };

function move<T>(items: readonly T[], index: number, delta: number): T[] {
  const next = [...items], to = index + delta;
  if (index >= 0 && to >= 0 && to < items.length) [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

function StepButtons({ label, index, length, step }: { label: string; index: number; length: number; step: (delta: number) => void }) {
  const t = useT(), theme = useTheme();
  return <>{([-1, 1] as const).map((delta) => {
    const disabled = index + delta < 0 || index + delta >= length;
    return <GlassPressable key={delta} variant="subtle" disabled={disabled} accessibilityRole="button"
      accessibilityLabel={`${t(delta < 0 ? 'Move up' : 'Move down')} · ${label}`} style={styles.button} onPress={() => step(delta)}>
      <Icon name={delta < 0 ? 'chevron-up' : 'chevron-down'} size={19} color={disabled ? theme.textMuted : theme.accent} />
    </GlassPressable>;
  })}</>;
}

export default function HomePlaylistGroupsScreen() {
  const home = useHomeLayouts();
  return <HomePlaylistGroups key={`${home.profile}:${home.layout.id}`} {...home} />;
}

function HomePlaylistGroups({ layout, loaded, error, sections, change }: Props) {
  const t = useT(), theme = useTheme(), toast = useToast((state) => state.show);
  const [editing, setEditing] = useState<string>();
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<{ action: 'create' | 'rename' | 'remove'; id?: string }>();
  const { playlistGroups: groups } = layout;
  const group = groups.find((row) => row.id === editing);
  const canFetch = useAuthStore((state) => !!state.auth || state.offline);
  const catalogue = useQuery({ queryKey: ['playlists'], queryFn: getPlaylists, enabled: !!group && canFetch });
  const { hidden, loading: organizationLoading } = usePlaylistOrganization();
  const dockScroll = useLiquidDockScrollHandler();
  const sidePadding = useListPadding(spacing.lg);
  const bottomPadding = useScreenBottomPadding();

  const rows = useMemo<EditorRow[]>(() => {
    if (!group || organizationLoading) return [];
    const known = new Map((catalogue.data ?? []).filter((item) => !hidden.has(item.id)).map((item) => [item.id, item]));
    const selected = new Set(group.playlistIds);
    const filter = query.trim().toLocaleLowerCase();
    return [
      { key: 'selected', kind: 'heading', label: t('Selected playlists') },
      ...group.playlistIds.map((id, index): EditorRow => ({
        key: `selection:${id}`, kind: 'playlist', id, selected: true, index, loaded: known.has(id),
        label: known.get(id)?.name ?? t('This playlist is currently unavailable'),
      })),
      { key: 'available', kind: 'heading', label: t('Available playlists') },
      ...[...known.values()].filter((item) => !selected.has(item.id) && item.name.toLocaleLowerCase().includes(filter))
        .map((item): EditorRow => ({ key: `available:${item.id}`, kind: 'playlist', id: item.id, index: -1,
          label: item.name, selected: false, loaded: true })),
    ];
  }, [catalogue.data, group, hidden, organizationLoading, query, t]);

  const edit = async (update: (row: typeof layout) => typeof layout) => {
    if (loaded && !await change((current) => current.activeId === layout.id ? updateHomeLayout(current, update) : current)) {
      toast(t("Couldn't save changes"));
    }
  };
  const editGroup = (id: string, update: (value: HomePlaylistGroup) => HomePlaylistGroup) => void edit((row) => ({
    ...row, playlistGroups: row.playlistGroups.map((value) => value.id === id ? update(value) : value),
  }));
  const renameTarget = groups.find((value) => value.id === dialog?.id);

  return <SettingsPage title={t('Home playlist groups')}>
    <Animated.FlatList {...listPerf} data={rows} keyExtractor={(row) => row.key}
      onScroll={dockScroll} scrollEventThrottle={16}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: sidePadding, paddingTop: spacing.sm, paddingBottom: bottomPadding }}
      ListHeaderComponent={<View style={styles.header}>
        <SettingsGroup description={t('Playlist groups are saved separately in each home layout.')}>
          <SwitchList options={[
            { label: t('Playlists'), value: !!sections.find((section) => section.key === 'playlists')?.enabled, disabled: !loaded,
              onChange: (enabled) => void edit((row) => ({ ...row, sections: homeLayoutSections(row, sections)
                .map((section) => section.key === 'playlists' ? { ...section, enabled } : section) })) },
            { label: t('Show all playlists on Home'), value: layout.showAllPlaylists, disabled: !loaded,
              onChange: (showAllPlaylists) => void edit((row) => ({ ...row, showAllPlaylists })) },
          ]} />
          <SettingRow label={t('New playlist group')} icon="add-outline" disabled={!loaded || groups.length >= HOME_PLAYLIST_GROUP_LIMIT}
            onPress={() => setDialog({ action: 'create' })} />
        </SettingsGroup>
        {groups.map((item, index) => <SettingsGroup key={item.id}>
          <SettingRow label={item.name} icon="folder-outline" right={String(item.playlistIds.length)} expanded={editing === item.id}
            onPress={() => { setEditing(group?.id === item.id ? undefined : item.id); setQuery(''); }} />
          {editing === item.id ? <View style={styles.groupActions}>
            <GlassPressable variant="subtle" accessibilityLabel={t('Rename playlist group')} style={styles.button}
              onPress={() => setDialog({ action: 'rename', id: item.id })}><Icon name="create-outline" size={20} color={theme.accent} /></GlassPressable>
            <GlassPressable variant="subtle" accessibilityLabel={t('Remove group')} style={styles.button}
              onPress={() => setDialog({ action: 'remove', id: item.id })}><Icon name="trash-outline" size={20} color={theme.danger} /></GlassPressable>
            <StepButtons label={item.name} index={index} length={groups.length}
              step={(delta) => void edit((row) => ({ ...row, playlistGroups: move(row.playlistGroups, row.playlistGroups.findIndex((value) => value.id === item.id), delta) }))} />
          </View> : null}
        </SettingsGroup>)}
        {error ? <Text accessibilityRole="alert" style={[settingsStyles.groupSectionDescription, styles.error]}>{t("Couldn't load home layouts")}</Text> : null}
        {group ? <View style={[settingsStyles.groupedPanel, styles.search]}>
          <Icon name="search-outline" size={19} color={theme.textSecondary} />
          <TextInput value={query} onChangeText={setQuery} accessibilityLabel={t('Search playlists')}
            placeholder={t('Search playlists')} placeholderTextColor={theme.textMuted} style={[settingsStyles.groupedTextInput, styles.input]} />
        </View> : null}
        {group && (catalogue.isFetching && !catalogue.data || organizationLoading) ? <ActivityIndicator style={styles.heading} color={theme.accent} /> : null}
        {group && catalogue.isError ? <GlassPressable variant="subtle" style={styles.retry}
          onPress={() => { void catalogue.refetch(); }}>
          <Text style={{ color: theme.accent }}>{t('Try again')}</Text>
        </GlassPressable> : null}
      </View>}
      renderItem={({ item, index }) => {
        if (item.kind === 'heading') {
          if (rows[index + 1]?.kind === 'playlist') return <Text accessibilityRole="header"
            style={[settingsStyles.groupSectionTitle, settingsStyles.groupedSectionTitle, styles.heading]}>{item.label}</Text>;
          return item.key === 'available' && query.trim() && !catalogue.isFetching && !catalogue.isError
            ? <Text style={[settingsStyles.groupSectionDescription, styles.heading]}>{t('No results')}</Text> : null;
        }
        if (!group) return null;
        const full = group.playlistIds.length >= HOME_PLAYLIST_SELECTION_LIMIT;
        return <SettingsListItem iconInset first={rows[index - 1]?.kind !== 'playlist'} last={rows[index + 1]?.kind !== 'playlist'}>
          <View style={[settingsStyles.row, settingsStyles.groupedRow, styles.playlistRow]}>
            <GlassPressable variant="subtle" accessibilityRole="checkbox" accessibilityLabel={item.label}
              accessibilityState={{ checked: item.selected }} disabled={!item.selected && full} style={styles.playlistButton}
              onPress={() => editGroup(group.id, (value) => ({
                ...value, playlistIds: item.selected ? value.playlistIds.filter((id) => id !== item.id)
                  : value.playlistIds.length >= HOME_PLAYLIST_SELECTION_LIMIT || value.playlistIds.includes(item.id)
                    ? value.playlistIds : [...value.playlistIds, item.id],
              }))}>
              <View style={settingsStyles.iconSlot}>
                <Icon name={item.selected ? 'checkmark-circle-outline' : 'add-circle-outline'} size={23}
                  color={!item.selected && full ? theme.textMuted : theme.accent} />
              </View>
              <Text style={[settingsStyles.rowLabel, styles.label, !item.loaded && { color: theme.textSecondary }]} numberOfLines={2}>{item.label}</Text>
            </GlassPressable>
            {item.selected ? <StepButtons label={item.label} index={item.index} length={group.playlistIds.length}
              step={(delta) => editGroup(group.id, (value) => ({ ...value, playlistIds: move(value.playlistIds, value.playlistIds.indexOf(item.id), delta) }))} /> : null}
          </View>
        </SettingsListItem>;
      }}
    />
    <Dialog visible={!!dialog} title={t(dialog?.action === 'remove' ? 'Remove group' : dialog?.action === 'rename' ? 'Rename playlist group' : 'New playlist group')}
      message={dialog?.action === 'remove' ? t('Delete this playlist group?') : undefined}
      input={dialog?.action === 'remove' ? undefined : { placeholder: t('Group name'), initialValue: renameTarget?.name }}
      confirmLabel={t(dialog?.action === 'remove' ? 'Delete' : 'Save')} destructive={dialog?.action === 'remove'}
      onCancel={() => setDialog(undefined)} onConfirm={(value) => {
        const name = value.trim().slice(0, 64);
        setDialog(undefined);
        if (dialog?.action === 'create' && name) {
          const id = `group-${Date.now()}`;
          void edit((row) => row.playlistGroups.length >= HOME_PLAYLIST_GROUP_LIMIT ? row
            : { ...row, playlistGroups: [...row.playlistGroups, { id, name, playlistIds: [] }] });
          setEditing(id);
          setQuery('');
        } else if (dialog?.action === 'rename' && dialog.id && name) {
          editGroup(dialog.id, (row) => ({ ...row, name }));
        } else if (dialog?.action === 'remove') {
          void edit((row) => ({ ...row, playlistGroups: row.playlistGroups.filter((item) => item.id !== dialog.id) }));
        }
      }} />
  </SettingsPage>;
}

const styles = themed((colors) => ({
  header: { gap: spacing.md },
  heading: { marginTop: spacing.lg, marginBottom: spacing.sm },
  error: { color: colors.danger },
  groupActions: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  search: { flexDirection: 'row', alignItems: 'center', paddingStart: spacing.lg },
  input: { flex: 1, minWidth: 0 },
  retry: { alignSelf: 'center', padding: spacing.md },
  button: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  playlistRow: { gap: 0 },
  playlistButton: { flex: 1, flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 44 },
  label: { flex: 1 },
}));
