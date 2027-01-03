import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type FlatList, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import ReorderableList, { useReorderableDrag } from 'react-native-reorderable-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Icon from '@/components/Icon';
import { MenuGlassCardFrame } from '@/components/MenuGlassCard';
import { SettingsReorderItem } from '@/components/SettingsReorderItem';
import { DynamicGlassBackdrop } from '@/components/glass/StaticGlassBackdropContext';
import { useBottomSheetAnim } from '@/hooks/useBottomSheetAnim';
import { useT } from '@/i18n';
import type { HomeLayout, HomeLayoutSection, HomeLayoutSectionKey, ShelfPreference } from '@/lib/discoveryPreferences';
import { haptic } from '@/lib/haptics';
import { HOME_SECTION_LABEL } from '@/lib/homeEditor';
import { fontSize, radius, spacing, themed, useTheme } from '@/theme';

type Props = {
  sections: HomeLayoutSection[];
  shelves: HomeLayout['shelves'];
  focusedKey?: HomeLayoutSectionKey;
  onMove: (key: HomeLayoutSectionKey, to: number) => void;
  onToggle: (key: HomeLayoutSectionKey, enabled: boolean) => void;
  onClose: () => void;
};

function sketch(key: HomeLayoutSectionKey, preference?: ShelfPreference) {
  if (key === 'listeningStats') return 'stats';
  if (key === 'dailyRecommendations' || key === 'listeningNow') return 'cards';
  if (key === 'mostPlayedSongs' || key === 'randomSongs' || key === 'recentSongs') return 'songs';
  if (preference?.layout === 'rows' || preference?.layout === 'compact') return 'rows';
  return preference?.layout === 'grid' ? 'grid' : 'cards';
}

function LayoutSketch({ kind, rows }: { kind: ReturnType<typeof sketch>; rows: number }) {
  return <View style={styles.sketch} accessible={false} importantForAccessibility="no-hide-descendants">
    {kind === 'stats' ? <View style={styles.bars}>
      {[14, 24, 19].map((height) => <View key={height} style={[styles.mark, { height, width: 9 }]} />)}
    </View> : Array.from({ length: rows }, (_, row) => (
      <View key={row} style={styles.line}>
        {kind === 'rows' || kind === 'songs' ? <>
          <View style={[styles.mark, { width: 6, height: 6 }]} />
          <View style={[styles.mark, { width: row === 1 ? 21 : 28, height: 3 }]} />
        </> : [1, 2, 3].map((column) => <View key={column} style={[styles.mark, {
          width: 11, height: kind === 'cards' ? 16 : Math.floor(24 / rows),
        }]} />)}
      </View>
    ))}
  </View>;
}

