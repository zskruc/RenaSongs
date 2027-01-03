import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, FlatList } from 'react-native';
import Animated from 'react-native-reanimated';
import { getPlaylists, type Playlist } from '@/api/data';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { Message } from '@/components/Message';
import { SelectList, SettingRow, SettingsGroup, SettingsPage } from '@/components/SettingsUI';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { organizePlaylist, usePlaylistOrganization } from '@/store/playlistOrganization';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import { assignedPlaylistGroup, type PlaylistOrganizationChange } from '@/lib/playlistOrganization';
import { MAX_PINS, usePins } from '@/store/pins';
import { profileScopeId } from '@/store/auth';
import { useToast } from '@/store/toast';
import { colors, spacing, useTheme } from '@/theme';

const Rows = Animated.createAnimatedComponent(FlatList<Playlist>);
const EMPTY_PLAYLISTS: Playlist[] = [];

export default function PlaylistOrganizationScreen() {
  useTheme();
  const t = useT();
  const router = useRouter();
  const params = useLocalSearchParams<{ playlistId?: string; groupId?: string; hidden?: string }>();
  const hiddenPage = params.hidden === '1';
  const organization = usePlaylistOrganization();
  const { profile, data, hidden, loading, error } = organization;
  const { data: playlists = EMPTY_PLAYLISTS, isLoading, isError, refetch } = useQuery({
    queryKey: ['playlists'], queryFn: () => getPlaylists(), enabled: profile !== 'default',
  });
  const [editingName, setEditingName] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast((state) => state.show);
  const dockScroll = useLiquidDockScrollHandler();
  const bottom = useScreenBottomPadding();
  const group = data.groups.find((item) => item.id === params.groupId);
  const groupPinned = usePins((state) => !!group && !!state.pins[`folder:${group.id}`]);
  const playlist = playlists.find((item) => item.id === params.playlistId);
  const groupId = playlist ? assignedPlaylistGroup(data, playlist.id) : undefined;
  const playlistGroup = data.groups.find((item) => item.id === groupId);
  const individuallyHidden = !!playlist && data.hidden.includes(playlist.id);
  const rows = useMemo(() => playlist ? [] : playlists.filter((item) =>
    group ? assignedPlaylistGroup(data, item.id) === group.id : hiddenPage === hidden.has(item.id)),
  [data, group, hidden, hiddenPage, playlist, playlists]);
  const groupRows = data.groups.filter((item) => hiddenPage === !!item.hidden);
  const hasHidden = playlists.some((item) => hidden.has(item.id)) || data.groups.some((item) => item.hidden);
  const title = playlist?.name ?? group?.name ?? t(hiddenPage ? 'Hidden playlists' : 'Organize playlists');

  async function change(value: PlaylistOrganizationChange, finish?: () => void) {
    if (busy || profileScopeId() !== profile) return;
    setBusy(true);
    try {
      await organizePlaylist(profile, value);
      if (profileScopeId() === profile) finish?.();
    } catch (failure) {
      if (profileScopeId() === profile) toast(t(failure instanceof Error && failure.message === 'Playlist group already exists'
        ? 'Playlist group already exists' : "Couldn't complete the action"));
    } finally {
      setBusy(false);
    }
  }

  if (loading || isLoading) return <SettingsPage title={title}><ActivityIndicator color={colors.accent} /></SettingsPage>;
  if (error || isError && playlists === EMPTY_PLAYLISTS) {
    return <SettingsPage title={title}><Message text={t("Couldn't load playlists.")}
      onRetry={() => void (error ? organization.refetch() : refetch())} /></SettingsPage>;
  }
  if (params.playlistId && !playlist || params.groupId && !group) {
    return <SettingsPage title={title}><EmptyState icon="list-outline" title={t('No results')} /></SettingsPage>;
  }

  return (
    <SettingsPage title={title}>
      <Rows
        data={rows}
        keyExtractor={(item) => item.id}
        onScroll={dockScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottom, gap: spacing.md }}
        ListHeaderComponent={playlist ? (
          <SettingsGroup>
            <SelectList label={t('Playlist group')} value={groupId ?? ''} disabled={busy}
              options={[{ value: '', label: t('No group') }, ...data.groups.map((item) => ({
                value: item.id, label: item.hidden ? t('{name} · Hidden', { name: item.name }) : item.name,
              }))]}
              onChange={(value) => void change({ type: 'assign', playlistId: playlist.id, groupId: value || null })} />
            <SettingRow label={t('New playlist group')} icon="folder-open-outline" disabled={busy} onPress={() => setEditingName(true)} />
            <SettingRow label={t(individuallyHidden ? 'Restore playlist' : 'Hide playlist')}
              icon={individuallyHidden ? 'eye-outline' : 'eye-off-outline'} disabled={busy}
              onPress={() => void change({ type: 'hidePlaylist', playlistId: playlist.id, hidden: !individuallyHidden })} />
            {playlistGroup?.hidden ? <SettingRow label={t('Restore playlist group')} icon="eye-outline" disabled={busy}
              right={playlistGroup.name} onPress={() => void change({ type: 'hideGroup', id: playlistGroup.id, hidden: false })} /> : null}
          </SettingsGroup>
        ) : group ? (
          <SettingsGroup>
            <SettingRow label={t(groupPinned ? 'Unpin' : 'Pin to top')} icon={groupPinned ? 'pin' : 'pin-outline'} disabled={busy}
              onPress={() => {
                if (profileScopeId() === profile && !usePins.getState().toggle(`folder:${group.id}`))
                  toast(t('You can pin up to {n} items.', { n: MAX_PINS }));
              }} />
            <SettingRow label={t('Rename playlist group')} icon="create-outline" onPress={() => setEditingName(true)} disabled={busy} />
            <SettingRow label={t(group.hidden ? 'Restore playlist group' : 'Hide playlist group')}
              icon={group.hidden ? 'eye-outline' : 'eye-off-outline'} disabled={busy}
              onPress={() => void change({ type: 'hideGroup', id: group.id, hidden: !group.hidden })} />
            <SettingRow label={t('Remove playlist group')} icon="trash-outline" destructive onPress={() => setRemoving(true)} disabled={busy} />
          </SettingsGroup>
        ) : (!hiddenPage || groupRows.length > 0) ? (
          <SettingsGroup title={t('Playlist groups')}>
            {!hiddenPage ? <SettingRow label={t('New playlist group')} icon="add-outline" disabled={busy} onPress={() => setEditingName(true)} /> : null}
            {groupRows.map((item) => <SettingRow key={item.id} label={item.name}
              icon={item.hidden ? 'eye-off-outline' : 'folder-outline'} chevron
              onPress={() => router.push({ pathname: '/playlist-organization', params: { groupId: item.id } })} />)}
            {!hiddenPage && hasHidden ? <SettingRow label={t('Hidden playlists')} icon="eye-off-outline" chevron
              onPress={() => router.push({ pathname: '/playlist-organization', params: { hidden: '1' } })} /> : null}
          </SettingsGroup>
        ) : null}
        ListEmptyComponent={!playlist && rows.length === 0 && groupRows.length === 0
          ? <EmptyState icon={hiddenPage ? 'eye-outline' : 'list-outline'} title={t(hiddenPage ? 'No hidden playlists' : 'No playlists yet')} /> : null}
        renderItem={({ item }) => {
          const assigned = data.groups.find((entry) => entry.id === assignedPlaylistGroup(data, item.id));
          return <SettingRow label={item.name} right={assigned?.name} chevron icon={hidden.has(item.id) ? 'eye-off-outline' : 'list-outline'}
            onPress={() => router.push({ pathname: '/playlist-organization', params: { playlistId: item.id } })} />;
        }}
      />
      <Dialog visible={editingName} title={t(group ? 'Rename playlist group' : 'New playlist group')}
        input={{ initialValue: group?.name, placeholder: t('Group name') }} confirmLabel={t('Save')}
        onCancel={() => setEditingName(false)} onConfirm={(name) => {
          setEditingName(false);
          const id = group?.id ?? `playlist-group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
          void change({ type: 'saveGroup', id, name, playlistId: playlist?.id });
        }} />
      <Dialog visible={removing && !!group} title={t('Remove playlist group')} confirmLabel={t('Remove')}
        message={t('Playlists in this group will be kept.')} destructive onCancel={() => setRemoving(false)} onConfirm={() => {
          setRemoving(false);
          if (group) void change({ type: 'removeGroup', id: group.id }, () => router.back());
        }} />
    </SettingsPage>
  );
}
