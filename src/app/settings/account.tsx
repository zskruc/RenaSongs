import { useIsFocused } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { SubsonicAuth } from '@/api/backend';
import { getOwnAccount, updateOwnAccount } from '@/api/navidrome';
import { DockScrollView } from '@/components/DockScrollView';
import { GlassPressable, GlassTextInput } from '@/components/glass';
import Icon from '@/components/Icon';
import { Field, SettingRow, SettingsGroup, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useT } from '@/i18n';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import { colors, spacing, themed, useTheme } from '@/theme';

type PasswordMode = 'change' | 'save';
type AccountDetails = { name: string; email: string };
const emptyPasswords = { current: '', next: '', repeat: '' };

export default function AccountScreen() {
  const auth = useAuthStore((state) => state.auth);
  const t = useT();
  return <SettingsPage title={t('Server account')}>
    {auth ? <AccountFields key={profileScopeId()} auth={auth} /> : null}
  </SettingsPage>;
}

function AccountFields({ auth }: { auth: SubsonicAuth }) {
  useTheme();
  const t = useT();
  const focused = useIsFocused();
  const offline = useAuthStore((state) => state.offline);
  const scope = profileScopeId();
  const [mode, setMode] = useState<PasswordMode | null>(null);
  const [passwords, setPasswords] = useState(emptyPasswords);
  const [profileDraft, setProfileDraft] = useState<(AccountDetails & { initial: AccountDetails }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [profileError, setProfileError] = useState('');
  const pending = useRef(false);
  const nativePassword = auth.serverType === 'navidrome' && !auth.apiKey && (auth.ndPassword ?? auth.password);
  const account = useQuery({
    queryKey: ['server-account', scope, auth.serverUrl, auth.credentialVersion],
    queryFn: () => getOwnAccount(auth),
    enabled: focused && !offline && !!nativePassword,
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (focused) return;
    setMode(null);
    setPasswords(emptyPasswords);
    setProfileDraft(null);
    setError('');
    setProfileError('');
  }, [focused]);

  const valid = !!passwords.next && (mode === 'save' || !!passwords.current && !offline
    && passwords.next === passwords.repeat && passwords.next !== passwords.current);
  const draftName = profileDraft?.name.trim();
  const draftEmail = profileDraft?.email.trim();
  const changedName = !!profileDraft && draftName !== profileDraft.initial.name;
  const changedEmail = !!profileDraft && draftEmail !== profileDraft.initial.email;
  const profileReady = (!changedName || !!draftName) && (changedName || changedEmail);

  function chooseMode(next: PasswordMode | null) {
    setMode(next);
    setPasswords(emptyPasswords);
    setError('');
  }

  async function submitPassword() {
    if (!mode || !valid || pending.current || useAuthStore.getState().auth !== auth) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const state = useAuthStore.getState();
      if (mode === 'change') await state.changePassword(passwords.current, passwords.next);
      else await state.savePassword(passwords.next);
      if (profileScopeId() === scope) useToast.getState().show(t('Password updated'));
      chooseMode(null);
    } catch (cause) {
      if (profileScopeId() === scope) setError(cause instanceof Error ? cause.message : t("Couldn't change the password"));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function submitProfile() {
    if (!profileReady || !nativePassword || offline || pending.current) return;
    const checkOwner = () => {
      const state = useAuthStore.getState();
      if (state.auth !== auth || state.offline) throw new Error(t('The active profile changed.'));
    };
    pending.current = true;
    setBusy(true);
    setProfileError('');
    try {
      checkOwner();
      await updateOwnAccount(auth, nativePassword, {
        ...(changedName ? { name: draftName } : {}),
        ...(changedEmail ? { email: draftEmail } : {}),
      }, checkOwner);
      checkOwner();
      setProfileDraft(null);
      void account.refetch();
      useToast.getState().show(t('Saved'));
    } catch (cause) {
      if (profileScopeId() === scope) setProfileError(cause instanceof Error ? cause.message : t("Couldn't save account details"));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <DockScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={settingsStyles.content}>
    <SettingsGroup>
      <Field label={t('Username')} value={auth.username} />
      <Field label={t('Signs in with')} value={auth.apiKey ? t('API key') : auth.jfToken ? t('Session') : t('Password')} />
    </SettingsGroup>

    {nativePassword && !offline ? <SettingsGroup title={t('Account details')}>
      {profileDraft ? <>
        <AccountInput label={t('Name')} value={profileDraft.name} editable={!busy}
          onChange={(name) => setProfileDraft({ ...profileDraft, name })} />
        <AccountInput label={t('Email')} value={profileDraft.email} editable={!busy}
          email onChange={(email) => setProfileDraft({ ...profileDraft, email })} />
        <SettingRow label={t('Save')} disabled={busy || !profileReady} onPress={() => void submitProfile()} />
        <SettingRow label={t('Cancel')} disabled={busy} onPress={() => { setProfileDraft(null); setProfileError(''); }} />
      </> : account.data ? <>
        <Field label={t('Name')} value={account.data.name || t('None')} />
        <Field label={t('Email')} value={account.data.email || t('None')} />
        <SettingRow label={t('Edit account details')} disabled={busy}
          onPress={() => { if (account.data) setProfileDraft({ ...account.data, initial: account.data }); }} />
      </> : account.isError ? <SettingRow label={t('Retry')}
        description={account.error.message} onPress={() => void account.refetch()} />
        : <SettingRow label={t('Loading…')} />}
      {profileError ? <Text accessibilityLiveRegion="polite" style={styles.error}>{profileError}</Text> : null}
    </SettingsGroup> : null}

    {!auth.apiKey ? <SettingsGroup title={t('Password')}>
      {mode ? <>
        {mode === 'change' ? <AccountInput label={t('Current password')} value={passwords.current}
          editable={!busy} secure onChange={(current) => setPasswords({ ...passwords, current })} /> : null}
        <AccountInput label={t('New password')} value={passwords.next} editable={!busy} secure
          onChange={(next) => setPasswords({ ...passwords, next })} />
        {mode === 'change' ? <AccountInput label={t('Repeat the new password')} value={passwords.repeat}
          editable={!busy} secure onChange={(repeat) => setPasswords({ ...passwords, repeat })} /> : null}
        {error || mode === 'change' && passwords.repeat && passwords.repeat !== passwords.next ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error || t("The new passwords don't match")}
          </Text>
        ) : null}
        <SettingRow label={busy ? t('Saving…') : mode === 'change' ? t('Change password') : t('Save password on this device')}
          disabled={!valid || busy} onPress={() => void submitPassword()} />
        <SettingRow label={t('Cancel')} disabled={busy} onPress={() => chooseMode(null)} />
      </> : <>
        <SettingRow label={t('Change password')} disabled={offline || busy}
          description={offline ? t('Go online to change your server password.') : undefined}
          onPress={() => chooseMode('change')} />
        <SettingRow label={t('Save password on this device')} disabled={busy}
          description={t('Use a password you already changed on the server.')} onPress={() => chooseMode('save')} />
      </>}
    </SettingsGroup> : null}
  </DockScrollView>;
}

function AccountInput({ label, value, onChange, editable, secure, email }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  editable: boolean;
  secure?: boolean;
  email?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const t = useT();
  return <View style={styles.field}>
    <Text style={settingsStyles.rowLabel}>{label}</Text>
    <View style={[settingsStyles.groupedInputBox, styles.inputRow]}>
      <GlassTextInput accessibilityLabel={label} style={[settingsStyles.groupedTextInput, styles.input]} value={value}
        onChangeText={onChange} editable={editable} autoCorrect={false} autoCapitalize="none"
        secureTextEntry={secure && !shown} keyboardType={email ? 'email-address' : 'default'}
        maxLength={secure ? 256 : email ? 254 : 120} />
      {secure ? <GlassPressable accessibilityRole="button" accessibilityLabel={t(shown ? 'Hide password' : 'Show password')}
        onPress={() => setShown((value) => !value)} style={styles.reveal}>
        <Icon name={shown ? 'eye-off-outline' : 'eye-outline'} size={21} color={colors.textSecondary} />
      </GlassPressable> : null}
    </View>
  </View>;
}

const styles = themed((palette) => ({
  field: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, minWidth: 0 },
  reveal: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  error: { color: palette.danger, padding: spacing.lg },
}));
