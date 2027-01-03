/**
 * Settings › Downloads › Cached songs: what the song cache holds (#180), last
 * played first, with what each takes and when it came in. A row plays from
 * there; the bin on a row drops that song, the one in the bar drops them all.
 */
import Animated from 'react-native-reanimated';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { GlassPressable } from '@/components/glass';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { COVER, markUnplayableOffline, songCoverUrl } from '@/api/data';
import { Cover } from '@/components/Cover';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import Icon from '@/components/Icon';
import { SettingsListItem, SettingsPage, settingsStyles } from '@/components/SettingsUI';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { songsLabel, useT } from '@/i18n';
import { formatBytes } from '@/lib/format';
import { listPerf } from '@/lib/listPerf';
import { captureLyricOwner } from '@/lib/lyricOwner';
import { useAuthStore } from '@/store/auth';
import type { CachedSong } from '@/lib/songCacheDb';
import { currentSong, usePlayerStore } from '@/store/player';
import { useSettings } from '@/store/settings';
import { cacheBytes, useSongCache } from '@/store/songCache';
import { useToast } from '@/store/toast';
import { colors, fontSize, spacing, themed, useTheme } from '@/theme';

function shortDate(at: number, lang: string): string {
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  try {
    return d.toLocaleDateString(lang, {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' as const }),
    });
  } catch {
    return d.toLocaleDateString();
  }
}

export default function CachedSongsScreen() {
  const dockScroll = useLiquidDockScrollHandler();
  useTheme();
  const t = useT();
  const toast = useToast((s) => s.show);
  const lang = useSettings((s) => s.language);
  const limitGb = useSettings((s) => s.songCacheLimitGb);
  const showListArtwork = useSettings((s) => s.showListArtwork);
  const bottomPad = useScreenBottomPadding();
  const entries = useSongCache((s) => s.entries);
  const playing = usePlayerStore(currentSong);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const [rows, setRows] = useState<CachedSong[] | null>(null);
  const auth = useAuthStore((s) => s.auth);
  const [confirmClear, setConfirmClear] = useState<{ current: () => boolean; entries: typeof entries }>();
  const canClear = !!auth && confirmClear?.entries === entries && confirmClear.current();

  // Read again whenever the cache changes under the screen: a song stored
  // while it is open, one evicted, one deleted from here.
  useEffect(() => {
    let active = true;
    void useSongCache
      .getState()
      .list()
      .then((list) => {
        if (active) setRows(list);
      });
    return () => {
      active = false;
    };
  }, [entries]);

  const list = (rows ?? []).filter((r) => entries[r.id]);
  const songs = markUnplayableOffline(list.map((r) => r.song));
  const used = cacheBytes(entries);

  return (
    <SettingsPage title={t('Cached songs')} headerAction={list.length > 0 ? (
      <GlassPressable
        style={styles.headerAction}
        accessibilityRole="button"
        accessibilityLabel={t('Clear song cache')}
        onPress={() => setConfirmClear({ current: captureLyricOwner(), entries })}
      >
        <Icon name="trash-outline" size={22} color={colors.textSecondary} />
      </GlassPressable>
    ) : undefined}>
      {rows && list.length === 0 ? (
        <View style={styles.center}>
          <EmptyState
            icon="musical-notes"
            title={t('Nothing cached yet')}
            subtitle={t('Songs you stream will show up here.')}
          />
        </View>
      ) : (
        <Animated.FlatList
          onScroll={dockScroll}
          scrollEventThrottle={16}
          {...listPerf}
          data={list}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: bottomPad, paddingHorizontal: spacing.lg }}
          ListHeaderComponent={
            <Text style={styles.summary}>
              {t('{used} of {limit}', { used: formatBytes(used), limit: `${limitGb} GB` })} ·{' '}
              {songsLabel(list.length, lang)}
            </Text>
          }
          renderItem={({ item, index }) => {
            const current = playing?.id === item.id;
            return (
              <SettingsListItem first={index === 0} last={index === list.length - 1}>
                <Pressable
                  style={({ pressed }) => [settingsStyles.row, settingsStyles.groupedRow, styles.row, pressed && settingsStyles.pressedRow]}
                  onPress={() => void playQueue(songs, index, t('Cached songs'))}
                >
                  {showListArtwork ? (
                    <Cover uri={songCoverUrl(item.song, COVER.thumb)} size={48} />
                  ) : null}
                  <View style={styles.info}>
                    <Text
                      style={[styles.title, current && { color: colors.accent }]}
                      numberOfLines={1}
                    >
                      {item.song.title}
                    </Text>
                    {item.song.artist ? (
                      <Text style={styles.sub} numberOfLines={1}>
                        {item.song.artist}
                      </Text>
                    ) : null}
                    <Text style={styles.meta} numberOfLines={1}>
                      {formatBytes(item.bytes)} ·{' '}
                      {t('Played {date}', { date: shortDate(item.playedAt, lang) })} ·{' '}
                      {t('Cached {date}', { date: shortDate(item.cachedAt, lang) })}
                    </Text>
                  </View>
                  <GlassPressable
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={t('Remove from cache')}
                    onPress={() => {
                      if (useAuthStore.getState().auth !== auth || useSongCache.getState().entries !== entries) return;
                      void useSongCache.getState().remove([item.id]).catch(() => toast(t('Some cached songs could not be removed. Try again.')));
                    }}
                  >
                    <Icon name="close" size={20} color={colors.textSecondary} />
                  </GlassPressable>
                </Pressable>
              </SettingsListItem>
            );
          }}
        />
      )}

      <Dialog
        visible={canClear}
        title={t('Clear song cache?')}
        message={t('Clear {count} cached songs for {name} ({size})? Offline downloads are kept.', {
          count: Object.keys(entries).length, name: auth?.username ?? '', size: formatBytes(used),
        })}
        confirmLabel={t('Clear all')}
        destructive
        onCancel={() => setConfirmClear(undefined)}
        onConfirm={async () => {
          setConfirmClear(undefined);
          if (!canClear || !confirmClear?.current() || useSongCache.getState().entries !== entries) return;
          try {
            await useSongCache.getState().clear();
            if (confirmClear.current()) toast(t('Song cache cleared'));
          } catch {
            if (confirmClear.current()) toast(t('Some cached songs could not be removed. Try again.'));
          }
        }}
      />
    </SettingsPage>
  );
}

const styles = themed((colors) => ({
  center: { flex: 1, justifyContent: 'center' },
  headerAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  summary: { color: colors.textSecondary, fontSize: fontSize.sm, marginBottom: spacing.md },
  row: { paddingVertical: spacing.sm },
  info: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  sub: { color: colors.textSecondary, fontSize: fontSize.sm, marginTop: 2 },
  meta: { color: colors.textMuted, fontSize: fontSize.xs, marginTop: 2 },
}));
