import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, RefreshControl, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { isManualOffline } from '@/api/netGate';
import { episodeToSong, queueEpisode } from '@/api/podcasts';
import { BackChevron } from '@/components/BackChevron';
import { BrowseFrame } from '@/components/BrowseFrame';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { Message } from '@/components/Message';
import { openPodcastEpisodeMenu } from '@/components/PodcastMenuSheet';
import { PodcastEpisodeRow } from '@/components/podcast/PodcastEpisodeRow';
import { PodcastSmartListEditor } from '@/components/podcast/PodcastSmartListEditor';
import { useAppleMusicStyle } from '@/hooks/useAppleMusicStyle';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useListPadding } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { listPerf } from '@/lib/listPerf';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { PODCAST_SMART_LIST_LIMITS, type PodcastSmartList, type PodcastSmartListDraft } from '@/lib/podcastDb';
import { readPodcastSmartListEpisodes, readPodcastSmartLists, removePodcastSmartList, writePodcastSmartList } from '@/lib/podcastLibrary';
import { queryClient } from '@/lib/query';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { usePlayerStore } from '@/store/player';
import { getPodcastEpisodeFiles } from '@/store/podcastDownloads';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { colors, fontSize, radius, spacing, themed, useTheme } from '@/theme';
import { appleMusicStyles } from '@/theme/appleMusic';

export default function PodcastSmartListsScreen() {
  const profile = useAuthStore(profileScopeId);
  const { listId } = useLocalSearchParams<{ listId?: string }>();
  const id = Number(listId);
  const initialId = Number.isSafeInteger(id) && id > 0 ? id : undefined;
  return <SmartLists key={`${profile}|${initialId ?? ''}`} profile={profile} initialId={initialId} />;
}

