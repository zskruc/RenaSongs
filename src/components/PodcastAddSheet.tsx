/** Sheet to subscribe to a podcast: search the iTunes directory, or paste a feed. */
import { GlassPressable } from '@/components/glass';
import { MenuGlassCardFrame, MenuGlassCardHeader } from '@/components/MenuGlassCard';
import Icon from '@/components/Icon';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { search as searchPodcasts, subscribe, type PodcastSearchResult } from '@/api/podcasts';
import { Cover } from '@/components/Cover';
import { Message } from '@/components/Message';
import { useDebounce } from '@/hooks/useDebounce';
import { useT } from '@/i18n';
import { usePopupMorphPresence } from '@/hooks/usePopupMorphPresence';
import { listPerf } from '@/lib/listPerf';
import { colors, fontSize, radius, spacing, themed } from '@/theme';

interface Props {
  visible: boolean;
  /** Feed URLs already subscribed to, which the results mark as taken. */
  subscribed: string[];
  onCancel: () => void;
  onSubscribed: () => void;
}

export function PodcastAddSheet({ visible, subscribed, onCancel, onSubscribed }: Props) {
  const t = useT();
  const popup = usePopupMorphPresence(visible);
  const cancel = () => popup.close(onCancel);
  const [term, setTerm] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const debounced = useDebounce(term, 400);

  useEffect(() => {
    if (visible) {
      setTerm('');
      setFeedUrl('');
      setError(null);
      setBusy(null);
    }
  }, [visible]);

  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['podcastSearch', debounced],
    queryFn: () => searchPodcasts(debounced),
    enabled: visible && debounced.trim().length > 1,
    staleTime: 1000 * 60 * 10,
  });

  // Errors go on the sheet: a toast would be hidden under the modal.
  async function run(what: string, subscribeTo: string) {
    setBusy(what);
    setError(null);
    try {
      await subscribe(subscribeTo);
      popup.close(() => { onSubscribed(); onCancel(); });
    } catch {
      setError(t("Couldn't read that feed."));
    } finally {
      setBusy(null);
    }
  }

  const pasted = feedUrl.trim();
  const canPaste = pasted.length > 0 && busy === null;

  return (
    <Modal
      visible={popup.mounted}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      onShow={popup.animation.onModalShow}
      onRequestClose={cancel}
    >
      <KeyboardAvoidingView
        style={styles.modal}
        behavior={Platform.OS === 'ios' ? 'height' : undefined}
      >
        <MenuGlassCardFrame maxWidth={384} onClose={cancel} motion={popup.animation.motion}
          backdropStyle={popup.animation.backdropStyle} cardStyle={popup.animation.sheetStyle} onLayout={popup.animation.onSheetLayout}>
          <MenuGlassCardHeader title={t('Add podcast')} onClose={cancel} />
          {/* One bounded virtualized scroll includes both text fields, so a
              keyboard or a short window cannot hide the feed subscription. */}
          <FlatList
            {...listPerf}
            style={styles.scroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            data={debounced.trim().length > 1 && !isError ? (data ?? []) : []}
            keyExtractor={(item) => item.feedUrl}
            contentContainerStyle={styles.content}
            ListHeaderComponent={
              <View>
                <View style={styles.searchBar}>
                  <Icon name="search" size={18} color={colors.textMuted} />
                  <TextInput
                    style={styles.searchInput}
                    value={term}
                    onChangeText={setTerm}
                    placeholder={t('Search for a podcast')}
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                  />
                  {term ? (
                    <GlassPressable variant="subtle" hitSlop={8} onPress={() => setTerm('')}
                      accessibilityRole="button" accessibilityLabel={t('Clear')}>
                      <Icon name="close-circle" size={18} color={colors.textMuted} />
                    </GlassPressable>
                  ) : null}
                </View>
                {error ? <Text style={styles.error}>{error}</Text> : null}
              </View>
            }
            renderItem={({ item }: { item: PodcastSearchResult }) => {
              const taken = subscribed.includes(item.feedUrl);
              const working = busy === item.feedUrl;
              return (
                <Pressable
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                  disabled={taken || busy !== null}
                  onPress={() => void run(item.feedUrl, item.feedUrl)}
                >
                  <Cover uri={item.imageUrl} size={44} rounded placeholderIcon="headset-outline" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{item.title}</Text>
                    {item.author ? <Text style={styles.rowSub} numberOfLines={1}>{item.author}</Text> : null}
                  </View>
                  {working ? (
                    <ActivityIndicator color={colors.accent} />
                  ) : taken ? (
                    <Icon name="checkmark-circle" size={22} color={colors.accent} />
                  ) : (
                    <Icon name="add-circle-outline" size={22} color={colors.textSecondary} />
                  )}
                </Pressable>
              );
            }}
            ListEmptyComponent={debounced.trim().length > 1 ? (
              isFetching && !data ? <ActivityIndicator color={colors.accent} /> : isError ? (
                <Message text={t("Couldn't search for podcasts.")} onRetry={() => refetch()} />
              ) : (
                <Text style={styles.empty}>
                  {t('No podcast found for “{term}”. Try pasting the feed address below.', {
                    term: debounced.trim(),
                  })}
                </Text>
              )
            ) : (
              <Text style={styles.empty}>{t('Search for a show, or paste the address of a feed below.')}</Text>
            )}
            ListFooterComponent={
              <View>
                <View style={styles.pasteRow}>
                  <TextInput
                    style={styles.pasteInput}
                    value={feedUrl}
                    onChangeText={setFeedUrl}
                    placeholder="https://…"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    inputMode="url"
                  />
                  <GlassPressable variant="prominent" tint={colors.accent}
                    disabled={!canPaste}
                    onPress={() => void run(pasted, pasted)}
                    accessibilityRole="button"
                    accessibilityLabel={t('Subscribe')}
                    style={({ pressed }) => [styles.subscribe,
                      !canPaste && styles.subscribeOff, pressed && canPaste ? { opacity: 0.7 } : null]}
                  >
                    {busy === pasted ? <ActivityIndicator color={colors.onAccent} /> : (
                      <Text style={styles.subscribeText}>{t('Subscribe')}</Text>
                    )}
                  </GlassPressable>
                </View>
                <GlassPressable onPress={cancel} style={styles.cancel} accessibilityRole="button">
                  <Text style={styles.cancelText}>{t('Cancel')}</Text>
                </GlassPressable>
              </View>
            }
          />
        </MenuGlassCardFrame>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = themed((colors) => ({
  modal: { flex: 1 },
  scroll: { flexShrink: 1, minHeight: 0 },
  content: { paddingBottom: spacing.xs, gap: spacing.md },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(127,127,127,0.10)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, color: colors.text, fontSize: fontSize.md, padding: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rowTitle: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  rowSub: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 2 },
  empty: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    textAlign: 'center',
    paddingVertical: spacing.md,
  },
  error: { color: colors.danger, fontSize: fontSize.sm, marginTop: spacing.sm },
  pasteRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  pasteInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    backgroundColor: 'rgba(127,127,127,0.10)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.text,
    fontSize: fontSize.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  subscribe: {
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: colors.accent,
  },
  subscribeOff: { opacity: 0.4 },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm },
  cancelText: { color: colors.accent, fontSize: fontSize.md, fontWeight: '600' },
  subscribeText: { color: colors.onAccent, fontSize: fontSize.sm, fontWeight: '600' },
}));
