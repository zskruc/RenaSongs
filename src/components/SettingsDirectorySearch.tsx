import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, Pressable, Text, View, type TextInput } from 'react-native';
import Animated from 'react-native-reanimated';
import Icon from '@/components/Icon';
import { Message } from '@/components/Message';
import { SettingsGroup, SettingsListItem, SettingsPanel, settingsStyles } from '@/components/SettingsUI';
import { GlassTextInput } from '@/components/glass';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { useT } from '@/i18n';
import { listPerf } from '@/lib/listPerf';
import { hashKey } from '@/lib/localLibrary';
import { createSettingsSearchHistory, searchSettings, type SettingsSearchEntry } from '@/lib/settingsSearch';
import { withSettingsSearchAliases } from '@/lib/settingsSearchExtras';
import { SETTINGS_SEARCH_ENTRIES } from '@/lib/settingsSearchEntries';
import { getItem, setItemStrict } from '@/lib/storage';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import { fontSize, spacing, themed, useTheme } from '@/theme';

const entries = SETTINGS_SEARCH_ENTRIES.map(withSettingsSearchAliases);
const byId = new Map(entries.flatMap((entry) => [entry.id, ...(entry.legacyIds ?? [])].map((id) => [id, entry] as const)));
const history = createSettingsSearchHistory({ read: getItem, write: setItemStrict }, new Set(byId.keys()));

export default function SettingsDirectorySearch({ autoFocus, renderDirectory }: {
  autoFocus?: boolean;
  renderDirectory: (recent: ReactNode) => ReactNode;
}) {
  const colors = useTheme(), t = useT(), client = useQueryClient();
  const dockScroll = useLiquidDockScrollHandler(), bottom = useScreenBottomPadding();
  const hasServerAccount = useAuthStore((state) => !!state.auth);
  const scope = useAuthStore(profileScopeId);
  const storageKey = `resonus.settingsSearchRecent.${hashKey(scope)}`;
  const input = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const searching = !!query.trim();
  const showRecent = !searching && (focused || !!autoFocus);
  const recent = useQuery({
    queryKey: ['settingsSearchRecent', scope],
    queryFn: () => history.load(storageKey),
    enabled: showRecent,
  });
  const eligible = useMemo(() => entries.filter((entry) => hasServerAccount || entry.route !== '/settings/account'), [hasServerAccount]);
  const results = useMemo(() => searching ? searchSettings(eligible, query) : [], [eligible, query, searching]);
  const recentEntries = [...new Set((recent.data ?? []).flatMap((id) => {
    const entry = byId.get(id);
    return entry && eligible.includes(entry) ? [entry] : [];
  }))];

  function saveHistory(operation: Promise<void>) {
    void operation.then(() => client.invalidateQueries({ queryKey: ['settingsSearchRecent', scope] }))
      .catch(() => { if (profileScopeId() === scope) useToast.getState().show(t('Could not save settings search history')); });
  }

  function row(entry: SettingsSearchEntry) {
    const title = t(entry.title);
    const sections = entry.breadcrumbs ?? [entry.section];
    const parents = sections.at(-1) === entry.title ? sections.slice(0, -1) : sections;
    const path = parents.map((segment) => t(segment)).join(' › ');
    return <Pressable
      key={entry.id}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={path || undefined}
      onPress={(event) => {
        Keyboard.dismiss();
        saveHistory(history.add(storageKey, entry.id));
        router.push({ pathname: entry.route, params: entry.anchor ? {
          setting: entry.anchor, settingVisit: String(event.timeStamp),
        } : undefined });
      }}
      style={({ pressed }) => [settingsStyles.row, settingsStyles.groupedRow, pressed && settingsStyles.pressedRow]}
    >
      <View style={settingsStyles.rowLabelBox}>
        <Text style={settingsStyles.rowLabel}>{title}</Text>
        {path ? <Text style={settingsStyles.rowDescription}>{path}</Text> : null}
      </View>
      <Icon name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>;
  }

  const recentBlock = !showRecent ? null : recent.isPending ? <ActivityIndicator color={colors.accent} />
    : recent.isError ? <Message text={t('Could not load settings search history')} onRetry={() => recent.refetch()} />
      : recentEntries.length ? <View style={styles.recent}>
        <View style={styles.recentHeader}>
          <Text accessibilityRole="header" style={styles.section}>{t('Recent settings')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Clear recent settings')}
            onPress={() => saveHistory(history.clear(storageKey))} style={styles.action}>
            <Text style={styles.actionText}>{t('Clear')}</Text>
          </Pressable>
        </View>
        <SettingsGroup compact>{recentEntries.map(row)}</SettingsGroup>
      </View> : null;

  return <>
    <View style={styles.searchBar}>
      <SettingsPanel style={styles.inputBox}>
        <Icon name="search" size={18} color={colors.textSecondary} />
        <GlassTextInput ref={input} autoFocus={autoFocus} value={query} onChangeText={setQuery} style={styles.input}
          accessibilityLabel={t('Search settings')}
          placeholder={autoFocus ? t('Search settings, English or pinyin') : t('Search settings')} placeholderTextColor={colors.textSecondary}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
        {query ? <Pressable accessibilityRole="button" accessibilityLabel={t('Clear')} style={styles.clear}
          onPress={() => { setQuery(''); input.current?.focus(); }}>
          <Icon name="close-circle" size={18} color={colors.textSecondary} />
        </Pressable> : null}
      </SettingsPanel>
      {focused || query ? <Pressable accessibilityRole="button" style={styles.action} onPress={() => {
        setQuery('');
        setFocused(false);
        Keyboard.dismiss();
      }}>
        <Text style={styles.actionText}>{t('Cancel')}</Text>
      </Pressable> : null}
    </View>
    {searching ? <Animated.FlatList {...listPerf} onScroll={dockScroll} scrollEventThrottle={16} data={results}
      keyExtractor={(entry) => entry.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.results, { paddingBottom: bottom }]}
      ListEmptyComponent={<Message text={t('No results')} />}
      renderItem={({ item, index }) => <SettingsListItem first={index === 0} last={index === results.length - 1}>
        {row(item)}
      </SettingsListItem>} /> : renderDirectory(recentBlock)}
  </>;
}

const styles = themed((colors) => ({
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  inputBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 46, paddingLeft: spacing.md },
  input: { flex: 1, minWidth: 0, minHeight: 46, color: colors.text, fontSize: fontSize.md, paddingVertical: 6, paddingRight: spacing.md },
  clear: { minHeight: 46, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  actionText: { color: colors.accent, fontSize: fontSize.sm, fontWeight: '500' },
  results: { paddingHorizontal: spacing.lg },
  recent: { marginBottom: spacing.sm },
  recentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: spacing.xs },
  section: { flexShrink: 1, color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '500' },
}));
