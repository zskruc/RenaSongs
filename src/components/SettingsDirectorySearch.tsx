import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, Pressable, Text, View, type ScrollView, type TextInput } from 'react-native';
import Animated, { useAnimatedRef, useAnimatedStyle, useDerivedValue, useScrollOffset } from 'react-native-reanimated';
import { DockScrollView } from '@/components/DockScrollView';
import { BackChevron } from '@/components/BackChevron';
import { useScrollTopOnReselect } from '@/hooks/useScrollTopOnReselect';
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
import { SETTINGS_CATEGORY_PAGES, SETTINGS_HOME_GROUPS, SETTINGS_MAINTENANCE_GROUP } from '@/lib/settingsNavigation';
import { SETTINGS_SEARCH_ENTRIES } from '@/lib/settingsSearchEntries';
import { getItem, setItemStrict } from '@/lib/storage';
import { profileScopeId, useAuthStore } from '@/store/auth';
import { useToast } from '@/store/toast';
import { fontSize, spacing, themed, tracking, useTheme } from '@/theme';

const destinationIcons = new Map([
  ...Object.values(SETTINGS_CATEGORY_PAGES).flatMap((page) => page.groups),
  ...SETTINGS_HOME_GROUPS, SETTINGS_MAINTENANCE_GROUP,
].flatMap((group) => group.rows.map((row) => [row.route, row.icon as keyof typeof Icon.glyphMap] as const)));
const entries = SETTINGS_SEARCH_ENTRIES.map(withSettingsSearchAliases);
const byId = new Map(entries.flatMap((entry) => [entry.id, ...(entry.legacyIds ?? [])].map((id) => [id, entry] as const)));
const history = createSettingsSearchHistory({ read: getItem, write: setItemStrict }, new Set(byId.keys()));

export default function SettingsDirectorySearch({ autoFocus, asTab, renderDirectory }: {
  asTab?: boolean;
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
  // Keep the search field mounted through focus and query changes. The large
  // title travels with the list on the UI thread, then only the field stays.
  const directory = asTab !== undefined;
  const compact = searching || focused;
  const scrollRef = useAnimatedRef<ScrollView>();
  useScrollTopOnReselect(asTab ? 'options' : undefined, scrollRef);
  const offset = useScrollOffset(directory && !searching ? scrollRef : null);
  const [titleHeight, setTitleHeight] = useState(56);
  const [fieldHeight, setFieldHeight] = useState(52);
  useLayoutEffect(() => { if (searching) offset.set(0); }, [offset, searching]);
  // Fade before the toolbar clips any glyphs, even when a slow drag stops
  // halfway. Only transforms and opacity change while the list is moving.
  const progress = useDerivedValue(() =>
    compact ? 1 : Math.min(1, Math.max(0, offset.get() / titleHeight)));
  const floatingStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -titleHeight * progress.get() }],
  }));
  const titleStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - progress.get() / 0.34),
    transform: [{ translateY: titleHeight * Math.min(progress.get(), 0.34) * 0.5 }],
  }));
  const compactStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, (progress.get() - 0.18) / 0.32)),
  }));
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
      <View style={settingsStyles.iconSlot}>
        <Icon name={destinationIcons.get(entry.route) ?? 'options-outline'} size={23} color={colors.accent} />
      </View>
      <View style={settingsStyles.rowLabelBox}>
        <Text style={settingsStyles.rowLabel}>{title}</Text>
        {path ? <Text style={settingsStyles.rowDescription}>{path}</Text> : null}
      </View>
      <Icon name="chevron-forward" size={15} color={colors.textMuted} />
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
        <SettingsGroup compact iconInset>{recentEntries.map(row)}</SettingsGroup>
      </View> : null;

  const field = (
    <View style={styles.searchBar} onLayout={(e) => setFieldHeight(e.nativeEvent.layout.height)}>
      <SettingsPanel style={styles.inputBox}>
        <Icon name="search-outline" size={21} color={colors.textSecondary} />
        <GlassTextInput ref={input} autoFocus={autoFocus} value={query} onChangeText={setQuery} style={styles.input}
          accessibilityLabel={t('Search settings')}
          placeholder={autoFocus ? t('Search settings, English or pinyin') : t('Search settings')} placeholderTextColor={colors.textSecondary}
          onFocus={() => { setFocused(true); scrollRef.current?.scrollTo({ y: 0, animated: false }); }} onBlur={() => setFocused(false)}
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
  );
  return <>
    {directory && !asTab && <View style={styles.toolbar}>
      <BackChevron size={24} style={[settingsStyles.groupedHeaderSide, settingsStyles.roundBack]} />
      <Animated.Text accessible={false} importantForAccessibility="no" numberOfLines={1}
        style={[settingsStyles.headerTitle, compactStyle]}>{t('Settings')}</Animated.Text>
      <View style={settingsStyles.groupedHeaderSide} />
    </View>}
    <View style={styles.viewport}>
      {directory ? <Animated.View style={[styles.floating, { backgroundColor: settingsStyles.safe.backgroundColor }, floatingStyle]}>
        <View style={styles.titleSlot} onLayout={(event) => setTitleHeight(event.nativeEvent.layout.height)}>
          <Animated.Text accessibilityRole="header" style={[styles.title, titleStyle]}>{t('Settings')}</Animated.Text>
        </View>
        {field}
      </Animated.View> : field}
      {/* Filtering can promote a clipped Android cell to the first row. Keep
          FlatList virtualization, but don't detach the cells again natively. */}
      {searching ? <Animated.FlatList {...listPerf} removeClippedSubviews={false} onScroll={dockScroll} scrollEventThrottle={16} data={results}
        keyExtractor={(entry, index) => index === 0 ? 'first:' + entry.id : entry.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.results, { paddingTop: directory ? fieldHeight : 0, paddingBottom: bottom }]}
        ListEmptyComponent={<Message text={t('No results')} />}
        renderItem={({ item, index }) => <SettingsListItem iconInset first={index === 0} last={index === results.length - 1}>
          {row(item)}
        </SettingsListItem>} /> : (
          <DockScrollView ref={scrollRef}
            contentContainerStyle={[settingsStyles.content, directory && { paddingTop: (focused ? 0 : titleHeight) + fieldHeight }]}
            keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {renderDirectory(recentBlock)}
          </DockScrollView>
        )}
    </View>
  </>;
}

const styles = themed((colors) => ({
  toolbar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingTop: 6, paddingBottom: 4 },
  viewport: { flex: 1, overflow: 'hidden' },
  floating: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1 },
  titleSlot: { paddingHorizontal: spacing.lg, paddingTop: 2, paddingBottom: 12 },
  title: { color: colors.text, fontSize: 33, lineHeight: 42, fontWeight: '700', letterSpacing: tracking.title },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  inputBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, borderRadius: 22, paddingLeft: 14, backgroundColor: colors.surfaceHighlight },
  input: { flex: 1, minWidth: 0, minHeight: 44, color: colors.text, fontSize: fontSize.md, paddingVertical: 6, paddingRight: spacing.md },
  clear: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  action: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center' },
  actionText: { color: colors.accent, fontSize: fontSize.sm, fontWeight: '500' },
  results: { paddingHorizontal: spacing.lg },
  recent: { marginBottom: spacing.sm },
  recentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  section: { flexShrink: 1, color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '500' },
}));
