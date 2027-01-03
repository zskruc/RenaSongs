import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { Dialog } from '@/components/Dialog';
import { DockScrollView } from '@/components/DockScrollView';
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { ScreenHeader, SettingsGroup, SettingsSafeArea, SettingRow, SwitchList, settingsStyles } from '@/components/SettingsUI';
import {
  CONFIG_ERRORS, CONFIG_LIMIT, inspectSourceConfig, publicSourceText, sourceSettingsAfterImport, sourceSettingsAfterRemoval, type SourceReview,
} from '@/components/metadata/scraperSourceConfig';
import { scraperImportSummary, type ScraperProfile } from '@/lib/metadata/config';
import { deleteScraperProfile, exportScraperProfileSafe, metadataOperation, saveScraperProfile } from '@/lib/metadata/repository';
import { metadataRequest } from '@/lib/metadata/request';
import { metadataCheck, metadataUrl, isMetadataCancelled, type ScrapeOperation } from '@/lib/metadata/models';
import { useMetadataScraping } from '@/store/metadataScraping';
import { prepareRecentlyDeleted, commitRecentlyDeleted, cancelRecentlyDeleted } from '@/lib/recentlyDeleted';
import { useT } from '@/i18n';
import { spacing, themed, useTheme } from '@/theme';

const EXAMPLE = JSON.stringify({ id: 'my_lyrics', name: 'My lyrics source', version: 1, capabilities: ['lyrics'], rateLimitMs: 1000,
  lyrics: { url: 'https://your-lyrics-server.example/lyrics', method: 'GET', params: { title: '{{title}}', artist: '{{artist}}' }, fields: { lyrics: 'syncedLyrics' } } }, null, 2);
const CAPABILITIES = { lyrics: 'Lyrics', metadata: 'Metadata', cover: 'Artwork' };
type Busy = 'request' | 'save' | 'share' | 'remove';
type Editor = { text: string; editing?: string; review?: SourceReview; enabled?: string[] };

async function shareSource(id: string, operation: ScrapeOperation) {
  if (!await Sharing.isAvailableAsync()) throw new Error('Sharing is unavailable');
  metadataCheck(operation);
  const source = await exportScraperProfileSafe(id, operation.current);
  metadataCheck(operation);
  const text = publicSourceText(source);
  const directory = new Directory(Paths.cache, 'scraper-exports');
  directory.create({ intermediates: true, idempotent: true });
  // Android recipients may open files after the chooser returns.
  for (const old of directory.list()) {
    if (old instanceof File && old.modificationTime && Date.now() - old.modificationTime > 86400000) old.delete();
  }
  const file = new File(directory, `${source.id}-${Date.now()}.json`);
  file.create();
  file.write(text);
  metadataCheck(operation);
  await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
}

export default function MetadataSources() {
  const { sourceId } = useLocalSearchParams<{ sourceId?: string }>();
  const selected = Array.isArray(sourceId) ? sourceId[0] : sourceId;
  const scope = useMetadataScraping((s) => s.scope);
  const ready = useMetadataScraping((s) => s.ready);
  const error = useMetadataScraping((s) => s.error);
  const t = useT(), theme = useTheme();
  useEffect(() => { void useMetadataScraping.getState().hydrate(); }, [scope]);
  return <SettingsSafeArea directory>
    <ScreenHeader title={t('Custom scraping sources')} />
    <View style={settingsStyles.pane}>
      {error ? <View style={settingsStyles.content}><SettingsGroup>
        <SettingRow label={t('Retry')} icon="refresh-outline" onPress={() => { void useMetadataScraping.getState().hydrate(true); }} />
      </SettingsGroup></View> : !ready ? <ActivityIndicator color={theme.accent} />
        : <SourceManager key={JSON.stringify([scope, selected])} initial={selected} />}
    </View>
  </SettingsSafeArea>;
}

