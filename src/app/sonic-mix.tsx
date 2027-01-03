import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { filterSuggestedSongs, getSimilarSongsForProfile, searchSongs } from '@/api/data';
import { getOpenSubsonicExtensions, getSong, getSonicMatches, type Song, type SubsonicAuth } from '@/api/subsonic';
import { DockScrollView } from '@/components/DockScrollView';
import { SettingRow, SettingsGroup, SettingsPage, settingsStyles, TextRow } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { sonicMatches, sonicSequence, type SonicMatch } from '@/lib/sonicMix';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { enabledFolderIds, useLibraries } from '@/store/libraries';
import { usePlayerStore } from '@/store/player';
import { usePlaylistPicker } from '@/store/playlistPicker';
import { useTheme } from '@/theme';

export default function SonicMixPage() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const profile = useAuthStore(profileScopeId);
  const [owner] = useState(profile);
  const auth = useAuthStore(s => s.auth);
  const offline = useAuthStore(s => s.offline);
  const folders = useLibraries(() => enabledFolderIds(auth)?.join(','));
  const t = useT();
  useTheme();
  return <SettingsPage title={t('Sonic discovery')}>
    {owner === profile && auth && !offline && auth.serverType !== 'jellyfin' && typeof id === 'string' && id ?
      <SonicMix key={JSON.stringify([profile, id, folders])} {...{ auth, profile, id, title, folders }} /> :
      <Text style={settingsStyles.sectionDescription}>{t('Open this song from an online Subsonic account.')}</Text>}
  </SettingsPage>;
}

function SonicMix({ auth, profile, id, title, folders }: {
  auth: SubsonicAuth; profile: string; id: string; title?: string; folders?: string;
}) {
  const t = useT();
  const [target, setTarget] = useState<Song>();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [ordinary, setOrdinary] = useState(false);
  const current = () => profile === profileScopeId() && useAuthStore.getState().auth === auth &&
    !useAuthStore.getState().offline && enabledFolderIds(auth)?.join(',') === folders;
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const support = useQuery({
    queryKey: ['sonic-support', profile],
    queryFn: async () => (await getOpenSubsonicExtensions(auth)).includes('sonicSimilarity'),
    staleTime: 300_000, retry: false,
  });
  const searching = text.trim().length > 0;
  const results = useQuery({
    queryKey: ['sonic-search', profile, folders, id, query],
    enabled: !!support.data && searching && query === text.trim(),
    queryFn: async () => {
      if (!current()) return [];
      const songs = await filterSuggestedSongs(auth, await searchSongs(query, 12));
      return songs.filter(song => song.id !== id && !song.url);
    },
    retry: false, staleTime: 30_000,
  });
  const mix = useQuery<SonicMatch[]>({
    queryKey: ['sonic-mix', profile, folders, id, ordinary, target?.id],
    enabled: ordinary || !!support.data,
    queryFn: async () => {
      if (!current()) return [];
      if (ordinary) {
        const songs = await getSimilarSongsForProfile(auth, id, 25);
        return sonicSequence(songs.map(song => ({ song })), id);
      }
      const [raw, seed] = await Promise.all([
        getSonicMatches(auth, id, target?.id),
        target ? getSong(auth, id) : undefined,
      ]);
      const matches = sonicMatches(raw, 25);
      const candidates = matches.map(m => m.song);
      if (target && seed && !seed.url && !seed.localUri) candidates.push(seed, target);
      const allowed = new Set((await filterSuggestedSongs(auth, candidates)).map(s => s.id));
      if (!current() || (target && (!seed || !allowed.has(id) || !allowed.has(target.id)))) return [];
      return sonicSequence(matches.filter(m => allowed.has(m.song.id)), id, seed ?? undefined, target);
    },
    retry: false, staleTime: 60_000,
  });
  const songs = mix.data?.map(item => item.song) ?? [];
  const heading = ordinary ? t('Similar songs') : target ? t('Sonic path') : t('Similar sound');
  const play = (index: number) => {
    if (current() && songs[index]) void usePlayerStore.getState().playQueue(songs, index, heading, undefined,
      { restrictToSource: true, ordered: !!target });
  };
  return <DockScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={settingsStyles.content}>
    <SettingsGroup title={t('Starting song')}>
      <SettingRow label={title || id} icon="musical-note" />
      {support.data && !ordinary ? target ?
        <SettingRow label={target.title} description={target.artist} right={t('Change destination')}
          onPress={() => { setTarget(undefined); setText(''); }} /> :
        <TextRow label={t('Build a path to another song')} placeholder={t('Search songs')} maxLength={120}
          value={text} onChange={setText} /> : null}
    </SettingsGroup>
    {!ordinary && !support.data ? <SettingsGroup>
      {support.isPending ? <SettingRow label={t('Loading…')} /> :
        <SettingRow label={support.isError ? t('Could not check server support') : t('Sonic analysis is unavailable')}
          description={t('Requires a server with sonicSimilarity enabled, such as Navidrome with AudioMuse.')}
          right={t('Retry')} onPress={() => void support.refetch()} />}
      {!support.isPending ? <SettingRow label={t('Use regular similar songs')} onPress={() => setOrdinary(true)} /> : null}
    </SettingsGroup> : searching ? <SettingsGroup title={t('Choose destination')}>
      {text.trim() !== query || results.isPending ? <SettingRow label={t('Loading…')} /> :
        results.isError ? <SettingRow label={t('Retry')} onPress={() => void results.refetch()} /> :
        results.data?.length ? results.data.map(song => <SettingRow key={song.id} label={song.title}
          description={song.artist} onPress={() => { setText(''); setTarget(song); }} />) :
          <SettingRow label={t('No results')} />}
    </SettingsGroup> : <SettingsGroup title={heading}>
      {mix.isPending ? <SettingRow label={t('Loading…')} /> :
        !songs.length ? <SettingRow label={mix.isError ? t('Could not load recommendations') : t('No matches in this library')}
          right={t('Retry')} onPress={() => void mix.refetch()} /> : <>
          <SettingRow label={t('Play')} icon="play" onPress={() => play(0)} />
          <SettingRow label={t('Add to a playlist')} icon="add-circle-outline"
            onPress={() => { if (current()) usePlaylistPicker.getState().open(songs); }} />
          {mix.data?.map(({ song, similarity }, index) => <SettingRow key={song.id}
            label={song.title} description={song.artist} onPress={() => play(index)}
            right={similarity == null || target ? undefined : Math.round(similarity * 100) + '%'} />)}
        </>}
    </SettingsGroup>}
  </DockScrollView>;
}
