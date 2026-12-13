import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { Dialog } from '@/components/Dialog';
import { DockScrollView } from '@/components/DockScrollView';
import { GlassTextInput } from '@/components/glass';
import { SettingRow, SettingsGroup, SettingsPage, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import {
  isOpenListAudio, listOpenListFolder, listOpenListSources, openListSong, removeOpenListSource,
  saveOpenListSource, scanOpenListSource, searchOpenListTracks, type OpenListSource,
} from '@/lib/openListLibrary';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { usePlayerStore } from '@/store/player';
import { useToast } from '@/store/toast';
import { spacing, useTheme } from '@/theme';
import type { Song } from '@/api/subsonic';

export default function OpenListScreen() {
  const scope = useAuthStore(profileScopeId);
  const offline = useAuthStore((s) => !!s.auth && s.offline && !s.autoOffline);
  const params = useLocalSearchParams<{ source?: string; path?: string }>();
  const t = useT();
  const sources = useQuery({ queryKey: ['openlist-sources', scope], queryFn: () => listOpenListSources(scope) });
  const source = sources.data?.find((item) => item.id === params.source);
  if (params.source && source) {
    return <OpenListFolder key={JSON.stringify([scope, source.id, params.path])}
      source={source} path={params.path ?? source.root} scope={scope} offline={offline} />;
  }
  return <SettingsPage title={t('OpenList music')}>
    {params.source && sources.isPending ? <ActivityIndicator /> :
      <OpenListSources key={scope} scope={scope} offline={offline} sources={sources.data ?? []}
        pending={sources.isPending} failed={sources.isError} retry={() => void sources.refetch()} />}
  </SettingsPage>;
}

function OpenListSources({ scope, sources, pending, failed, retry, offline }: {
  scope: string; sources: OpenListSource[]; pending: boolean; failed: boolean; retry: () => void; offline: boolean;
}) {
  const t = useT(), palette = useTheme(), queries = useQueryClient();
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<OpenListSource>();
  const [name, setName] = useState(''), [baseUrl, setBaseUrl] = useState(''), [root, setRoot] = useState('/');
  const [guest, setGuest] = useState(true), [username, setUsername] = useState(''), [password, setPassword] = useState('');
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function add() {
    if (request.current || offline) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const source = await saveOpenListSource(scope, {
        name, baseUrl, root, username: guest ? undefined : username, password: guest ? undefined : password,
      }, controller.signal);
      await queries.invalidateQueries({ queryKey: ['openlist-sources', scope] });
      if (!controller.signal.aborted && scope === profileScopeId()) {
        setAdding(false);
        setPassword('');
        router.push({ pathname: '/openlist', params: { source: source.id } });
      }
    } catch {
      if (!controller.signal.aborted) useToast.getState().show(t('Could not connect to OpenList. Check the address, login and folder.'));
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  async function remove() {
    const source = removing;
    setRemoving(undefined);
    if (!source || scope !== profileScopeId()) return;
    try {
      await removeOpenListSource(scope, source.id);
      await queries.invalidateQueries({ queryKey: ['openlist-sources', scope] });
      await queries.removeQueries({ queryKey: ['openlist-folder', scope, source.id] });
      await queries.removeQueries({ queryKey: ['openlist-search', scope, source.id] });
    } catch { useToast.getState().show(t("Couldn't complete the action")); }
  }

  const inputStyle = { color: palette.text, padding: spacing.md, borderRadius: 12, backgroundColor: palette.surface };
  const inputColors = { style: inputStyle, placeholderTextColor: palette.textMuted };
  return <DockScrollView contentContainerStyle={settingsStyles.content} keyboardShouldPersistTaps="handled">
    {pending ? <ActivityIndicator color={palette.accent} /> : null}
    {failed ? <SettingRow label={t('Retry')} onPress={retry} /> : null}
    <Text style={settingsStyles.sectionDescription}>{t('Browse and stream music from OpenList. The search index stores filenames and paths on this device.')}</Text>
    {sources.map((source) => <SettingsGroup key={source.id}>
      <SettingRow icon="cloud-outline" label={source.name} description={source.baseUrl} chevron
        onPress={() => router.push({ pathname: '/openlist', params: { source: source.id } })} />
      <SettingRow label={t('Remove')} destructive onPress={() => setRemoving(source)} />
    </SettingsGroup>)}
    {adding ? <>
      <View style={{ gap: spacing.sm }}>
        <GlassTextInput {...inputColors} value={name} onChangeText={setName} placeholder={t('Name')} accessibilityLabel={t('Name')} />
        <GlassTextInput {...inputColors} value={baseUrl} onChangeText={setBaseUrl} placeholder="https://openlist.example.com" accessibilityLabel={t('Server address')} autoCapitalize="none" keyboardType="url" autoCorrect={false} />
        <GlassTextInput {...inputColors} value={root} onChangeText={setRoot} placeholder="/Music" accessibilityLabel={t('Music folder path')} autoCapitalize="none" autoCorrect={false} />
      </View>
      <SettingsGroup>
        <SwitchList options={[{ label: t('Connect as guest'), value: guest, disabled: busy, onChange: setGuest }]} />
      </SettingsGroup>
      {!guest ? <View style={{ gap: spacing.sm }}>
        <GlassTextInput {...inputColors} value={username} onChangeText={setUsername} placeholder={t('Username')} accessibilityLabel={t('Username')} autoCapitalize="none" autoCorrect={false} />
        <GlassTextInput {...inputColors} value={password} onChangeText={setPassword} placeholder={t('Password')} accessibilityLabel={t('Password')} secureTextEntry />
      </View> : null}
      <SettingsGroup>
        <SettingRow label={t('Connect')} disabled={busy || offline || !name.trim() || !baseUrl.trim() || (!guest && (!username.trim() || !password))} onPress={() => void add()} />
        <SettingRow label={t('Cancel')} disabled={busy} onPress={() => { setAdding(false); setPassword(''); }} />
      </SettingsGroup>
      {busy ? <ActivityIndicator color={palette.accent} /> : null}
    </> : <SettingRow icon="add" label={t('Add OpenList source')} disabled={offline} onPress={() => setAdding(true)} />}
    <Dialog visible={!!removing} title={t('Remove OpenList source?')} message={removing?.name}
      confirmLabel={t('Remove')} destructive onCancel={() => setRemoving(undefined)} onConfirm={() => void remove()} />
  </DockScrollView>;
}

function OpenListFolder({ scope, source, path, offline }: {
  scope: string; source: OpenListSource; path: string; offline: boolean;
}) {
  const t = useT(), theme = useTheme(), bottom = useScreenBottomPadding(), dockScroll = useLiquidDockScrollHandler();
  const queries = useQueryClient();
  const [query, setQuery] = useState(''), [debounced, setDebounced] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const scan = useRef<AbortController>(null);
  useEffect(() => () => scan.current?.abort(), []);
  useEffect(() => { if (offline) scan.current?.abort(); }, [offline]);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 180);
    return () => clearTimeout(timer);
  }, [query]);
  const atRoot = path === source.root, searching = !!query.trim();
  const folder = useInfiniteQuery({
    queryKey: ['openlist-folder', scope, source.id, path],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => listOpenListFolder(scope, source.id, path, pageParam, signal),
    getNextPageParam: (last) => last.hasMore ? last.page + 1 : undefined,
    enabled: !offline,
    refetchOnWindowFocus: false,
  });
  const tracks = useQuery({
    queryKey: ['openlist-search', scope, source.id, debounced],
    enabled: searching && !!debounced,
    queryFn: () => searchOpenListTracks(scope, debounced, 100, source.id),
  });
  const items = useMemo(() => {
    const all = folder.data?.pages.flatMap((page) => page.items) ?? [];
    return [...new Map(all.filter((entry) => entry.isDirectory || isOpenListAudio(entry))
      .map((entry) => [entry.path, entry])).values()];
  }, [folder.data]);
  type Row = { path: string; title: string; song?: Song };
  const rows: Row[] = searching
    ? (query.trim() === debounced ? tracks.data ?? [] : []).map((song) => ({ path: song.id, title: song.title, song }))
    : items.map((entry) => ({ path: entry.path, title: entry.name, song: entry.isDirectory ? undefined : openListSong(source, entry) }));
  const sourceRoute = `/openlist?source=${source.id}&path=${encodeURIComponent(path)}`;
  async function index() {
    if (scan.current) { scan.current.abort(); return; }
    if (offline) return;
    const controller = new AbortController();
    scan.current = controller;
    setCount(0);
    try {
      const n = await scanOpenListSource(scope, source.id, controller.signal, setCount);
      await queries.invalidateQueries({ queryKey: ['openlist-search', scope, source.id] });
      if (scope === profileScopeId() && !controller.signal.aborted) {
        useToast.getState().show(t('{n} OpenList tracks indexed', { n }));
      }
    } catch {
      if (!controller.signal.aborted) useToast.getState().show(t('Indexing failed. Your previous complete index has been kept.'));
    } finally {
      if (scan.current === controller) { scan.current = null; setCount(null); }
    }
  }
  function play(song: Song) {
    if (offline || scope !== profileScopeId()) return;
    const queue = rows.flatMap((row) => row.song ? [row.song] : []);
    const start = queue.indexOf(song);
    if (start >= 0) void usePlayerStore.getState().playQueue(queue, start, source.name, sourceRoute);
  }
  return <SettingsPage title={atRoot ? source.name : path.split('/').filter(Boolean).at(-1) ?? source.name}>
    <Animated.FlatList<Row> data={rows} keyExtractor={(item) => item.path}
      keyboardShouldPersistTaps="handled" onScroll={dockScroll} scrollEventThrottle={16}
      contentContainerStyle={[settingsStyles.content, { paddingBottom: bottom }]}
      onEndReachedThreshold={0.5}
      onEndReached={() => { if (!searching && !offline && folder.hasNextPage && !folder.isFetching) void folder.fetchNextPage(); }}
      ListHeaderComponent={<>
        {atRoot ? <SettingRow icon="refresh" label={t(count !== null ? 'Cancel indexing' : 'Index OpenList music')}
          description={count !== null ? t('Reading library: {n} songs', { n: count }) : undefined} disabled={offline} onPress={() => void index()} /> : null}
        <GlassTextInput value={query} onChangeText={setQuery} placeholder={t('Search indexed OpenList music')}
          accessibilityLabel={t('Search indexed OpenList music')} autoCorrect={false}
          placeholderTextColor={theme.textMuted}
          style={{ color: theme.text, padding: spacing.md, borderRadius: 12, backgroundColor: theme.surface, marginBottom: spacing.sm }} />
        {offline ? <Text style={settingsStyles.sectionDescription}>{t('Go online to browse or play OpenList music.')}</Text> : null}
      </>}
      ListEmptyComponent={(!searching && !offline && folder.isPending) || (searching && tracks.isFetching)
        ? <ActivityIndicator color={theme.accent} />
        : (searching ? tracks.isError : folder.isError)
          ? <SettingRow label={t('Retry')} disabled={offline && !searching}
            onPress={() => { if (searching) void tracks.refetch(); else void folder.refetch(); }} />
          : <Text style={settingsStyles.sectionDescription}>{t(searching ? 'No indexed tracks found' : 'No music in this folder')}</Text>}
      ListFooterComponent={!searching && folder.hasNextPage
        ? <SettingRow label={t('Load more')} disabled={offline || folder.isFetching} onPress={() => void folder.fetchNextPage()} /> : null}
      refreshing={!searching && !offline && folder.isRefetching && !folder.isFetchingNextPage}
      onRefresh={searching || offline ? undefined : () => void folder.refetch()}
      renderItem={({ item }) => <SettingRow label={item.title} icon={item.song ? 'musical-note-outline' : 'folder-outline'}
        chevron={!item.song} disabled={offline} onPress={() => {
          if (item.song) play(item.song); else router.push({ pathname: '/openlist', params: { source: source.id, path: item.path } });
        }} />}
    />
  </SettingsPage>;
}
