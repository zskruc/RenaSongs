import type { ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

import Icon from '@/components/Icon';
import { useT } from '@/i18n';
import type { HomeLayout, HomeLayoutSection, ShelfPreference } from '@/lib/discoveryPreferences';
import { defaultPreference, HOME_SECTION_LABEL } from '@/lib/homeEditor';
import { homeShelfItemLimit, maximumHomeShelfItems } from '@/lib/homeShelfLimits';
import { colors, themed, useTheme } from '@/theme';

type FrameProps = {
  title: string;
  visible: boolean;
  onToggle?: (enabled: boolean) => void;
  onEdit?: () => void;
  controls?: ReactNode;
  editablePreview?: boolean;
  children: ReactNode;
};

type BlockProps = {
  section: HomeLayoutSection;
  preference?: ShelfPreference;
  artistCards: HomeLayout['artistCards'];
  onToggle: (enabled: boolean) => void;
  onPatch: (patch: Partial<ShelfPreference>) => void;
  onArrange: () => void;
  onArtistCards: (value: HomeLayout['artistCards']) => void;
  onPlaylists: () => void;
  children: ReactNode;
};

function Capsule({ icon, label, value, text, onPress, disabled = false, round = false }: {
  icon?: keyof typeof Icon.glyphMap;
  label: string;
  value?: string;
  text?: string;
  onPress: () => void;
  disabled?: boolean;
  round?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={value ? { text: value } : undefined}
      disabled={disabled} accessibilityState={{ disabled }} onPress={onPress} hitSlop={3}
      style={({ pressed }) => [styles.capsule, round && styles.round, disabled && styles.disabled, pressed && styles.pressed]}>
      {icon ? <Icon name={icon} color={colors.accent} size={round ? 15 : text ? 14 : 17} /> : null}
      {text ? <Text style={styles.caption} numberOfLines={1}>{text}</Text> : null}
    </Pressable>
  );
}

function EditorCard({ title, visible, onToggle, onEdit, editLabel, onArrange, controls, editablePreview, children }: FrameProps & {
  editLabel?: string;
  onArrange?: () => void;
}) {
  const t = useT();
  useTheme();
  const body = <>
    <View style={styles.header}>
      {onArrange ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('Reorder {name}', { name: title })}
          onPress={onArrange} onLongPress={onArrange} delayLongPress={400} hitSlop={5}
          style={({ pressed }) => [styles.handle, pressed && styles.pressed]}>
          <Icon name="menu" size={20} color={colors.textSecondary} />
        </Pressable>
      ) : (
        <View style={styles.handle} accessible={false}>
          <Icon name="pin" size={17} color={colors.textSecondary} />
        </View>
      )}
      <Text style={styles.title} numberOfLines={1}>{title}</Text>
      {onEdit ? <Capsule icon="options-outline" label={editLabel ?? t('Edit {name}', { name: title })} onPress={onEdit} /> : null}
      {onToggle ? <Capsule icon={visible ? 'eye-outline' : 'eye-off-outline'}
        label={visible ? t('Hide {field}', { field: title }) : t('Show {field}', { field: title })}
        onPress={() => onToggle(!visible)} /> : null}
    </View>
    {visible || !onArrange ? controls : null}
    {visible ? (
      <View pointerEvents={editablePreview ? 'auto' : 'none'} accessibilityElementsHidden={!editablePreview}
        importantForAccessibility={editablePreview ? 'auto' : 'no-hide-descendants'}>
        {children}
      </View>
    ) : null}
  </>;
  const style = [styles.card, !visible && (!!onArrange || !controls) && styles.hidden];
  // The frame receives a hold on the preview. Keep its individual controls reachable by screen readers.
  return onArrange
    ? <Pressable style={style} accessible={false} focusable={false} onLongPress={onArrange} delayLongPress={400}>{body}</Pressable>
    : <View style={style}>{body}</View>;
}

export function HomeEditorFrame(props: FrameProps) {
  return <EditorCard {...props} />;
}

