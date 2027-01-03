/** Portable personal backup, matching/conflict preview and explicitly applied merge. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SettingRow, SettingsGroup, SettingsListItem, SettingsPage, SwitchList, settingsStyles } from '@/components/SettingsUI';
import { SheetModal } from '@/components/SheetModal';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import { allCategories, categoryKeys, CATEGORY_EXTRAS, type Categories } from '@/lib/backup/categories';
import { restorePointDate, undoPersonalRestore } from '@/lib/backup/point';
import { exportBackupFolder, applyPersonalRestore, buildPersonalBackup, pickPersonalBackup, previewPersonalRestore, sharePersonalBackup, type PersonalRestorePreview } from '@/lib/personalBackup';
import { personalOwner, wholeLibraryReadError } from '@/store/playlistRecovery';
import type { Song } from '@/api/subsonic';
import { colors, spacing, themed, useTheme } from '@/theme';
const Rows = Animated.createAnimatedComponent(FlatList<number>);
export default function PersonalBackupScreen() {
  useTheme(); const t = useT(), scroll = useLiquidDockScrollHandler(), bottom = useScreenBottomPadding();
  const [owner] = useState(personalOwner), alive = useRef(true), ticket = useRef(0);
  const current = useCallback(() => alive.current && owner.current(), [owner]);
  useEffect(() => { alive.current = true; const generation = ticket; return () => { alive.current = false; generation.current++; }; }, []);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const [preview, setPreview] = useState<PersonalRestorePreview>();
  const [exportFlags, setExportFlags] = useState(allCategories);
  const [selected, setSelected] = useState({ ...allCategories, collection: false });
  const [replace, setReplace] = useState(false), [point, setPoint] = useState<string>();
  const inFlight = useRef(false), cancelled = useRef(false), [undoing, setUndoing] = useState(false);
  const refreshPoint = useCallback(() => {
    void restorePointDate(owner).then(date => { if (current()) setPoint(date); }).catch(() => {});
  }, [owner, current]);
  useEffect(refreshPoint, [refreshPoint]);
  const [choice, setChoice] = useState<number | null>(null), [query, setQuery] = useState(''), [results, setResults] = useState<Song[]>([]);
  const picker = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true; const q = query.trim().toLocaleLowerCase();
    if (!q || !preview || choice === null) return;
    const timer = setTimeout(() => { void (async () => {
      const found: Song[] = [];
      for (let i = 0; i < preview.songs.length; i++) {
        if (!active || !current()) return; const s = preview.songs[i];
        if (`${s.title} ${s.artist ?? ''} ${s.album ?? ''}`.toLocaleLowerCase().includes(q)) found.push(s);
        if (found.length === 50) break;
        if (i % 512 === 0) await new Promise<void>((r) => setTimeout(r, 0));
      }
      if (active && current()) setResults(found);
    })(); }, 180); return () => { active = false; clearTimeout(timer); };
  }, [choice, current, preview, query]);
  async function run(action: (id: number) => Promise<void>) {
    if (inFlight.current || !current()) return;
    inFlight.current = true; cancelled.current = false; setBusy(true); setError(''); setStatus('');
    const id = ++ticket.current;
    try { await action(id); }
    catch (e) {
      if (current() && id === ticket.current) {
        const message = e instanceof Error ? e.message : '';
        const known = [wholeLibraryReadError(), 'Library changed. Reopen this page.', 'Backup folder incomplete or damaged.',
          'Automatic rollback incomplete. Retry Undo.', 'Custom font unavailable or too large.', 'Local changes were rolled back.', 'Backup file is too large'];
        setStatus('');
        setError(known.includes(message) ? t(message) : cancelled.current ? t('Cancelled') : t("Couldn't complete the action"));
      }
    } finally {
      inFlight.current = false;
      if (current() && id === ticket.current) { setBusy(false); setUndoing(false); refreshPoint(); }
    }
  }
  const operationOwner = (id: number) => ({ ...owner, current: () => current() && !cancelled.current && id === ticket.current,
    check: () => {
      if (!current() || id !== ticket.current) throw new Error('Library changed. Reopen this page.');
      if (cancelled.current) throw new Error('Cancelled');
    } });
  const updateStatus = (message: string, n: number) => { if (current()) setStatus(`${t(message)}${n ? ` · ${n}` : ''}`); };
  const matched = preview?.tracks.filter((r) => r.selected).length ?? 0;
  const review = useMemo(() => preview ? preview.tracks.map((_, i) => i).filter((i) => !preview.tracks[i].selected) : [], [preview]);
  function selectSong(song?: Song) {
    if (choice === null || !preview || !current()) return;
    const key = JSON.stringify(preview.tracks[choice].track);
    setPreview({ ...preview, tracks: preview.tracks.map((r) => JSON.stringify(r.track) === key ? { ...r, selected: song } : r) });
  }
  const labels: Record<keyof Categories, string> = {
    appearance: t('Appearance and glass'), collection: t('Favorites, ratings and playlists'),
    history: t('History, pins and playback'), podcasts: t('Podcasts'), edits: t('Local edits'),
    lyrics: t('Selected lyrics and timing'), records: t('Metadata and providers'), artwork: t('Custom artwork'),
  };
  function allowed(key: keyof Categories, data: PersonalRestorePreview) {
    if (key === 'appearance') return !!Object.keys(data.backup.settings).length;
    if (key === 'collection') return !!(data.tracks.length || data.artists.length || data.albums.length || data.backup.playlists.length || data.backup.extras.pendingSongMarks);
    if (!data.sameLibrary) return false;
    if (key === 'records') return !!data.backup.metadata?.metadata.entries.length;
    if (key === 'artwork') return !!data.artworkCount;
    if (key === 'lyrics' && data.lyricCount) return true;
    return CATEGORY_EXTRAS[key].some(name => Object.hasOwn(data.backup.extras, name));
  }
  function options(flags: Categories, change: (flags: Categories) => void, data?: PersonalRestorePreview) {
    return categoryKeys.map(key => ({
      label: labels[key], value: flags[key], disabled: busy || !!data && !allowed(key, data),
      onChange: (value: boolean) => change({ ...flags, [key]: value }),
    }));
  }
  function single(compact: boolean) {
    void run(async id => {
      const session = operationOwner(id);
      const file = await buildPersonalBackup(session, updateStatus, compact ? { ...exportFlags, artwork: false } : exportFlags, undefined, false, compact);
      session.check(); await sharePersonalBackup(file); session.check();
      setStatus(t('Backup exported') + (file.metadata?.omitted.length ? ' · ' + t('{n} artwork files omitted from backup', { n: file.metadata.omitted.length }) : ''));
    });
  }
  const collectionWarning = owner.source === 'server'
    ? t('Writes favorites, ratings and playlists to the server. Undo only restores local changes.')
    : t('Merging favorites and playlists cannot be undone. Local libraries keep imported ratings as pending marks.');
  function apply(data: PersonalRestorePreview) {
    const start = () => void run(async id => {
      const n = await applyPersonalRestore({ ...data, owner: operationOwner(id) }, {
        appearance: selected.appearance, personal: selected.collection,
        local: data.sameLibrary && categoryKeys.some(k => k !== 'appearance' && k !== 'collection' && selected[k]),
        replaceRatings: replace, categories: selected,
      }, done => updateStatus('Restoring personal data', done));
      if (current()) { setStatus(t('Restore completed: {n} actions', { n })); setPreview(undefined); }
    });
    if (selected.collection) Alert.alert(t('Apply restore'), collectionWarning,
      [{ text: t('Cancel'), style: 'cancel' }, { text: t('Continue'), onPress: start }]);
    else start();
  }
  const canExport = !busy && categoryKeys.some(k => exportFlags[k]);
  return <SettingsPage title={t('Personal backup and restore')}>
    <Rows data={review} keyExtractor={(i) => String(i)} onScroll={scroll} scrollEventThrottle={16} initialNumToRender={10} windowSize={5}
      contentContainerStyle={[settingsStyles.content, { gap: 0, paddingBottom: bottom }]} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<View style={styles.header}>
        <Text style={styles.note}>{t('Back up favorites, ratings, your playlists, bookmarks, lyric edits, listening history and appearance. Music files and account passwords are excluded.')}</Text>
        <SettingsGroup title={t('Backup contents')}>
          <SwitchList options={options(exportFlags, setExportFlags)} />
        </SettingsGroup>
        <SettingsGroup>
          <SettingRow label={t('Export personal backup')} onPress={canExport ? () => single(false) : undefined} />
          <SettingRow label={t('Compact backup without artwork or fonts')} onPress={canExport && categoryKeys.some(k => k !== 'artwork' && exportFlags[k]) ? () => single(true) : undefined} />
          <SettingRow label={t('Incremental folder backup')} onPress={!canExport ? undefined : () => void run(async id => {
            const result = await exportBackupFolder(operationOwner(id), exportFlags, updateStatus);
            if (current() && result) setStatus(t('{added} new parts, {reused} reused', result) +
              (result.omitted ? ' · ' + t('{n} artwork files omitted from backup', { n: result.omitted }) : ''));
          })} />
        </SettingsGroup>
        <Text style={styles.note}>{t('For large libraries choose a dedicated folder. Keep all parts together. Open the dated manifest and select its folder to restore. Playlists over 10,000 entries are split in order.')}</Text>
        <SettingsGroup>
          <SettingRow label={t('Choose backup and preview')} onPress={busy ? undefined : () => void run(async (id) => {
            const file = await pickPersonalBackup(operationOwner(id).check); if (!file || !current()) return;
            setPreview(undefined); setStatus(t('Matching library'));
            const result = await previewPersonalRestore(file, operationOwner(id), (n) => updateStatus('Matching library', n));
            if (current()) { setPreview({ ...result, owner }); const flags = { ...allCategories };
              for (const key of categoryKeys) flags[key] = key !== 'collection' && allowed(key, result);
              setSelected(flags); setReplace(false); setStatus(''); }
          })} />
          {point ? <SettingRow label={t('Undo local restore')} description={new Date(point).toLocaleString()}
            onPress={busy ? undefined : () => Alert.alert(t('Undo local restore'), t('Revert the affected local categories to their previous state? Later changes to those categories may be lost. Server changes remain.'),
              [{ text: t('Cancel'), style: 'cancel' }, { text: t('Continue'), onPress: () => void run(async () => {
                setUndoing(true); await undoPersonalRestore(owner);
                if (current()) { setPreview(undefined); setStatus(t('Local changes were rolled back.')); }
              }) }])} /> : null}
        </SettingsGroup>
        {busy ? <><ActivityIndicator style={{ margin: 12 }} />{!undoing && <SettingRow label={t('Cancel')} onPress={() => {
          cancelled.current = true; setStatus(t('Stopping safely…'));
        }} />}</> : null}
        {status ? <Text accessibilityLiveRegion="polite" style={styles.note}>{status}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!owner.current() ? <Text style={styles.error}>{t('Library changed. Reopen this page.')}</Text> : null}
        {preview ? <>
          <Text accessibilityRole="header" style={settingsStyles.sectionTitle}>{t('Restore preview')}</Text>
          <Text style={styles.note}>{t('{matched} matched, {unmatched} need review', { matched, unmatched: preview.tracks.length - matched })}</Text>
          <Text style={styles.note}>{t('{n} playlists', { n: preview.backup.playlists.length })} · {t('{n} rating conflicts', { n: preview.conflicts })}</Text>
          {preview.backup.metadata?.omitted.length ? <Text style={styles.note}>{t('{n} artwork files omitted from backup', { n: preview.backup.metadata.omitted.length })} · {t('Large or unavailable images can be selected again after restore.')}</Text> : null}
          {preview.albums.some((a) => !a.id) || preview.artists.some((a) => !a.id) ? <Text style={styles.note}>{t('Unmatched album and artist favorites are skipped. Songs can be matched below.')}</Text> : null}
          {!preview.sameLibrary ? <Text style={styles.note}>{t('This is a different library. ID-based local edits, sessions and bookmarks will not be applied. Songs are matched by metadata.')}</Text> : null}
          <Text style={styles.note}>{t('{lyrics} selected lyrics, {artwork} images. Lyrics require an exact recording match.', { lyrics: preview.lyricCount ?? 0, artwork: preview.artworkCount ?? 0 })}</Text>
          <SettingsGroup>
            <SwitchList options={[...options(selected, setSelected, preview),
              { label: t('Replace conflicting ratings'), value: replace, onChange: setReplace, disabled: busy || !selected.collection || owner.source !== 'server' }]} />
          </SettingsGroup>
          <Text style={styles.note}>{t('One local restore point per account is kept. Each new local restore replaces it.')}</Text>
          {selected.collection ? <Text style={styles.note}>{collectionWarning}</Text> : null}
          <Text style={styles.note}>{t('Existing playlists stay intact. Missing tracks remain as placeholders in restored playlists; ambiguous versions wait for your choice.')}</Text>
          <SettingRow label={t('Apply restore')} onPress={busy || !owner.current() || !categoryKeys.some(k => selected[k]) ? undefined : () => apply(preview)} />
          {review.length ? <Text accessibilityRole="header" style={settingsStyles.sectionTitle}>{t('Tracks needing a match')}</Text> : null}
        </> : null}
      </View>}
      renderItem={({ item: i, index }) => {
        const track = preview!.tracks[i].track;
        return <SettingsListItem first={index === 0} last={index === review.length - 1}>
          <Pressable accessibilityRole="button" disabled={busy}
            style={({ pressed }) => [settingsStyles.row, settingsStyles.groupedRow, pressed && settingsStyles.pressedRow]}
            onPress={() => { setChoice(i); setQuery(''); setResults([]); picker.current(); }}>
            <View style={settingsStyles.rowLabelBox}>
              <Text style={settingsStyles.rowLabel}>{track.title}</Text>
              <Text style={settingsStyles.rowDescription}>{track.artist} · {track.album}</Text>
              <Text style={settingsStyles.rowDescription}>{t('Choose a match or skip')}</Text>
            </View>
          </Pressable>
        </SettingsListItem>;
      }} />
    <SheetModal openRef={picker}>{(close) => <>
      <Text style={styles.title}>{t('Choose a match or skip')}</Text>
      <TextInput style={[settingsStyles.textInput, styles.input]} value={query} onChangeText={setQuery} placeholder={t('Search this library')} placeholderTextColor={colors.textMuted} />
      <SettingRow label={t('Keep as missing track')} onPress={() => { selectSong(); close(); }} />
      <Text style={styles.note}>{t('Showing up to 50 candidates. Refine the search if needed.')}</Text>
      <SettingsGroup>
        {(query.trim() ? results : choice !== null ? preview?.tracks[choice].candidates ?? [] : []).map((song) => <SettingRow key={song.id}
          label={song.title} description={`${song.artist ?? ''} · ${song.album ?? ''} · ${Math.round(song.duration ?? 0)}s`}
          onPress={() => { selectSong(song); close(); }} />)}
      </SettingsGroup>
    </>}</SheetModal>
  </SettingsPage>;
}
const styles = themed((c) => ({
  header: { gap: spacing.sm, paddingBottom: spacing.sm },
  note: { color: c.textSecondary, fontSize: 13, lineHeight: 20, paddingVertical: 6 },
  title: { color: c.text, fontSize: 18, fontWeight: '600', marginTop: 20, marginBottom: 8 }, error: { color: c.danger, paddingVertical: 12 },
  input: { minHeight: 48, marginVertical: 10 },
}));