function SourceManager({ initial }: { initial?: string }) {
  const t = useT(), theme = useTheme();
  const profiles = useMetadataScraping((s) => s.profiles);
  const settings = useMetadataScraping((s) => s.settings);
  const [selected, select] = useState(initial);
  const [editor, edit] = useState<Editor>();
  const [removing, remove] = useState<ScraperProfile>();
  const [busy, setBusy] = useState<Busy>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [owner] = useState(() => metadataOperation());
  const request = useRef<AbortController | undefined>(undefined);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => () => { request.current?.abort(); request.current = undefined; }, []);
  const active = profiles.find((entry) => entry.id === selected);
  const ordered = [...profiles].sort((a, b) => settings.order.indexOf(a.id) - settings.order.indexOf(b.id));
  const describe = (profile: ScraperProfile) => profile.capabilities.map((key) => t(CAPABILITIES[key])).join(' · ');
  const change = (next?: Editor) => { setError(''); setSaved(false); edit(next); };

  async function run(kind: Busy, action: (operation: ScrapeOperation) => Promise<void>) {
    if (request.current || !owner.current()) return;
    const controller = new AbortController();
    request.current = controller;
    const operation = metadataOperation(owner.scope, controller.signal, () => owner.current() && request.current === controller);
    setBusy(kind); setError(''); setSaved(false);
    try {
      await action(operation);
    } catch (failure) {
      if (!isMetadataCancelled(failure) && operation.current() && !controller.signal.aborted) {
        setError(failure instanceof Error && CONFIG_ERRORS.includes(failure.message) ? failure.message
          : kind === 'request' ? 'Could not load this configuration. Check its format and network connection.'
            : kind === 'share' ? 'Could not share this source' : 'Could not save metadata settings');
        if (kind === 'save' || kind === 'remove') await useMetadataScraping.getState().hydrate(true);
      }
    } finally {
      if (request.current === controller) { request.current = undefined; setBusy(undefined); }
    }
  }

  function review(text: string, editing?: string) {
    const entries = inspectSourceConfig(text, editing);
    const { enabled } = sourceSettingsAfterImport(settings, profiles, entries);
    change({ text, editing, review: entries, enabled });
  }

  async function chooseFile(operation: ScrapeOperation) {
    const result = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain'], multiple: false, copyToCacheDirectory: true });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0], file = new File(asset.uri);
    try {
      metadataCheck(operation);
      if (file.size > CONFIG_LIMIT || (asset.size ?? 0) > CONFIG_LIMIT) throw new Error('Configuration is too large');
      const text = await file.text();
      metadataCheck(operation);
      review(text);
    } finally {
      // Only remove the picker's temporary copy. Never delete the chosen original.
      if (file.uri.startsWith(new Directory(Paths.cache, 'DocumentPicker').uri.replace(/\/$/, '') + '/')) {
        try { file.delete(); } catch { /* The platform also reclaims temporary files. */ }
      }
    }
  }

  async function preview(operation: ScrapeOperation) {
    if (!editor) return;
    let text = editor.text.trim();
    if (!editor.editing && /^https?:\/\//i.test(text)) {
      if (!/^https:\/\//i.test(text) || !metadataUrl(text)) throw new Error('Use an HTTPS configuration URL');
      text = await metadataRequest('config-import', text, operation, { maxBytes: CONFIG_LIMIT });
      metadataCheck(operation);
    }
    review(text, editor.editing);
  }

  async function save(operation: ScrapeOperation) {
    const entries = editor?.review;
    if (!entries) return;
    const current = useMetadataScraping.getState();
    const next = sourceSettingsAfterImport(current.settings, current.profiles, entries);
    for (const entry of entries) {
      metadataCheck(operation);
      // One switch owns the runtime selection. Respect enabled:false in the import through settings.
      await saveScraperProfile({ ...entry.raw, enabled: true }, operation);
    }
    metadataCheck(operation);
    await current.saveSettings(next);
    metadataCheck(operation);
    await current.hydrate(true);
    metadataCheck(operation);
    change(); select(entries[0].profile.id); setSaved(true);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function erase(profile: ScraperProfile, operation: ScrapeOperation) {
    const payload = await exportScraperProfileSafe(profile.id, operation.current);
    metadataCheck(operation);
    const ticket = await prepareRecentlyDeleted({ kind: 'scraper-profile', title: profile.name, payload });
    let attempted = false;
    try {
      metadataCheck(operation);
      attempted = true;
      await deleteScraperProfile(profile.id, operation.current);
      await commitRecentlyDeleted(ticket);
    } catch (failure) {
      if (!attempted) await cancelRecentlyDeleted(ticket);
      throw failure;
    }
    metadataCheck(operation);
    const current = useMetadataScraping.getState();
    await current.saveSettings(sourceSettingsAfterRemoval(current.settings, profile.id));
    metadataCheck(operation);
    await current.hydrate(true);
    metadataCheck(operation);
    select(undefined);
  }

  const status = error ? <Text accessibilityRole="alert" style={[settingsStyles.groupSectionDescription, styles.error]}>{t(error)}</Text>
    : busy ? <ActivityIndicator color={theme.accent} /> : saved
      ? <Text accessibilityLiveRegion="polite" style={settingsStyles.groupSectionDescription}>{t('Scraping sources saved')}</Text> : null;
  const close = () => {
    if (busy === 'request') request.current?.abort();
    else if (!busy) change(editor?.review ? { text: editor.text, editing: editor.editing } : undefined);
  };
  return <>
    <DockScrollView ref={scroll} contentContainerStyle={settingsStyles.content}>
      {!editor && status}
      {active && <SettingsGroup title={active.name} description={t('Shared files exclude private headers, cookies and local secrets.')}>
        <SettingRow label={describe(active) || active.name} description={scraperImportSummary(active).domains.join(' · ')} icon="globe-outline" />
        <SwitchList options={[{ label: t('Enabled'), value: active.enabled && settings.enabled.includes(active.id), disabled: !!busy,
          onChange: (value) => void run('save', async (operation) => {
            if (!active.enabled && value) { await saveScraperProfile({ ...active, enabled: true }, operation); metadataCheck(operation); }
            const current = useMetadataScraping.getState();
            const enabled = current.settings.enabled.filter((id) => id !== active.id);
            if (value) enabled.push(active.id);
            await current.saveSettings({ ...current.settings, enabled });
            metadataCheck(operation);
            if (!active.enabled && value) await current.hydrate(true);
          }) }]} />
        <SettingRow label={t('Edit configuration')} icon="create-outline" disabled={!!busy}
          onPress={() => void run('request', async () => change({ text: publicSourceText(active), editing: active.id }))} />
        <SettingRow label={t('Share configuration')} icon="share-outline" disabled={!!busy}
          onPress={() => void run('share', (operation) => shareSource(active.id, operation))} />
        <SettingRow label={t('Remove source')} icon="trash-outline" destructive disabled={!!busy} onPress={() => remove(active)} />
      </SettingsGroup>}
      <SettingsGroup title={t('Saved custom sources')}>
        {ordered.map((profile) => <SettingRow key={profile.id} label={profile.name} description={describe(profile)}
          icon="server-outline" iconColor={profile.enabled && settings.enabled.includes(profile.id) ? theme.accent : theme.textSecondary}
          right={active === profile ? '✓' : undefined} disabled={!!busy}
          onPress={() => {
            change(); select(active === profile ? undefined : profile.id);
            scroll.current?.scrollTo({ y: 0, animated: true });
          }} />)}
        <SettingRow label={t('Import scraping source')} icon="add-circle-outline" disabled={!!busy} onPress={() => change({ text: '' })} />
      </SettingsGroup>
      <Text style={settingsStyles.groupSectionDescription}>{t('Configuration scripts only parse supplied responses in an isolated runtime. They cannot access app files, music-server credentials or make their own network requests.')}</Text>
    </DockScrollView>
    <Dialog visible={!!removing} title={t('Remove source')} message={t('Remove {name}? Recently deleted items do not include credentials.', { name: removing?.name ?? '' })}
      confirmLabel={t('Remove')} destructive onCancel={() => remove(undefined)}
      onConfirm={() => { remove(undefined); if (removing) void run('remove', (operation) => erase(removing, operation)); }} />
    {editor && <Modal animationType="slide" onRequestClose={close}>
      <SettingsSafeArea directory>
        <View style={settingsStyles.pane}>
          <View style={[settingsStyles.header, settingsStyles.groupedHeader]}>
            <GlassPressable accessibilityRole="button" accessibilityLabel={t(editor.review ? 'Back' : 'Cancel')}
              style={[settingsStyles.groupedHeaderSide, settingsStyles.roundBack]} disabled={busy === 'save'} onPress={close}>
              <Icon name={editor.review ? 'chevron-back' : 'close'} size={22} color={theme.accent} />
            </GlassPressable>
            <Text accessibilityRole="header" style={settingsStyles.headerTitle}>{t(editor.review ? 'Preview configuration' : editor.editing ? 'Edit configuration' : 'Import scraping source')}</Text>
            <View style={settingsStyles.groupedHeaderSide} />
          </View>
          <ScrollView key={editor.review ? 'review' : 'input'} contentContainerStyle={settingsStyles.content}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
            {status}
            {editor.review ? <>
              {editor.review.map(({ profile, summary, scripts, privateValues }) => <SettingsGroup key={profile.id} title={profile.name}>
                <SettingRow label={describe(profile) || profile.name} description={profile.id} icon="document-text-outline" />
                <SettingRow label={t('Requested domains')} description={summary.domains.join('\n')} icon="globe-outline" />
                <SettingRow label={t('Request methods')} right={summary.methods.join(' / ')} icon="swap-horizontal-outline" />
                <SettingRow label={t('Connection protocol')} right={summary.schemes.join(' / ')} icon="lock-closed-outline"
                  description={summary.schemes.includes('HTTP') ? t('HTTP sends requests without encryption.') : undefined} />
                {scripts && <SettingRow label={t('Contains parsing scripts')} icon="code-slash-outline" />}
                {!editor.enabled?.includes(profile.id) && <SettingRow label={t('This source is disabled')} icon="pause-circle-outline" />}
                {privateValues && <SettingRow label={t('Contains private headers or secrets')} icon="key-outline"
                  description={t('They will stay in secure storage and will not be exported.')} />}
                {profiles.some((entry) => entry.id === profile.id) && <SettingRow label={t('This source ID already exists')} icon="alert-circle-outline"
                  description={t('Saving replaces this configuration. Changing requests or scripts clears previous private headers and secrets.')} />}
              </SettingsGroup>)}
              <SettingsGroup>
                <SettingRow label={t('Save reviewed scraping sources')} icon="checkmark-circle-outline" disabled={!!busy}
                  onPress={() => void run('save', save)} />
              </SettingsGroup>
            </> : <>
              <SettingsGroup title={t(editor.editing ? 'Scraper JSON' : 'HTTPS URL or scraper JSON')}
                description={t('Headers and local secrets are stored separately and are excluded from exports and recently deleted items. Normal TLS validation stays enabled.')}>
                <TextInput style={[settingsStyles.groupedTextInput, styles.editor]} accessibilityLabel={t('Scraper JSON')}
                  multiline maxLength={CONFIG_LIMIT + 1} editable={!busy} value={editor.text} autoCapitalize="none" autoCorrect={false} spellCheck={false}
                  importantForAutofill="no" autoComplete="off" placeholder={editor.editing ? undefined : 'https://…  /  { … }'}
                  placeholderTextColor={theme.textMuted} onChangeText={(text) => change({ text, editing: editor.editing })} />
                <SettingRow label={t('Preview configuration')} icon="eye-outline" disabled={!!busy || !editor.text.trim()} onPress={() => void run('request', preview)} />
              </SettingsGroup>
              {!editor.editing && <SettingsGroup>
                <SettingRow label={t('Choose configuration file')} icon="folder-open-outline" disabled={!!busy} onPress={() => void run('request', chooseFile)} />
                {!editor.text && <SettingRow label={t('Show a configuration example')} icon="code-slash-outline" disabled={!!busy} onPress={() => change({ text: EXAMPLE })} />}
              </SettingsGroup>}
              {busy === 'request' && <SettingsGroup><SettingRow label={t('Cancel request')} icon="close-circle-outline" onPress={close} /></SettingsGroup>}
            </>}
          </ScrollView>
        </View>
      </SettingsSafeArea>
    </Modal>}
  </>;
}

const styles = themed((colors) => ({
  editor: { minHeight: 200, maxHeight: 360, textAlignVertical: 'top', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 14, lineHeight: 21, padding: spacing.lg },
  error: { color: colors.danger },
}));
