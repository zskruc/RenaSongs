import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { Dialog } from '@/components/Dialog';
import { DockScrollView } from '@/components/DockScrollView';
import { GlassPressable, GlassSwitch, GlassTextInput } from '@/components/glass';
import Icon from '@/components/Icon';
import { SettingRow, SettingsGroup, SettingsPage, SettingsSafeArea, settingsStyles, SwitchList } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { type CommentServer, validateCommentServer } from '@/lib/songComments';
import { currentSong, usePlayerStore } from '@/store/player';
import {
  canShowComments, clearCommentModeration, hydrateComments, probeComments, saveCommentServers, useSongComments,
} from '@/store/songComments';
import { useToast } from '@/store/toast';
import { colors, spacing, themed, useTheme } from '@/theme';

type Header = { id: string; key: string; value: string };
type Draft = Omit<CommentServer, 'headers'> & { headers: Header[] };

function fields(server: CommentServer): Draft {
  return { ...server, headers: Object.entries(server.headers ?? {}).map(([key, value]) => ({ id: randomUUID(), key, value })) };
}

function candidate(draft: Draft, fallback: string): CommentServer | undefined {
  const keys = new Set(draft.authorization ? ['authorization'] : []);
  const pairs: [string, string][] = [];
  for (const header of draft.headers) {
    const key = header.key.trim();
    if (!key && !header.value) continue;
    if (!key || !header.value.trim() || keys.has(key.toLowerCase())) return;
    keys.add(key.toLowerCase());
    pairs.push([key, header.value]);
  }
  // The URL may carry a token. Never make it the display name or parse and
  // reserialize a signed query. Authorization is the complete header value.
  const name = draft.name.trim();
  if (name && (/https?:\/\//i.test(name) || name === draft.url.trim())) return;
  const server: CommentServer = {
    id: draft.id, name: name || fallback, url: draft.url.trim(), enabled: draft.enabled,
    ...(draft.authorization ? { authorization: draft.authorization } : {}),
    ...(pairs.length ? { headers: Object.fromEntries(pairs) } : {}),
  };
  return validateCommentServer(server) ? server : undefined;
}

function Input({ label, value, placeholder, onChange, secure, disabled }: {
  label: string; value: string; placeholder?: string; onChange: (value: string) => void; secure?: boolean; disabled: boolean;
}) {
  const t = useT();
  const [shown, show] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') show(false); });
    return () => subscription.remove();
  }, [shown]);
  return <View style={styles.field}>
    <Text style={settingsStyles.rowLabel}>{label}</Text>
    <View style={[settingsStyles.groupedInputBox, styles.inputLine]}>
      <GlassTextInput accessibilityLabel={label} style={[settingsStyles.groupedTextInput, styles.input]}
        autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" spellCheck={false}
        secureTextEntry={!!secure && !shown} editable={!disabled} value={value}
        placeholder={placeholder} placeholderTextColor={colors.textMuted} onChangeText={onChange} />
      {secure && <GlassPressable accessibilityRole="button"
        accessibilityLabel={shown ? t('Hide {field}', { field: label }) : t('Show {field}', { field: label })}
        onPress={() => show(!shown)} style={styles.action}>
        <Icon name={shown ? 'eye-off-outline' : 'eye-outline'} size={21} color={colors.accent} />
      </GlassPressable>}
    </View>
  </View>;
}