function ArtistStyles({ artistCards, onArtistCards }: Pick<BlockProps, 'artistCards' | 'onArtistCards'>) {
  const t = useT();
  return (
    <View style={styles.artistOptions} accessibilityLabel={t('Artist cards')}>
      {(['circles', 'portraits'] as const).map((style) => {
        const selected = style === artistCards;
        const portrait = style === 'portraits';
        const label = portrait ? t('Portrait and album covers') : t('Circular artwork');
        return (
          <Pressable key={style} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}
            onPress={() => { if (!selected) onArtistCards(style); }}
            style={({ pressed }) => [styles.artistOption, selected && styles.selected, pressed && styles.pressed]}>
            <View style={styles.samples} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {['#B66C45', '#4C70BD', '#358B6C'].map((color) => (
                <View key={color} style={[styles.sample, portrait && styles.portrait, { backgroundColor: color }]}>
                  <Icon name="person" size={23} color={colors.onArtwork} allowFontScaling={false} />
                  {portrait ? <View style={styles.album} /> : null}
                </View>
              ))}
            </View>
            <Text style={[styles.artistLabel, selected && styles.selectedLabel]} numberOfLines={2}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ShelfControls({ section, preference, onPatch, artistCards, onArtistCards }: Pick<BlockProps,
  'section' | 'preference' | 'onPatch' | 'artistCards' | 'onArtistCards'>) {
  const t = useT();
  useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { key } = section;
  const { layout, size, limit, rows, allItems } = preference ?? defaultPreference(key);
  const songs = key === 'recentSongs' || key === 'mostPlayedSongs' || key === 'randomSongs';
  // Home renders default as cards and legacy compact as rows. Cycle through distinct views only.
  const list = layout === 'rows' || layout === 'compact';
  const grid = layout === 'grid';
  const cards = !songs && !list;
  const layoutTitle = grid ? t('Grid') : list ? t('Rows') : t('Cards');
  const rowCount = rows ?? (songs ? 3 : 2);
  const rowTitle = rowCount === 1 ? t('1 row') : t('{n} rows', { n: rowCount });
  const sizeTitle = size === 'small' ? t('Small') : size === 'large' ? t('Large') : t('Medium');
  const coverTitle = size === 'small' ? t('Small covers') : size === 'large' ? t('Large covers') : t('Default size');
  const count = homeShelfItemLimit(key, limit);
  const maximum = maximumHomeShelfItems(key);
  const countText = allItems ? t('All') : String(count);
  // Reserve the card insets and the page margins. Longer translations can wrap between capsules.
  const space = (width - 56) / Math.max(1, fontScale);
  const compact = space < (grid ? 312 : 258);
  const showCountLabel = space >= (songs || list ? 230 : grid ? 360 : 310);

  return <>
    <View style={styles.toolbar}>
      {!songs ? <Capsule label={t('Layout')} value={layoutTitle} text={compact ? undefined : layoutTitle}
        icon={grid ? 'grid-outline' : list ? 'list-outline' : 'images-outline'}
        onPress={() => onPatch(grid ? { layout: 'rows' } : list ? { layout: 'cards' } : { layout: 'grid', rows: rowCount })} /> : null}
      {songs || grid ? <Capsule label={t('Rows per column')} text={rowTitle} value={rowTitle}
        onPress={() => onPatch({ rows: rowCount === 3 ? 1 : rowCount === 2 ? 3 : 2 })} /> : null}
      {cards && key !== 'nextPodcastEpisode' ? <Capsule icon="resize-outline"
        label={key === 'savedQueues' ? t('Card width') : t('Cover size')} value={sizeTitle}
        text={key !== 'savedQueues' && space >= (grid ? 405 : 335) ? coverTitle : sizeTitle}
        onPress={() => onPatch({ size: size === 'default' ? 'large' : size === 'large' ? 'small' : 'default' })} /> : null}
      <View style={styles.count}>
        {showCountLabel ? <Text accessible={false} style={styles.countLabel} numberOfLines={1}>{t('Items')}</Text> : null}
        <Text style={styles.number} accessibilityLabel={t('Items per section')} accessibilityValue={{ text: countText }}>{countText}</Text>
        <Capsule round icon="remove" label={t('Decrease item count')} disabled={count <= 3} onPress={() => onPatch({ limit: allItems ? maximum : count - 1 })} />
        <Capsule round icon="add" label={t('Increase item count')} disabled={!!allItems || key !== 'playlists' && count >= maximum} onPress={() => onPatch(count >= maximum ? { allItems: true } : { limit: count + 1 })} />
      </View>
    </View>
    {cards && (key === 'mostPlayedArtists' || key === 'randomArtists')
      ? <ArtistStyles artistCards={artistCards} onArtistCards={onArtistCards} /> : null}
  </>;
}

export function HomeEditorBlock({ section, preference, artistCards, onToggle, onPatch, onArrange, onArtistCards, onPlaylists, children }: BlockProps) {
  const t = useT();
  const { key, enabled } = section;
  const configurable = key !== 'listeningStats' && key !== 'listeningNow' && key !== 'dailyRecommendations';
  return (
    <EditorCard title={t(HOME_SECTION_LABEL[key])} visible={enabled} onToggle={onToggle} onArrange={onArrange}
      onEdit={key === 'playlists' ? onPlaylists : undefined} editLabel={t('Home playlist groups')}
      controls={configurable ? <ShelfControls section={section} preference={preference} onPatch={onPatch}
        artistCards={artistCards} onArtistCards={onArtistCards} /> : null}>
      {children}
    </EditorCard>
  );
}

const styles = themed((c) => ({
  card: { marginBottom: 16, paddingVertical: 10, gap: 10, borderRadius: 16, borderStyle: 'dashed', borderWidth: 1,
    borderColor: c.accent + '73', backgroundColor: c.surface + '8C' },
  hidden: { backgroundColor: c.surface + '47', borderColor: c.accent + '2E', opacity: 0.58 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: '600', color: c.text },
  handle: { width: 30, height: 30, marginStart: -6, alignItems: 'center', justifyContent: 'center' },
  toolbar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', paddingHorizontal: 12, gap: 6 },
  capsule: { minHeight: 30, minWidth: 34, maxWidth: '100%', paddingHorizontal: 9, paddingVertical: 4,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 30, backgroundColor: c.accent + '18' },
  caption: { flexShrink: 1, color: c.accent, fontSize: 12, fontWeight: '600' },
  count: { flexDirection: 'row', alignItems: 'center', marginStart: 'auto', gap: 6 },
  countLabel: { color: c.textSecondary, fontSize: 12 },
  number: { color: c.text, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'], minWidth: 18, textAlign: 'center' },
  round: { paddingHorizontal: 0, width: 30, minWidth: 30, height: 30 },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.62 },
  artistOptions: { paddingHorizontal: 12, maxWidth: 440, flexDirection: 'row', gap: 10 },
  artistOption: { flex: 1, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 6, gap: 6,
    backgroundColor: c.text + '09', borderRadius: 12, borderWidth: 1, borderColor: c.text + '14' },
  selected: { backgroundColor: c.accent + '18', borderColor: c.accent },
  artistLabel: { fontSize: 12, fontWeight: '500', color: c.text, textAlign: 'center' },
  selectedLabel: { color: c.accent, fontWeight: '700' },
  samples: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32 },
  sample: { width: 27, height: 27, borderRadius: 14, alignItems: 'center', justifyContent: 'flex-end', overflow: 'hidden' },
  portrait: { height: 32, borderRadius: 5 },
  album: { position: 'absolute', bottom: 2, end: 2, width: 9, height: 9, borderRadius: 2, borderWidth: 1,
    backgroundColor: c.background, borderColor: c.onArtwork, transform: [{ rotate: '8deg' }] },
}));