function ArrangeRow({ item, preference, focused, height, divider, onToggle, onFocus, children }: {
  item: HomeLayoutSection;
  preference?: ShelfPreference;
  focused: boolean;
  height: number;
  divider: boolean;
  onToggle: Props['onToggle'];
  onFocus?: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  const colors = useTheme();
  const label = t(HOME_SECTION_LABEL[item.key]);
  const kind = sketch(item.key, preference);
  const rows = kind === 'grid' ? preference?.rows ?? 2 : kind === 'songs' ? preference?.rows ?? 3 : kind === 'rows' ? 3 : 1;
  const count = rows === 1 ? t('1 row') : t('{n} rows', { n: rows });
  const detail = kind === 'grid' ? [t('Grid'), count].join(' · ') :
    kind === 'songs' ? count : kind === 'rows' ? t('Rows') :
    kind === 'cards' && item.key !== 'dailyRecommendations' && item.key !== 'listeningNow' ? t('Cards') : '';
  const toggle = () => onToggle(item.key, !item.enabled);
  return <View testID={`home.arrange.row.${item.key}`} style={[styles.row, { height }]}>
    {divider && <View pointerEvents="none" style={styles.divider} />}
    {focused && <View pointerEvents="none" style={styles.highlight} />}
    <Pressable style={({ pressed }) => [styles.preview, !item.enabled && styles.muted, pressed && styles.pressed]}
      accessible={!!onFocus} accessibilityElementsHidden={!onFocus} importantForAccessibility={onFocus ? 'auto' : 'no-hide-descendants'}
      accessibilityRole="button" accessibilityState={{ selected: focused }}
      accessibilityLabel={onFocus ? t('Reorder {name}', { name: label }) : t('Show {field}', { field: label })}
      accessibilityHint={detail || undefined} onPress={onFocus ?? toggle}>
      <LayoutSketch kind={kind} rows={rows} />
      <View style={styles.caption}>
        <Text numberOfLines={1} style={styles.title}>{label}</Text>
        {!!detail && <Text numberOfLines={1} style={styles.detail}>{detail}</Text>}
      </View>
    </Pressable>
    <Pressable accessibilityRole="button" onPress={toggle}
      accessibilityLabel={item.enabled ? t('Hide {field}', { field: label }) : t('Show {field}', { field: label })}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Icon name={item.enabled ? 'eye-outline' : 'eye-off-outline'} size={21}
        color={item.enabled ? colors.accent : colors.textSecondary} />
    </Pressable>
    {children}
  </View>;
}

// Keep the drag hook inside an actual list cell. The hidden group is a footer.
function DragHandle({ item, index, count, onMove }: {
  item: HomeLayoutSection; index: number; count: number; onMove: Props['onMove'];
}) {
  const t = useT();
  const colors = useTheme();
  const drag = useReorderableDrag();
  return <Pressable style={styles.button} onPressIn={() => { haptic('medium'); drag(); }}
    accessibilityRole="adjustable" accessibilityLabel={t('Reorder {name}', { name: t(HOME_SECTION_LABEL[item.key]) })}
    accessibilityValue={{ min: 1, max: count, now: index + 1 }}
    accessibilityActions={[{ name: 'decrement', label: t('Move up') }, { name: 'increment', label: t('Move down') }]}
    onAccessibilityAction={({ nativeEvent }) => {
      if (nativeEvent.actionName === 'decrement' && index > 0) onMove(item.key, index - 1);
      if (nativeEvent.actionName === 'increment' && index < count - 1) onMove(item.key, index + 1);
    }}>
    <Icon name="reorder-two" size={24} color={colors.textSecondary} />
  </Pressable>;
}

const MAX_WIDTH = 560;

function centeredOffset(top: number, row: number, viewport: number, content: number) {
  return Math.max(0, Math.min(top + (row - viewport) / 2, content - viewport));
}

export function HomeArrangeSheet({ sections, shelves, focusedKey, onMove, onToggle, onClose }: Props) {
  const colors = useTheme();
  const t = useT();
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const animation = useBottomSheetAnim(true, onClose, 'card');
  const close = () => animation.dismiss();
  const visible = sections.filter((item) => item.enabled);
  const hidden = sections.filter((item) => !item.enabled);
  const [focus, setFocus] = useState(focusedKey);
  const position = visible.findIndex((item) => item.key === focus);
  const selected = visible[position];
  const list = useRef<FlatList<HomeLayoutSection>>(null);
  const [viewport, setViewport] = useState(0);
  const [content, setContent] = useState(0);
  const rowHeight = Math.max(60, Math.ceil(38 * fontScale) + 16);
  const headingHeight = Math.ceil(18 * fontScale) + 16;
  const available = width - insets.left - insets.right;
  const topLabel = t('Move to top');
  const bottomLabel = t('Move to bottom');
  const compactLabels = topLabel.length <= 4 && bottomLabel.length <= 4;
  const showLabels = Math.min(available - 64, MAX_WIDTH - 32) >= (compactLabels ? 224 : 316) * fontScale;

  // Wait for both measurements before scrolling. The footer ends in the hidden
  // rows, so its translated instructions can wrap without changing the target.
  const initialFocus = useRef(focusedKey);
  useEffect(() => {
    if (!initialFocus.current || !viewport || !content) return;
    const key = initialFocus.current;
    initialFocus.current = undefined;
    const index = visible.findIndex((item) => item.key === key);
    const other = hidden.findIndex((item) => item.key === key);
    if (index < 0 && other < 0) return;
    const y = index >= 0 ? headingHeight + index * rowHeight : content - (hidden.length - other) * rowHeight;
    list.current?.scrollToOffset({ offset: centeredOffset(y, rowHeight, viewport, content), animated: false });
  }, [visible, hidden, viewport, content, headingHeight, rowHeight]);

  const place = (key: HomeLayoutSectionKey, to: number) => {
    onMove(key, to);
    list.current?.scrollToOffset({ offset: centeredOffset(headingHeight + to * rowHeight, rowHeight, viewport, content), animated: true });
  };
  const quickMove = (top: boolean) => {
    if (!selected) return null;
    const to = top ? 0 : visible.length - 1;
    const label = top ? topLabel : bottomLabel;
    const disabled = position === to;
    return <Pressable disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled }} onPress={() => place(selected.key, to)}
      style={({ pressed }) => [styles.quickButton, disabled && styles.muted, pressed && styles.pressed]}>
      <Icon name={top ? 'arrow-up' : 'arrow-down'} size={16} color={colors.accent} />
      {showLabels && <Text numberOfLines={1} style={styles.quickLabel}>{label}</Text>}
    </Pressable>;
  };

  return <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent
    onRequestClose={close} onShow={animation.onModalShow}>
    <DynamicGlassBackdrop>
      <MenuGlassCardFrame maxWidth={MAX_WIDTH} onClose={close} menuDragEnabled={false}
        motion={animation.motion} backdropStyle={animation.backdropStyle} onLayout={animation.onSheetLayout}
        cardStyle={[{
          top: 'auto', right: insets.right + Math.max(16, (available - MAX_WIDTH) / 2), bottom: insets.bottom + 10,
          maxHeight: Math.max(0, Math.min(height * 0.84, height - insets.top - insets.bottom - 20)),
        }, animation.sheetStyle]}>
        <View style={styles.header} onAccessibilityEscape={close}>
          <Text accessibilityRole="header" style={styles.heading} numberOfLines={1}>{t('Arrange sections')}</Text>
          <Pressable testID="home.arrange.done" accessibilityRole="button" onPress={close}
            style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
            <Text style={styles.done}>{t('Done')}</Text>
          </Pressable>
        </View>
        {selected && <View style={styles.quick}>
          <Text style={styles.title} numberOfLines={1}>{t(HOME_SECTION_LABEL[selected.key])}</Text>
          {quickMove(true)}
          {quickMove(false)}
        </View>}
        <ReorderableList ref={list} data={visible} keyExtractor={(item) => item.key}
          style={styles.list} onAccessibilityEscape={close} initialNumToRender={Math.max(sections.length, 1)}
          onLayout={(event) => setViewport(event.nativeEvent.layout.height)}
          onContentSizeChange={(_, size) => setContent(size)}
          shouldUpdateActiveItem dragEnabled={visible.length > 1}
          onReorder={({ from, to }) => {
            const moved = visible[from];
            if (moved && from !== to && visible[to]) onMove(moved.key, to);
          }}
          ListHeaderComponent={<View style={[styles.groupHeading, { height: headingHeight }]}>
            <Text accessibilityRole="header" style={styles.groupTitle} numberOfLines={1}>
              {visible.length ? t('Visible sections') : t('No visible sections')}
            </Text>
          </View>}
          renderItem={({ item, index }) => (
            <SettingsReorderItem index={index} count={visible.length}>
              <ArrangeRow item={item} preference={shelves[item.key]} divider={index > 0} height={rowHeight} focused={item.key === focus}
                onFocus={() => setFocus(item.key)} onToggle={onToggle}>
                {visible.length > 1 && <DragHandle item={item} index={index} count={visible.length} onMove={place} />}
              </ArrangeRow>
            </SettingsReorderItem>
          )}
          ListFooterComponent={<View>
            {!!sections.length && <Text style={styles.hint}>
              {visible.length > 1 ? t('Drag the handles to reorder sections. Tap the eye to show or hide a section.')
                : visible.length ? t('Tap the eye to show or hide a section.')
                : t('Tap the eye beside a hidden section to show it on Home.')}
            </Text>}
            {!!hidden.length && <>
              <View style={[styles.groupHeading, { height: headingHeight }]}>
                <Text accessibilityRole="header" style={styles.groupTitle}>{t('Hidden sections')}</Text>
              </View>
              <View style={styles.hidden}>
                {hidden.map((item, index) => <ArrangeRow key={item.key} item={item} divider={index > 0} height={rowHeight} preference={shelves[item.key]}
                  focused={item.key === focus} onToggle={onToggle} />)}
              </View>
            </>}
          </View>}
        />
      </MenuGlassCardFrame>
    </DynamicGlassBackdrop>
  </Modal>;
}

