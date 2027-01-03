import { MenuMorphItem } from '@/components/MenuMorphItem';
/**
 * Playback queue, in sections:
 *   · Previous — what is behind the cursor (optional setting).
 *   · Now playing — the current song.
 *   · Next in queue — what "Play next" put straight after it.
 *   · Next from: {source} — the rest of what was playing.
 *   · At the end of the queue — what "Add to queue" put after everything.
 * Every row can be dragged and removed, the one playing included (#157).
 *
 * The sections come from the marks the songs carry, not from where they sit.
 * `queuedCount` used to draw the line, and it is dissolved the moment you tap
 * a song instead of letting the queue reach it: after that the songs somebody
 * had added were sitting under "Next from <album>", which named a record none
 * of them came from (#184). A mark travels with the song, so it survives the
 * jump — and it survives a reorder too, which is what keeps the headers where
 * they belong when a row is dragged.
 */
import { GlassPressable } from '@/components/glass';
import Icon from '@/components/Icon';
import { useIsFocused, useRouter } from 'expo-router';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import ReorderableList, {
  useIsActive,
  useReorderableDrag,
  type ReorderableListDragEndEvent,
  type ReorderableListDragStartEvent,
} from 'react-native-reorderable-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { COVER, canGoIntoPlaylist, songCoverUrl } from '@/api/data';
import { type Song } from '@/api/subsonic';
import { Cover } from '@/components/Cover';
import { PlayingBars } from '@/components/PlayingBars';
import { Dialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { ExplicitBadge, useExplicitBadge } from '@/components/ExplicitBadge';
import { SheetModal } from '@/components/SheetModal';
import { TrackSwipeable } from '@/components/TrackSwipeable';
import { useQueueOpeningPosition } from '@/hooks/useQueueOpeningPosition';
import { useListPadding } from '@/hooks/useScreenSize';
import { songsLabel, useT } from '@/i18n';
import { formatTotalDuration } from '@/lib/format';
import { haptic } from '@/lib/haptics';
import { reorderAutoscroll, reorderListPerf } from '@/lib/listPerf';
import { sameQueueOrder } from '@/lib/queue';
import { queueDrop, queueItems, type QueueItem } from '@/lib/queueItems';
import { useAuthStore } from '@/store/auth';
import { mixSeedOf, saveCurrentQueueToHistory, SOURCE_FAVORITES, SOURCE_HISTORY, usePlayerStore } from '@/store/player';
import { usePlaylistPicker } from '@/store/playlistPicker';
import { savedQueueScope } from '@/store/savedQueues';
import { useSettings } from '@/store/settings';
import { useToast } from '@/store/toast';
import { colors, fontSize, spacing, themed, useTheme, tracking } from '@/theme';

const autoscroll = reorderAutoscroll(Platform.OS, 'nativeFabricUIManager' in globalThis);
const QUEUE_TITLE_LINE = 21;
const QUEUE_ARTIST_LINE = 16;
const QUEUE_HEADER_LINE = 18;
const noSectionHeader = () => null;

type RequeueAction = 'next' | 'end';

function queueRowHeight(song: Song, artwork: number, showExplicit: boolean, fontScale: number, padding: number): number {
  const explicit = showExplicit && song.explicitStatus === 'explicit';
  const subtitle = song.artist || explicit ? 2 + Math.max(song.artist ? QUEUE_ARTIST_LINE * fontScale : 0, explicit ? 14 : 0) : 0;
  return Math.ceil(Math.max(artwork, 24 * fontScale, QUEUE_TITLE_LINE * fontScale + subtitle)) + 2 * padding;
}

function SectionHeader({ title, gap }: { title: string; gap?: boolean }) {
  return <Text style={[styles.sectionHeader, gap && styles.sectionGap]}>{title}</Text>;
}

/**
 * The line under the title, which the three kinds of row here all draw the
 * same: the artist, with the advisory badge ahead of it. Either half can be
 * missing, and a song with neither draws nothing at all.
 */
function ArtistLine({ song }: { song: Song }) {
  const explicit = useExplicitBadge(song.explicitStatus);
  if (!explicit && !song.artist) return null;
  return (
    <View style={styles.subRow}>
      <ExplicitBadge status={song.explicitStatus} />
      {song.artist ? (
        <Text style={styles.artist} numberOfLines={1}>
          {song.artist}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A row of the queue: the one playing, one behind the cursor or one ahead. All
 * three drag and remove the same way (#157); the state only decides how the row
 * reads and what a tap does.
 */
// Memoised: the cursor moving re-renders the list, and with a long queue
// that was every mounted row rather than the two whose state changed.
const QueueRow = memo(function QueueRow({
  item,
  absIndex,
  state,
  queue,
  queueId,
  scope,
  height,
  artworkSize = 44,
  rowPadding = spacing.sm,
  fixed = false,
  keepOrder = false,
  openRequeue,
}: {
  item: Song;
  absIndex: number;
  state: 'previous' | 'current' | 'upcoming';
  queue: readonly Song[];
  queueId: string | undefined;
  scope: string | null;
  height?: number;
  artworkSize?: number;
  rowPadding?: number;
  fixed?: boolean;
  keepOrder?: boolean;
  openRequeue: (run: (action: RequeueAction) => void) => void;
}) {
  const showListArtwork = useSettings((s) => s.showListArtwork);
  const toast = useToast((s) => s.show);
  const t = useT();
  const drag = useReorderableDrag();
  const dragging = useIsActive();
  // Memoised, so it has to ask for a repaint on a theme change itself.
  useTheme();
  const current = state === 'current';
  const previous = state === 'previous';
  // The same song object can occupy two distinct positions in the queue.
  // A pending swipe belongs to this position in this particular queue.
  const swipeIdentity = useMemo(() => ({ queue, queueId, absIndex, scope, dragging, state }),
    [queue, queueId, absIndex, scope, dragging, state]);

  const ownsRow = () => {
    const active = usePlayerStore.getState();
    return savedQueueScope() === scope && active.savedQueueId === queueId
      && active.queue === queue && active.queue[absIndex] === item
      && (active.index === absIndex) === current;
  };
  const remove = async (swipe: boolean) => {
    if ((swipe && (current || dragging)) || !ownsRow()) return;
    // Removing the playing item still requires its explicit X button.
    const undo = await usePlayerStore.getState().removeAt(absIndex);
    if (undo && savedQueueScope() === scope) toast(t('Removed from queue'), { label: t('Undo'), run: undo });
  };
  const canRequeue = () => {
    const settings = useSettings.getState();
    return previous && !dragging && ownsRow() && absIndex < usePlayerStore.getState().index
      && (settings.queueKeepsOrder || settings.showPlayedInQueue);
  };
  const requeue = (action: RequeueAction) => {
    if (!canRequeue()) return;
    const player = usePlayerStore.getState();
    if (action === 'next') player.playNext(item);
    else player.addToQueue(item);
    toast(t(action === 'next' ? 'Playing next' : 'Added to queue'));
  };
  const beginReorder = () => { if (!fixed && ownsRow()) { haptic('medium'); drag(); } };
  const row = (
    <Animated.View style={[styles.row, { paddingVertical: rowPadding }, height !== undefined && { minHeight: height }, previous && !keepOrder && styles.previous]}>
      <Pressable
        style={styles.main}
        accessibilityState={{ selected: current }}
        accessibilityActions={previous && !dragging ? [
          { name: 'next', label: t('Play next') },
          { name: 'end', label: t('Add to queue') },
        ] : undefined}
        onAccessibilityAction={previous ? ({ nativeEvent }) => {
          if (nativeEvent.actionName === 'next' || nativeEvent.actionName === 'end') requeue(nativeEvent.actionName);
        } : undefined}
        onPress={current ? undefined : () => {
          if (ownsRow()) usePlayerStore.getState().jumpTo(absIndex);
        }}
        onLongPress={fixed ? undefined : beginReorder}
      >
        {showListArtwork ? (
          <View style={{ width: artworkSize, height: artworkSize }}>
            <Cover uri={songCoverUrl(item, COVER.thumb)} size={artworkSize} />
          </View>
        ) : null}
        <View style={styles.info}>
          <Text style={[styles.title, current && { color: colors.accent }]} numberOfLines={1}>
            {item.title}
          </Text>
          <ArtistLine song={item} />
        </View>
      </Pressable>

      <View style={styles.actions}>
        {current ? <PlayingBars size={18} /> : null}
        <Pressable hitSlop={6} accessibilityRole="button" accessibilityLabel={t('Remove from queue')}
          accessibilityHint={item.title} onPress={() => void remove(false)}>
          <Icon name="close" size={22} color={colors.textSecondary} />
        </Pressable>
        {fixed ? <View style={{ width: 24 }} /> : (
          <Pressable hitSlop={6} accessibilityRole="button" accessibilityLabel={t('Reorder')} onPressIn={beginReorder}>
            <Icon name="reorder-two" size={24} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>
    </Animated.View>
  );

  if (current) return row;
  return (
    <TrackSwipeable rowIdentity={swipeIdentity} allowRight={previous && !dragging} allowLeft={!dragging}
      actionWidth={22 + spacing.lg * 2}
      renderAction={(direction) => (
        <View style={styles.swipeAction}>
          <Icon name={direction > 0 ? 'list-outline' : 'trash-outline'} size={22} color={colors.onAccent} />
        </View>
      )}
      onSwipe={(direction) => {
        if (direction < 0) void remove(true);
        else if (canRequeue()) openRequeue(requeue);
      }}
    >
      {row}
    </TrackSwipeable>
  );
});

type QueueDragTarget = {
  from: number;
  to?: number;
  start: number;
  queue: readonly Song[];
  items: readonly QueueItem[];
  queueId: string | undefined;
  scope: string | null;
};

export default function QueueScreen() {
  useSettings((s) => s.appFont); // re-render when font changes
  // The queue is a list of songs like any other: centred on a wide screen
  // rather than one name per 1280 points (#131).
  const listPad = useListPadding(spacing.lg);
  const t = useT();
  const lang = useSettings((s) => s.language);
  const router = useRouter();
  const focused = useIsFocused();
  const queue = usePlayerStore((s) => s.queue);
  const queueId = usePlayerStore((s) => s.savedQueueId);
  const index = usePlayerStore((s) => s.index);
  const source = usePlayerStore((s) => s.source);
  const mixSeed = usePlayerStore(mixSeedOf);
  const moveTrack = usePlayerStore((s) => s.moveTrack);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const radioMode = usePlayerStore((s) => s.radioMode);
  const stopRadio = usePlayerStore((s) => s.stopRadio);
  const restoreFromServer = usePlayerStore((s) => s.restoreFromServer);
  // The server's copy is only there for an account with a connection: a local
  // profile has no server, and offline there is nobody to ask.
  const hasServerQueue = useAuthStore((s) => !!s.auth && !s.offline);
  // Subscribed, not read straight off `colors`: a stack keeps this screen
  // mounted while you are elsewhere, so without this it would keep the accent
  // and the appearance it was last painted in.
  const { accent } = useTheme();
  const toast = useToast((s) => s.show);
  const [confirmClear, setConfirmClear] = useState(false);
  // Horizontal movement belongs to the row. A vertical pull remains a list
  // gesture, including when it starts from a row's reorder handle.
  const listPan = useMemo(() => Gesture.Pan().activeOffsetY([-10, 10]).failOffsetX([-20, 20]).shouldCancelWhenOutside(false), []);
  // ⋯ menu (imperative: opening/closing doesn't re-render the screen).
  const menuRef = useRef<() => void>(() => {});
  const requeueMenuRef = useRef<() => void>(() => {});
  const requeueTarget = useRef<((action: RequeueAction) => void) | null>(null);
  const insets = useSafeAreaInsets();
  // Inside a full-screen modal iOS reports no top inset, and the close
  // button would sit against the edge.
  const topPad = insets.top > 0 ? insets.top : 12;

  const keepOrder = useSettings((s) => s.queueKeepsOrder);
  const showPrevious = useSettings((s) => s.queueKeepsOrder || s.showPlayedInQueue);
  const showArtwork = useSettings((s) => s.showListArtwork);
  const showExplicit = useSettings((s) => s.showExplicitTag);
  const { fontScale } = useWindowDimensions();
  const appTextScale = useSettings((s) => s.appTextScale);
  const spacious = useSettings((s) => s.listDensity === 'spacious');
  const queueFontScale = fontScale * appTextScale;
  const artworkSize = spacious ? 52 : 44;
  const rowPadding = spacing.sm + (spacious ? 4 : 0);
  const current = queue[index] ?? null;
  const upcoming = useMemo(() => queue.slice(index + 1), [queue, index]);
  /**
   * Where the list starts. With the played ones hidden it is the current song;
   * with them shown it is the whole queue, and then everything behind the
   * cursor is in the list like anything else, which is what lets it be dragged
   * and removed (#157). List positions also count the section headings.
   *
   * Not necessarily heard, by the way — jumping forward leaves the skipped ones
   * behind the cursor too, which is why that section isn't called "played".
   */
  const start = showPrevious ? 0 : index;
  const scope = savedQueueScope();
  /**
   * A stable key per queue entry: its id plus which occurrence of that id it is
   * within the WHOLE queue, so the same song twice still gets distinct keys.
   *
   * The position can't be part of it. Every row shifts up when a track ends, so
   * positional keys made React tear down and rebuild every row — and with it
   * every cover, which then faded in from blank. That was the flicker.
   */
  const rowKeys = useMemo(() => {
    const seen = new Map<string, number>();
    return queue.map((s) => {
      const n = seen.get(s.id) ?? 0;
      seen.set(s.id, n + 1);
      return `${s.id}#${n}`;
    });
  }, [queue]);
  const totalSec = useMemo(() => upcoming.reduce((acc, s) => acc + (s.duration ?? 0), 0), [upcoming]);

  // Source label for the "Next from:" section; favorites/history sentinels
  // are translated (like in the player). Playing a mix that autoplay grew, it
  // is the mix that is announced: the album the queue started as is behind and
  // nothing coming is in it (#65).
  const sourceName = mixSeed
    ? t('Mix of “{name}”', { name: mixSeed.title })
    : source === SOURCE_FAVORITES
      ? t('Favorites')
      : source === SOURCE_HISTORY
        ? t('History')
        : source;
  const contextHeader = sourceName ? t('Next from {name}', { name: sourceName }) : null;
  /**
   * Where a song ahead of the cursor came from, which is what decides its
   * section. In a radio the whole queue is the mix and there is nothing to
   * separate, so nothing carries the mark there either.
   */
  /**
   * Section header for the row at queue position `abs` (or null).
   *
   * Only the first row of each run gets one, so a header appears exactly where
   * the queue changes hands. A heading is its own, non-draggable cell.
   */
  const headerFor = useCallback((abs: number): string | null => {
    const kindOf = (i: number) => queue[i]?.queued ? 'queued' : queue[i]?.fromMix ? 'mix' : 'source';
    if (abs === start && start < index) return t('Previous::queue');
    if (abs === index) return t('Now playing');
    if (abs < index) return null;
    const kind = kindOf(abs);
    if (abs > index + 1 && kindOf(abs - 1) === kind) return null;
    if (kind === 'queued') {
      // Straight after the current song it is what "Play next" leaves; anywhere
      // further along, what "Add to queue" left at the end (#184).
      return abs === index + 1 ? t('Next in queue') : t('At the end of the queue');
    }
    if (kind === 'mix') {
      // Named after the song it was grown from, which is the one before it.
      return t('Next from {name}', {
        name: t('Mix of “{name}”', { name: queue[abs - 1]?.title ?? '' }),
      });
    }
    return contextHeader;
  }, [contextHeader, index, queue, start, t]);
  // The one-column layout uses the actual traversal order, including
  // duplicate songs. Advancing playback changes row state, never the cells.
  const heading = keepOrder ? noSectionHeader : headerFor;
  const [layoutVersion, redraw] = useState(0);
  // A clipped or heading-only drop can leave the order unchanged. Sending the
  // same cells as new data still resets the native list's temporary layout.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = useMemo(() => queueItems(queue, start, rowKeys, heading), [queue, start, rowKeys, heading, layoutVersion]);
  const openingIndex = !showPrevious || !current ? 0
    : keepOrder ? index : Math.max(0, items.findIndex((item) => item.absIndex === index));

  // Supply a full scroll extent so a far current row can be reached on the
  // first imperative scroll. Nominal body heights are shared with the cells;
  // actual cells may still grow for text (including wrapped section labels).
  // Prefix offsets are prepared only when the queue or its layout changes.
  const cellLayouts = useMemo(() => {
    if (!showPrevious) return undefined;
    let offset = 0;
    return items.map((item, relative) => {
      const length = 'song' in item
        ? queueRowHeight(item.song, showArtwork ? artworkSize : 0, showExplicit, queueFontScale, rowPadding)
        : Math.ceil(QUEUE_HEADER_LINE * queueFontScale) + spacing.sm + (item.gap ? spacing.lg : 0);
      const layout = { index: relative, length, offset };
      offset += length;
      return layout;
    });
  }, [artworkSize, items, queueFontScale, rowPadding, showArtwork, showExplicit, showPrevious]);

  const { listKey, positioning, registerRow, ...openingPosition } = useQueueOpeningPosition<QueueItem>(
    focused, openingIndex, current ? items.length : 0, cellLayouts, keepOrder,
  );
  // Worklet callbacks may arrive after navigation has closed this list.
  // Keep them scoped to this opening, even if the queue has already reopened.
  const drag = useMemo(() => ({ closed: !focused, target: null as QueueDragTarget | null }), [focused, listKey]);
  const commitDrop = useCallback(() => {
    const target = drag.target;
    if (target?.to === undefined) return;
    drag.target = null;

    // Indices refer to the visible slice recorded when the drag began.
    const active = usePlayerStore.getState();
    const settings = useSettings.getState();
    const showPlayed = settings.queueKeepsOrder || settings.showPlayedInQueue;
    const liveStart = showPlayed ? 0 : active.index;
    if (target.queueId !== active.savedQueueId || target.start !== liveStart ||
      target.scope !== savedQueueScope() || !sameQueueOrder(target.queue, active.queue)) return;
    const drop = queueDrop(target.items, target.from, target.to, active.index, showPlayed);
    if (drop && drop.from !== drop.to) moveTrack(drop.from, drop.to);
    else if (!drag.closed) redraw((n) => n + 1);
  }, [drag, moveTrack]);
  useLayoutEffect(() => {
    drag.closed = !focused;
    return () => {
      drag.closed = true;
      commitDrop();
      requeueTarget.current = null;
    };
  }, [commitDrop, drag, focused]);

  const openRequeue = useCallback((run: (action: RequeueAction) => void) => {
    if (drag.closed || drag.target || requeueTarget.current) return;
    requeueTarget.current = run;
    requeueMenuRef.current();
  }, [drag]);
  const chooseRequeue = (action: RequeueAction) => {
    if (!drag.closed && !drag.target) requeueTarget.current?.(action);
  };
  const captureDrag = (from: number) => {
    const item = items[from];
    if (focused && item && 'song' in item && (showPrevious || item.absIndex > index)) {
      drag.target = { from, start, queue, items, queueId, scope };
    }
  };
  const releaseDrag = (from: number, to: number, cancelled: boolean) => {
    const target = drag.target;
    if (!target || target.from !== from) return;
    if (cancelled || from === to || !target.items[to]) {
      drag.target = null;
      return;
    }
    target.to = to;
    if (drag.closed) commitDrop();
  };

  // The title is centred over the whole bar, so it has to stay clear of the
  // icons on both sides: as much room on the left as the right side takes,
  // or a long word slides under them (#232).
  const rightIcons = (radioMode ? 1 : 0) + (upcoming.length > 0 ? 1 : 0) + (queue.length > 0 ? 1 : 0);
  const titleInset =
    spacing.lg + Math.max(1, rightIcons) * HEADER_ACTION_W + Math.max(0, rightIcons - 1) * spacing.sm;

  return (
    <View style={[styles.safe, { paddingTop: topPad, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <GlassPressable variant="subtle" hitSlop={12} onPress={() => router.back()}>
          <Icon name="chevron-down" size={28} color={colors.text} />
        </GlassPressable>
        <View
          style={[styles.headerCenter, { left: titleInset, right: titleInset }]}
          pointerEvents="none"
        >
          <Text
            style={styles.headerTitle}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
          >
            {t('Queue')}
          </Text>
          {upcoming.length > 0 && totalSec > 0 ? (
            <Text style={styles.headerSub} numberOfLines={1}>
              {songsLabel(upcoming.length, lang)} · {formatTotalDuration(totalSec)}
            </Text>
          ) : null}
        </View>
        <View style={styles.headerRight}>
          {/* That this icon EXISTS is the warning that radio is still extending the
              queue; tapping it stops it. No icon without radio, so it's not in the
              way. It's a button, not a toggle: one that disappears on turning off
              couldn't be turned back on. To resume, you start another mix. */}
          {radioMode ? (
            <GlassPressable variant="subtle"
              style={styles.headerAction}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t('Stop the mix')}
              onPress={() => {
                stopRadio();
                toast(t("The mix won't grow any further"));
              }}
            >
              <Icon name="sparkles" size={22} color={accent} />
            </GlassPressable>
          ) : null}
          {upcoming.length > 0 ? (
            <GlassPressable variant="subtle"
              style={styles.headerAction}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t('Clear queue')}
              onPress={() => setConfirmClear(true)}
            >
              <Icon name="trash-outline" size={22} color={colors.textSecondary} />
            </GlassPressable>
          ) : null}
          {queue.length > 0 ? (
            <GlassPressable variant="subtle"
              style={styles.headerAction}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t('More options')}
              onPress={() => menuRef.current()}
            >
              <Icon name="ellipsis-horizontal" size={22} color={colors.text} />
            </GlassPressable>
          ) : null}
        </View>
      </View>

      {current ? (
        <ReorderableList
          key={listKey}
          {...reorderListPerf}
          {...autoscroll}
          {...openingPosition}
          style={positioning ? styles.positioningList : undefined}
          pointerEvents={positioning ? 'none' : 'auto'}
          importantForAccessibility={positioning ? 'no-hide-descendants' : 'auto'}
          accessibilityElementsHidden={positioning}
          panGesture={listPan}
          shouldUpdateActiveItem
          data={items}
          getItemLayout={cellLayouts ? (_items, rowIndex) => cellLayouts[rowIndex]! : undefined}
          keyExtractor={(item) => item.key}
          renderItem={({ item, index: rel }) => {
            const abs = item.absIndex;
            return (
              <View style={styles.cell} collapsable={positioning ? false : undefined}
                ref={positioning ? (view) => { registerRow(rel, view); } : undefined}>
                {'song' in item ? <QueueRow
                  item={item.song}
                  absIndex={abs}
                  queue={queue}
                  queueId={queueId}
                  scope={scope}
                  height={cellLayouts?.[rel]?.length}
                  artworkSize={artworkSize}
                  rowPadding={rowPadding}
                  state={abs === index ? 'current' : abs < index ? 'previous' : 'upcoming'}
                  fixed={!showPrevious && abs === index}
                  keepOrder={keepOrder}
                  openRequeue={openRequeue}
                /> : <SectionHeader title={item.title} gap={item.gap} />}
              </View>
            );
          }}
          onDragStart={(event: ReorderableListDragStartEvent) => {
            'worklet';
            scheduleOnRN(captureDrag, event.index);
          }}
          onDragEnd={({ from, to, cancelled }: ReorderableListDragEndEvent) => {
            'worklet';
            scheduleOnRN(releaseDrag, from, to, cancelled);
          }}
          onReorder={({ from, to }) => {
            if (drag.target?.from === from && drag.target.to === to) commitDrop();
          }}
          contentContainerStyle={[styles.list, { paddingHorizontal: listPad }]}
        />
      ) : (
        <View style={styles.emptyWrap}>
          <EmptyState
            icon="list-outline"
            title={t('The queue is empty.')}
            subtitle={t('Play a song or album to start the queue.')}
            // Empty is exactly when the queue left on another player is worth
            // bringing over, and the ⋯ menu that offers it only shows with a
            // queue (#248 made this screen reachable without one).
            action={
              hasServerQueue
                ? {
                    label: t("Get the server's queue"),
                    onPress: () =>
                      void restoreFromServer(true).then((found) => {
                        if (!found) toast(t('The server has no saved queue'));
                      }),
                  }
                : undefined
            }
          />
        </View>
      )}

      <Dialog
        visible={confirmClear}
        title={t('Clear queue')}
        message={t('The current song keeps playing.')}
        confirmLabel={t('Clear all')}
        destructive
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          const undo = clearQueue();
          if (undo) toast(t('Queue cleared'), { label: t('Undo'), run: undo });
        }}
      />

      <SheetModal openRef={requeueMenuRef} onClosed={() => { requeueTarget.current = null; }}>
        {(close) => (
          <>
            <MenuMorphItem
              style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
              onPress={() => close.select(() => chooseRequeue('next'))}>
              <Icon name="play-forward-outline" size={24} color={colors.text} />
              <Text style={styles.actionText}>{t('Play next')}</Text>
            </MenuMorphItem>
            <MenuMorphItem
              style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
              onPress={() => close.select(() => chooseRequeue('end'))}>
              <Icon name="list-outline" size={24} color={colors.text} />
              <Text style={styles.actionText}>{t('Add to queue')}</Text>
            </MenuMorphItem>
          </>
        )}
      </SheetModal>

      <SheetModal openRef={menuRef}>
        {(close) => (
          <>
            <MenuMorphItem
              accessibilityRole="checkbox"
              accessibilityState={{ checked: keepOrder }}
              style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
              onPress={() => close.select(() => {
                if (scope === savedQueueScope()) useSettings.getState().setQueueKeepsOrder(!keepOrder);
              })}>
              <Icon name={keepOrder ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={keepOrder ? accent : colors.text} />
              <Text style={styles.actionText}>{t('Keep queue in order')}</Text>
            </MenuMorphItem>
            {queue.length > 0 ? (
              <MenuMorphItem
                style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
                onPress={() => {
                  const scope = savedQueueScope();
                  const queueId = usePlayerStore.getState().savedQueueId;
                  const report = (saved: boolean) => {
                    if (scope === savedQueueScope()) toast(saved ? t('Queue saved') : t("Couldn't save the queue"));
                  };
                  close(() => {
                    if (scope !== savedQueueScope() || usePlayerStore.getState().savedQueueId !== queueId) return;
                    void saveCurrentQueueToHistory().then(report).catch(() => report(false));
                  });
                }}>
                <Icon name="bookmark-outline" size={24} color={colors.text} />
                <Text style={styles.actionText}>{t('Save queue')}</Text>
              </MenuMorphItem>
            ) : null}
            {queue.some(canGoIntoPlaylist) ? <MenuMorphItem
              style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
              onPress={() => {
                close(() => {
                  const q = usePlayerStore.getState().queue.filter(canGoIntoPlaylist);
                  if (q.length > 0) usePlaylistPicker.getState().open(q);
                });
              }}
            >
              <Icon name="add" size={24} color={colors.text} />
              <Text style={styles.actionText}>{t('Add to a playlist')}</Text>
            </MenuMorphItem> : null}
            {/* The queue is pushed to the server as it changes, but what comes
                back is only read when this device has none of its own: the copy
                here is the faithful one and replacing it behind somebody's back
                is not a thing to do on its own. This is that decision, taken by
                hand — the queue left on another player, brought over. */}
            {hasServerQueue ? (
              <MenuMorphItem
                style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
                onPress={() => {
                  close();
                  void restoreFromServer(true).then((found) => {
                    toast(found ? t('Queue brought over') : t('The server has no saved queue'));
                  });
                }}
              >
                <Icon name="cloud-download-outline" size={24} color={colors.text} />
                <Text style={styles.actionText}>{t("Get the server's queue")}</Text>
              </MenuMorphItem>
            ) : null}
          </>
        )}
      </SheetModal>
    </View>
  );
}

/** Width of each icon button in the bar, which the centred title keeps clear of. */
const HEADER_ACTION_W = 28;

const styles = themed((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  // ⋯ menu row (same look as the playlist / media menu).
  action: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingVertical: spacing.md },
  actionText: { color: colors.text, fontSize: fontSize.md },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  // Absolute and centered over the bar: as a flex child it would shift off
  // center when right-side icons appear/disappear (`space-between` distributes
  // among all children). Uses pointerEvents="none" to not eat their touches.
  headerCenter: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerAction: { width: HEADER_ACTION_W, alignItems: 'center' },
  headerTitle: { color: colors.text, fontSize: fontSize.lg, letterSpacing: tracking.heading, fontWeight: '500' },
  headerSub: { color: colors.textSecondary, fontSize: fontSize.xs, marginTop: 2 },
  list: { flexGrow: 1, paddingBottom: spacing.sm },
  positioningList: { opacity: 0 },
  emptyWrap: { flex: 1, justifyContent: 'center' },
  sectionHeader: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    fontWeight: '500',
    lineHeight: QUEUE_HEADER_LINE,
    includeFontPadding: false,
    marginBottom: spacing.sm,
  },
  sectionGap: { marginTop: spacing.lg },
  cell: { backgroundColor: colors.background },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    // Opaque background so the dragged row covers the others while passing.
    backgroundColor: colors.background,
  },
  // Rows behind the cursor: dimmed to read as "past" without disappearing.
  previous: { opacity: 0.55 },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  info: { flex: 1 },
  title: { color: colors.text, fontSize: fontSize.md, lineHeight: QUEUE_TITLE_LINE, includeFontPadding: false },
  // The line's own gap moved up to the row, so badge and name sit on the same
  // middle; `flexShrink` keeps a long name from pushing the badge off the row.
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  artist: { color: colors.textSecondary, fontSize: fontSize.xs, lineHeight: QUEUE_ARTIST_LINE, includeFontPadding: false, flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  swipeAction: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
}));