function authority(url: string) {
  return /^https?:\/\/[^/?#]+/i.exec(url.trim())?.[0].toLowerCase();
}

function Editor({ original, fallback, editing, pending, close, save, remove }: {
  original: CommentServer; fallback: string; editing: boolean; pending: boolean;
  close: () => void; save: (server: CommentServer) => Promise<boolean>; remove: () => Promise<boolean>;
}) {
  useTheme();
  const t = useT();
  const song = usePlayerStore(currentSong);
  const [draft, setDraft] = useState(() => fields(original));
  const [advanced, setAdvanced] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [approvedHost, approve] = useState<string>();
  const [test, setTest] = useState<{ draft: Draft; song: typeof song; result: 'busy' | 'failed' | number }>();
  const probe = useRef(0);
  useEffect(() => () => { probe.current++; }, []);
  const server = candidate(draft, fallback);
  const result = test && test.song === song && test.draft === draft ? test.result : undefined;
  const destination = authority(draft.url);
  // A pasted replacement address must not inherit hidden credentials for
  // a different host without an explicit decision in the editor.
  const reuse = !!destination && destination !== authority(original.url) && (
    !!original.authorization && draft.authorization === original.authorization
    || draft.headers.some((row) => row.value && Object.values(original.headers ?? {}).includes(row.value))
  );
  const canSubmit = !!server && (!reuse || approvedHost === destination);
  const playable = canShowComments(song);
  function patch(changes: Partial<Draft>) {
    probe.current++;
    if (changes.url !== undefined && authority(changes.url) !== destination) approve(undefined);
    setDraft((old) => ({ ...old, ...changes }));
    setTest(undefined);
    setSaveError(false);
  }
  function changeHeader(id: string, changes: Partial<Header>) {
    patch({ headers: draft.headers.map((h) => h.id === id ? { ...h, ...changes } : h) });
  }
  async function check() {
    if (!server || !canSubmit || !song || !playable || result === 'busy' || pending) return;
    const request = ++probe.current;
    setTest({ draft, song, result: 'busy' });
    try {
      const count = await probeComments({ ...server, enabled: true }, song);
      if (request === probe.current) setTest({ draft, song, result: count });
    } catch {
      if (request === probe.current) setTest({ draft, song, result: 'failed' });
    }
  }
  async function submit(deletion: boolean) {
    if (pending || (!canSubmit && !deletion)) return;
    setDeleting(false);
    probe.current++;
    setTest(undefined);
    if (await (deletion ? remove() : server && save(server))) close();
    else setSaveError(true);
  }
  const credentials = draft.authorization || draft.headers.length;
  const subtitle = !playable || !song ? t('Play a song first to test this service.')
    : result === 'failed' ? t('Test failed. Check the address and credentials.')
    : result === 'busy' ? t('Testing…')
    : result === 0 ? t('Connected. No comments found for this song.')
    : result !== undefined ? t('Connected. Comments found: {n}', { n: result })
    : song.title;
  return <Modal animationType="slide" onRequestClose={() => { if (!pending) close(); }}>
    <SettingsSafeArea>
      <View style={settingsStyles.pane}>
        <View style={[settingsStyles.header, settingsStyles.groupedHeader]}>
          <GlassPressable accessibilityRole="button" accessibilityLabel={t('Cancel')} style={[settingsStyles.roundBack, styles.action]}
            disabled={pending} onPress={close}>
            <Icon name="close" size={22} color={colors.accent} />
          </GlassPressable>
          <Text style={settingsStyles.headerTitle} accessibilityRole="header">
            {editing ? t('Edit comment service') : t('Add comment service')}
          </Text>
          <GlassPressable accessibilityRole="button" accessibilityLabel={t('Save')} style={[settingsStyles.roundBack, styles.action]}
            disabled={pending || !canSubmit} onPress={() => void submit(false)}>
            <Icon name="checkmark" size={22} color={pending || !canSubmit ? colors.textMuted : colors.accent} />
          </GlassPressable>
        </View>
        {saveError && <Text accessibilityRole="alert" style={styles.error}>{t('Could not save comment settings. Please try again.')}</Text>}
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={settingsStyles.content}>
          <SettingsGroup description={t('Paste the complete Primuse-compatible URL, including any query parameters. Use only a service you trust.')}>
            <Input label={t('Service URL')} placeholder="https://…/primuse/comments" value={draft.url}
              secure disabled={pending} onChange={(url) => patch({ url })} />
            <Input label={t('Name (optional)')} value={draft.name} placeholder={fallback}
              disabled={pending} onChange={(name) => patch({ name })} />
            <SwitchList options={[{ label: t('Enabled'), value: draft.enabled, disabled: pending,
              onChange: (enabled) => patch({ enabled }) }]} />
          </SettingsGroup>
          <SettingsGroup>
            <SettingRow label={t('Authorization & headers')} icon="lock-closed-outline"
              expanded={advanced} onPress={() => setAdvanced(!advanced)} right={credentials ? t('Configured') : t('Optional')} />
            {reuse && <SwitchList options={[{
              label: t('Use saved credentials on the new host'),
              description: t('The address changed. Confirm you trust this host or remove the saved credentials.'),
              value: approvedHost === destination, disabled: pending,
              onChange: (enabled) => approve(enabled ? destination : undefined),
            }]} />}
            {advanced && <>
              <Input label="Authorization" value={draft.authorization ?? ''} placeholder={t('Complete header value')}
                secure disabled={pending} onChange={(authorization) => patch({ authorization })} />
              {draft.headers.map((row, i) => <View key={row.id}>
                <Input label={t('Header name')} value={row.key} disabled={pending}
                  onChange={(key) => changeHeader(row.id, { key })} />
                <Input label={t('Header value')} value={row.value} secure disabled={pending}
                  onChange={(value) => changeHeader(row.id, { value })} />
                <SettingRow label={t('Remove header {n}', { n: i + 1 })} icon="remove-circle-outline" destructive
                  disabled={pending} onPress={() => patch({ headers: draft.headers.filter((h) => h.id !== row.id) })} />
              </View>)}
              <SettingRow label={t('Add custom header')} icon="add-circle-outline" disabled={pending}
                onPress={() => patch({ headers: [...draft.headers, { id: randomUUID(), key: '', value: '' }] })} />
            </>}
          </SettingsGroup>
          {!server && !!draft.url.trim() && <Text style={styles.error} accessibilityRole="alert">
            {t('Check the URL, service name and headers. Each header needs a unique name and a value.')}
          </Text>}
          <SettingsGroup description={t('Testing sends the current song’s details and the credentials above to this service. Saving does not run a test.')}>
            <SettingRow label={t('Test with current song')} icon="pulse-outline" description={subtitle}
              disabled={!canSubmit || !playable || result === 'busy' || pending} onPress={() => void check()} />
          </SettingsGroup>
          {editing && <SettingsGroup>
            <SettingRow label={t('Delete comment service')} icon="trash-outline" destructive disabled={pending} onPress={() => setDeleting(true)} />
          </SettingsGroup>}
        </ScrollView>
      </View>
    </SettingsSafeArea>
    <Dialog visible={deleting} title={t('Delete this comment service?')} confirmLabel={t('Delete')} destructive
      onCancel={() => setDeleting(false)} onConfirm={() => void submit(true)} />
  </Modal>;
}

// Discard the editor and all unconfirmed actions on account changes. Only
// use the store generation as a React key, never the private profile URL.
export default function CommentSettings() {
  const generation = useSongComments((s) => s.revision);
  return <Services key={generation} />;
}

function Services() {
  useTheme();
  const t = useT();
  const toast = useToast((s) => s.show);
  const servers = useSongComments((s) => s.servers);
  const hydrated = useSongComments((s) => s.hydrated);
  const error = useSongComments((s) => s.error);
  const hidden = useSongComments((s) => s.hidden.length);
  const blocked = useSongComments((s) => s.blocked.length);
  const [editing, edit] = useState<CommentServer>();
  const [pending, setPending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const locked = useRef(false);
  const ready = hydrated && !error;
  const first = servers.find((server) => server.enabled);
  const index = servers.findIndex((s) => s.id === editing?.id);
  function hydrate() { void hydrateComments().catch(() => {}); }
  useEffect(hydrate, []);

  async function update(job: () => Promise<void>, inEditor = false) {
    if (!ready || locked.current) return false;
    locked.current = true;
    setPending(true);
    try {
      await job();
      return true;
    } catch {
      if (!inEditor) toast(t('Could not save comment settings. Please try again.'));
      return false;
    } finally { locked.current = false; setPending(false); }
  }
  function move(from: number, to: number) {
    if (to < 0 || to >= servers.length) return;
    const next = servers.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    void update(() => saveCommentServers(next));
  }
  function fallback(n: number) { return t('Comment service {n}', { n }); }
  let number = servers.length + 1;
  while (servers.some((s) => s.name === fallback(number))) number++;

  return <SettingsPage title={t('Comment services')}>
    <DockScrollView contentContainerStyle={settingsStyles.content}>
      {!ready ? <SettingsGroup>
        <SettingRow label={error ? t('Could not load comment settings. Tap to retry.') : t('Loading…')}
          icon="refresh-outline" disabled={!error} onPress={hydrate} />
      </SettingsGroup> : <>
        {servers.length > 0 && <SettingsGroup title={t('Service priority')}>
          {servers.map((server, i) => {
            const name = server.name || fallback(i + 1);
            return <View key={server.id} style={[settingsStyles.row, settingsStyles.groupedRow, styles.serviceRow]}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Edit {name}', { name })} disabled={pending}
                onPress={() => edit(server)} style={styles.name}>
                <View style={styles.serviceDetails}>
                  <Text style={[settingsStyles.rowLabel, !server.enabled && styles.inactive]} numberOfLines={2}>{name}</Text>
                  <Text style={settingsStyles.rowDescription}>{!server.enabled ? t('Disabled')
                    : first === server ? t('Default') : t('Priority {n}', { n: i + 1 })}</Text>
                </View>
                {servers.length === 1 && <Icon name="create-outline" size={19} color={colors.accent} />}
              </Pressable>
              {servers.length > 1 && <View style={styles.steps}>
                <GlassPressable style={styles.action} disabled={!i || pending} accessibilityRole="button"
                  accessibilityLabel={t('Move {name} up', { name })} onPress={() => move(i, i - 1)}>
                  <Icon name="chevron-up" size={19} color={!i || pending ? colors.textMuted : colors.accent} />
                </GlassPressable>
                <GlassPressable style={styles.action} disabled={i === servers.length - 1 || pending} accessibilityRole="button"
                  accessibilityLabel={t('Move {name} down', { name })} onPress={() => move(i, i + 1)}>
                  <Icon name="chevron-down" size={19} color={i === servers.length - 1 || pending ? colors.textMuted : colors.accent} />
                </GlassPressable>
              </View>}
              <GlassSwitch value={server.enabled} accessibilityLabel={name} disabled={pending}
                trackColor={{ false: colors.control, true: colors.accent }} thumbColor={colors.knob}
                onValueChange={(enabled) => void update(() => saveCommentServers(servers.map((s) => s.id === server.id ? { ...s, enabled } : s)))} />
            </View>;
          })}
        </SettingsGroup>}
        <SettingsGroup description={t('Enabled services are tried from top to bottom. Tap a name to edit or test it.')}>
          <SettingRow label={t('Add comment service')} icon="add-circle-outline" disabled={pending}
            onPress={() => edit({ id: randomUUID(), enabled: true, name: '', url: '' })} />
        </SettingsGroup>
        <SettingsGroup title={t('Local comment filters')}>
          <SettingRow label={t('Hidden comments')} icon="eye-off-outline" right={String(hidden)} />
          <SettingRow label={t('Blocked authors')} icon="person-remove-outline" right={String(blocked)} />
          {(hidden > 0 || blocked > 0) && <SettingRow label={t('Clear comment filters')} destructive icon="trash-outline"
            onPress={() => setClearing(true)} disabled={pending} />}
        </SettingsGroup>
      </>}
    </DockScrollView>
    {editing && ready && <Editor key={editing.id} original={editing} editing={index >= 0}
      fallback={fallback(index < 0 ? number : index + 1)} close={() => edit(undefined)} pending={pending}
      save={(server) => update(() => saveCommentServers(index < 0 ? [...servers, server]
        : servers.map((s) => s.id === server.id ? server : s)), true)}
      remove={() => update(() => saveCommentServers(servers.filter((s) => s.id !== editing.id)), true)} />}
    <Dialog visible={clearing} title={t('Show all hidden comments and unblock all authors on this device?')}
      confirmLabel={t('Clear')} destructive onCancel={() => setClearing(false)}
      onConfirm={() => { setClearing(false); void update(clearCommentModeration); }} />
  </SettingsPage>;
}

const styles = themed((palette) => ({
  field: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  inputLine: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, minWidth: 0 },
  action: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  serviceRow: { gap: spacing.sm },
  name: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.md },
  serviceDetails: { flex: 1, minWidth: 0, gap: spacing.xs },
  steps: { flexDirection: 'row' },
  inactive: { color: palette.textSecondary },
  error: { color: palette.danger, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
}));