const styles = themed((colors) => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: -spacing.sm },
  heading: { flex: 1, color: colors.text, fontSize: 18, fontWeight: '700' },
  done: { color: colors.accent, fontWeight: '600', fontSize: fontSize.md },
  quick: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingStart: spacing.sm },
  quickButton: { flexDirection: 'row', minWidth: 44, minHeight: 44, paddingHorizontal: spacing.sm, gap: 2,
    justifyContent: 'center', alignItems: 'center', borderRadius: radius.pill, backgroundColor: colors.surface },
  quickLabel: { flexShrink: 1, fontSize: fontSize.xs, fontWeight: '600', color: colors.accent },
  list: { flexShrink: 1, minHeight: 0, borderRadius: radius.lg },
  groupHeading: { justifyContent: 'center', paddingStart: spacing.sm },
  groupTitle: { fontSize: fontSize.sm, color: colors.textSecondary, fontWeight: '600' },
  hint: { color: colors.textSecondary, fontSize: fontSize.xs, lineHeight: 18, margin: spacing.sm },
  hidden: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingStart: spacing.sm, paddingEnd: 2 },
  divider: { position: 'absolute', top: 0, start: 66, end: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  highlight: { ...StyleSheet.absoluteFill, borderRadius: radius.lg, backgroundColor: colors.accent, opacity: 0.14 },
  preview: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  sketch: { height: 38, width: 50, gap: 2, borderRadius: radius.md, justifyContent: 'center', alignItems: 'center',
    backgroundColor: colors.surfaceHighlight },
  bars: { flexDirection: 'row', gap: 4, alignItems: 'flex-end' },
  line: { flexDirection: 'row', gap: 3, alignItems: 'center', width: 39 },
  mark: { backgroundColor: colors.accent, opacity: 0.78, borderRadius: 2 },
  caption: { flex: 1, gap: 1 },
  title: { flexShrink: 1, flexGrow: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  detail: { color: colors.textSecondary, fontSize: fontSize.xs },
  button: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  muted: { opacity: 0.6 },
  pressed: { opacity: 0.48 },
}));