function SmartLists({ profile, initialId }: { profile: string; initialId?: number }) {
  const t = useT();
  useTheme();
  const appleMusic = useAppleMusicStyle();
  const toast = useToast((s) => s.show);
  const listPad = useListPadding(spacing.lg);
  const bottomPad = useScreenBottomPadding();
  const [selectedId, setSelectedId] = useState(initialId);
  const [editing, setEditing] = useState<PodcastSmartList | 'new' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const key = ['podcastSmartLists', profile] as const;
  const rules = useQuery({ queryKey: key, queryFn: ({ signal }) => readPodcastSmartLists(profile, signal) });
  const selected = rules.data?.find(({ id }) => selectedId === id);
  const editedRule = editing && editing !== 'new' ? editing : undefined;
  const atLimit = (rules.data?.length ?? 0) >= PODCAST_SMART_LIST_LIMITS.lists;

  const goBack = useCallback(() => {
    if (busy.current) return true;
    if (editing) { setEditing(null); return true; }
    if (selectedId !== undefined) { setSelectedId(undefined); return true; }
    return false;
  }, [editing, selectedId]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => subscription.remove();
  }, [goBack]));

  async function save(draft: PodcastSmartListDraft) {
    if (busy.current) return;
    const owns = captureLyricOwner(profile);
    if (!owns()) return;
    busy.current = true;
    setSaving(true);
    try {
      const saved = await writePodcastSmartList(profile, draft, editedRule?.id);
      if (!owns()) return;
      await queryClient.cancelQueries({ queryKey: key });
      if (!owns()) return;
      queryClient.setQueryData<PodcastSmartList[]>(key, (old) => editedRule
        ? (old ?? []).map((item) => item.id === saved.id ? saved : item) : [...(old ?? []), saved]);
      void queryClient.invalidateQueries({ queryKey: key });
      setSelectedId(saved.id);
      setEditing(null);
    } catch {
      if (owns()) toast(t("Couldn't save this smart list."));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  async function remove(id: number) {
    if (busy.current) return;
    const owns = captureLyricOwner(profile);
    if (!owns()) return;
    busy.current = true;
    setSaving(true);
    try {
      await removePodcastSmartList(profile, id);
      if (!owns()) return;
      await queryClient.cancelQueries({ queryKey: key });
      if (!owns()) return;
      queryClient.setQueryData<PodcastSmartList[]>(key, (old) => (old ?? []).filter((item) => item.id !== id));
      void queryClient.invalidateQueries({ queryKey: key });
      setSelectedId(undefined);
      setEditing(null);
    } catch {
      if (owns()) toast(t("Couldn't delete this smart list."));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const title = editing ? t(editedRule ? 'Edit smart list' : 'New smart list') : selected?.name ?? t('Podcast smart lists');
  return <BrowseFrame>
    <View style={[styles.header, appleMusic && appleMusicStyles.settingsHeader]}>
      <BackChevron onPress={editing || selected ? goBack : undefined} />
      <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, appleMusic && appleMusicStyles.settingsTitle]}>{title}</Text>
      {editing ? editedRule ? <GlassPressable variant="subtle" hitSlop={8} disabled={saving} accessibilityRole="button"
        accessibilityLabel={t('Delete smart list')} onPress={() => setConfirming(true)}>
        <Icon name="trash-outline" size={24} color={colors.danger} />
      </GlassPressable> : <View style={styles.headerSpacer} /> : selected
        ? <GlassPressable variant="subtle" hitSlop={8} accessibilityRole="button"
            accessibilityLabel={t('Edit smart list')} onPress={() => setEditing(selected)}>
            <Icon name="create-outline" size={24} color={colors.text} />
          </GlassPressable>
        : <GlassPressable variant="subtle" hitSlop={8} accessibilityRole="button" accessibilityLabel={t('New smart list')}
            disabled={!rules.data || atLimit} onPress={() => setEditing('new')}>
            <Icon name="add" size={26} color={atLimit || !rules.data ? colors.textMuted : colors.text} />
          </GlassPressable>}
    </View>

    {editing ? <PodcastSmartListEditor key={editedRule?.id ?? 'new'} profile={profile} rule={editedRule} saving={saving} onSave={(draft) => { void save(draft); }} />
      : selected ? <SmartListEpisodes key={selected.id} rule={selected} profile={profile} />
        : <FlatList data={rules.data ?? []} keyExtractor={({ id }) => String(id)}
            contentContainerStyle={{ paddingHorizontal: listPad, paddingBottom: bottomPad, gap: spacing.sm }}
            renderItem={({ item }) => <GlassPressable accessibilityRole="button" style={styles.row} onPress={() => setSelectedId(item.id)}>
              <Icon name="list-outline" size={22} color={colors.accent} />
              <Text style={styles.rowTitle} numberOfLines={2}>{item.name}</Text>
              <Icon name="chevron-forward" size={18} color={colors.textMuted} />
            </GlassPressable>}
            ListEmptyComponent={rules.isPending ? <ActivityIndicator color={colors.accent} /> : rules.isError
              ? <Message text={t("Couldn't load your smart lists.")} onRetry={() => { void rules.refetch(); }} />
              : <EmptyState icon="list-outline" title={t('No smart lists yet')}
                  action={{ label: t('New smart list'), onPress: () => setEditing('new') }} />}
            ListFooterComponent={atLimit ? <Text style={styles.note}>{t('You can create up to {n} smart lists.', { n: PODCAST_SMART_LIST_LIMITS.lists })}</Text> : null} />}
    {editedRule ? <Dialog visible={confirming} title={t('Delete “{name}”?', { name: editedRule.name })}
      destructive confirmLabel={t('Delete')} onCancel={() => setConfirming(false)}
      onConfirm={() => { setConfirming(false); void remove(editedRule.id); }} /> : null}
  </BrowseFrame>;
}

function SmartListEpisodes({ rule, profile }: { rule: PodcastSmartList; profile: string }) {
  const router = useRouter();
  const t = useT();
  const dockScroll = useLiquidDockScrollHandler();
  const listPad = useListPadding(spacing.lg);
  const bottomPad = useScreenBottomPadding();
  const language = useSettings((s) => s.language);
  const toast = useToast((s) => s.show);
  const auth = useAuthStore((s) => s.auth);
  const offline = useAuthStore((s) => s.offline && !s.autoOffline);
  const current = () => profile === profileScopeId() && auth === useAuthStore.getState().auth;
  const episodes = useQuery({ queryKey: ['podcastLibrary', profile, 'smart', rule, offline],
    queryFn: ({ signal }) => readPodcastSmartListEpisodes(rule, offline, profile, signal), staleTime: 30_000, gcTime: 60_000 });
  const palette = { backgroundTop: colors.background, background: colors.background, text: colors.text,
    textSecondary: colors.textSecondary, textMuted: colors.textMuted, controlFill: colors.surfaceHighlight,
    accent: colors.accent, onText: colors.onAccent, playLabel: colors.onAccent };

  function playAll() {
    if (!current()) return;
    const files = getPodcastEpisodeFiles(profile);
    const localOnly = isManualOffline();
    const playable = (episodes.data ?? []).filter(({ episode }) => files[episode.id] || !localOnly && episode.url);
    if (!playable.length) { toast(t('Not available offline')); return; }
    void usePlayerStore.getState().playQueue(playable.map(({ episode, channel }) => episodeToSong(episode, channel)),
      0, rule.name, `/podcast-smart-lists?listId=${rule.id}`, { ordered: true });
  }

  return <Animated.FlatList {...listPerf} data={episodes.data ?? []} keyExtractor={(item) => item.episode.id}
    onScroll={dockScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingHorizontal: listPad, paddingBottom: bottomPad, gap: 12 }}
    refreshControl={<RefreshControl refreshing={episodes.isRefetching} onRefresh={() => { void episodes.refetch(); }} tintColor={colors.accent} />}
    ListHeaderComponent={episodes.data?.length ? <GlassPressable variant="prominent" tint={colors.accent} style={styles.play}
      accessibilityRole="button" accessibilityLabel={t('Play all episodes')} onPress={playAll}>
      <Icon name="play" size={17} color={colors.onAccent} /><Text style={styles.playText}>{t('Play')}</Text>
    </GlassPressable> : null}
    renderItem={({ item }) => <View style={styles.episode}>
      <PodcastEpisodeRow episode={item.episode} channel={item.channel} palette={palette}
        saved={{ positionSec: item.positionSec, durationSec: item.durationSec }} first last language={language}
        profile={profile} offline={offline}
        onPlay={() => { if (current() && (!isManualOffline() || getPodcastEpisodeFiles(profile)[item.episode.id])) queueEpisode(item.episode, item.channel); }}
        onMenu={() => { if (current()) openPodcastEpisodeMenu(item.channel, item.episode); }}
        onDetails={() => { if (current()) router.push({ pathname: '/podcast-episode/[id]', params: { id: item.episode.id, channelId: item.channel.id } }); }} />
    </View>}
    ListEmptyComponent={episodes.isPending ? <ActivityIndicator color={colors.accent} /> : episodes.isError
      ? <Message text={t("Couldn't load your podcasts.")} onRetry={() => { void episodes.refetch(); }} />
      : <EmptyState icon="headset-outline" title={t('No episodes match this filter.')} />} />;
}

const styles = themed((colors) => ({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  headerSpacer: { width: 26 },
  title: { flex: 1, color: colors.text, fontSize: fontSize.lg, textAlign: 'center', fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: spacing.sm, padding: spacing.md,
    borderRadius: radius.lg, backgroundColor: colors.surfaceHighlight },
  rowTitle: { flex: 1, color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  note: { color: colors.textSecondary, fontSize: fontSize.sm, padding: spacing.sm },
  play: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    minHeight: 44, borderRadius: radius.pill, backgroundColor: colors.accent },
  playText: { color: colors.onAccent, fontSize: fontSize.md, fontWeight: '600' },
  episode: { backgroundColor: colors.surfaceHighlight, borderRadius: 20 },
}));
