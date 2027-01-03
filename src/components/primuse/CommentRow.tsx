import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import Icon from '@/components/Icon';
import { MenuTriggerPressable } from '@/components/MenuTriggerPressable';
import { useT, type TFunction } from '@/i18n';
import { avatarUri } from '@/lib/commentAvatar';
import { compactCommentCount, type CommentPalette } from '@/lib/commentPresentation';
import type { CommentReply, SongComment } from '@/lib/songComments';

type Entry = SongComment | CommentReply;
type Props = {
  item: SongComment;
  offline: boolean;
  language: string;
  open: (item: Entry) => void;
  divider: boolean;
  palette: CommentPalette;
};

function displayName(item: Entry, t: TFunction) {
  return !item.authorName || item.authorName === 'Anonymous' ? t('Anonymous') : item.authorName;
}

function Avatar({ name, url, border }: { name: string; url?: string; border: string }) {
  const [failed, setFailed] = useState(false);
  let hue = 0;
  for (const char of name) hue = (hue * 31 + char.codePointAt(0)!) % 360;
  const initial = Array.from(name.trim())[0]?.toUpperCase() || '?';
  return <View style={styles.avatar} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <LinearGradient colors={[`hsl(${hue}, 46%, 57%)`, `hsl(${(hue + 29) % 360}, 46%, 38%)`]}
      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.initialBackdrop}>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.35} style={styles.initial}>{initial}</Text>
    </LinearGradient>
    {url && !failed ? <Image source={{ uri: url }} style={StyleSheet.absoluteFill}
      cachePolicy="memory-disk" autoplay={false} preferStatic recyclingKey={url} transition={0}
      onError={() => setFailed(true)} /> : null}
    <View style={[StyleSheet.absoluteFill, styles.ring, { borderColor: border }]} />
  </View>;
}

// Share formatters across newly mounted rows as the user scrolls.
const dates = new Map<string, Intl.DateTimeFormat>();
const relative = new Map<string, Intl.RelativeTimeFormat>();

function timeLabel(item: SongComment, language: string, t: TFunction) {
  if (item.timeText) return item.timeText;
  const time = item.timestamp;
  if (time == null || !Number.isFinite(new Date(time).getTime())) return '';
  const elapsed = Date.now() - time;
  if (elapsed >= 0 && elapsed < 7 * 86_400_000) {
    const minutes = Math.floor(elapsed / 60_000);
    if (!minutes) return t('Just now');
    const unit = minutes < 60 ? 'minute' : minutes < 1440 ? 'hour' : 'day';
    const count = Math.floor(minutes / (unit === 'day' ? 1440 : unit === 'hour' ? 60 : 1));
    if (typeof Intl.RelativeTimeFormat === 'function') {
      let formatter = relative.get(language);
      if (!formatter) {
        formatter = new Intl.RelativeTimeFormat(language, { style: 'short' });
        relative.set(language, formatter);
      }
      return formatter.format(-count, unit);
    }
    // Some Hermes versions only expose DateTimeFormat and NumberFormat.
    if (unit === 'minute') return t('{count} min ago', { count });
    if (unit === 'hour') return t('{count} hr ago', { count });
    return t('{count} d ago', { count });
  }
  let formatter = dates.get(language);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', day: 'numeric' });
    dates.set(language, formatter);
  }
  return formatter.format(time);
}

function Byline({ item, language, open, palette }: Pick<Props, 'item' | 'language' | 'open' | 'palette'>) {
  const t = useT();
  const name = displayName(item, t);
  const meta = [timeLabel(item, language, t), item.location].filter(Boolean).join(' · ');
  const badge = item.isPinned ? t('Pinned::comment') : item.badge;
  const tint = item.isPinned ? palette.accent : palette.orange;
  return <View style={styles.byline}>
    <View style={styles.identity}>
      <View style={styles.authorLine}>
        <Text numberOfLines={1} style={[styles.author, { color: palette.primary }]}>{name}</Text>
        {badge ? <View style={styles.badge}>
          <View style={[StyleSheet.absoluteFill, styles.badgeTint, { backgroundColor: tint }]} />
          <Text numberOfLines={1} style={[styles.tag, { color: tint }]}>{badge}</Text>
        </View> : null}
      </View>
      {meta ? <Text numberOfLines={1} style={[styles.meta, { color: palette.tertiary }]}>{meta}</Text> : null}
    </View>
    {item.likedCount && item.likedCount > 0 ? <View style={styles.likes} accessible
      accessibilityLabel={t('Likes: {count}', { count: item.likedCount })}>
      <Icon name="thumbs-up-outline" size={12} color={palette.tertiary} />
      <Text style={[styles.count, { color: palette.tertiary }]}>{compactCommentCount(item.likedCount, language)}</Text>
    </View> : null}
    <MenuTriggerPressable accessibilityRole="button" hitSlop={9} accessibilityLabel={t('Comment actions for {name}', { name })}
      style={({ pressed }) => [styles.menu, pressed && styles.pressed]} onPress={() => open(item)}>
      <Icon name="ellipsis-horizontal" size={16} color={palette.tertiary} />
    </MenuTriggerPressable>
  </View>;
}

/** Bound work for untrusted, very long comments while the native text layout
 * determines the actual line breaks at the user's font scale. */
function mayWrap(content: string) {
  let width = 0, breaks = 0;
  for (const char of content) {
    if (char === '\n') breaks++;
    width += char.codePointAt(0)! >= 0x2e80 ? 2 : 1;
    if (width > 190 || breaks > 4) return true;
  }
  return false;
}

function Disclosure({ expanded, toggle, more, color }: {
  expanded: boolean; toggle: () => void; more: string; color: string;
}) {
  const t = useT();
  return <Pressable accessibilityRole="button" accessibilityState={{ expanded }}
    onPress={toggle} hitSlop={5} style={styles.disclosure}>
    <Text style={[styles.link, { color }]}>{expanded ? t('Show less') : more}</Text>
  </Pressable>;
}

function MainText({ content, palette }: { content: string; palette: CommentPalette }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const [long, setLong] = useState(() => mayWrap(content));
  const preview = !expanded && content.length > 720 ? content.slice(0, 720).replace(/[\uD800-\uDBFF]$/, '') + '…' : content;
  return <View style={styles.message}>
    <Text style={[styles.body, { color: palette.primary }]} numberOfLines={expanded ? undefined : 6}
      onTextLayout={long ? undefined : ({ nativeEvent }) => {
        const lines = nativeEvent.lines;
        if (lines.length > 6 || (lines.length === 6 && lines.reduce((size, line) => size + line.text.length, 0) < content.length)) setLong(true);
      }}>{preview}</Text>
    {long && <Disclosure expanded={expanded} toggle={() => setExpanded(!expanded)}
      color={palette.accent} more={t('Show more')} />}
  </View>;
}

function Replies({ replies, open, palette }: Pick<Props, 'open' | 'palette'> & { replies: CommentReply[] }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const remaining = replies.length - 2;
  return <View style={[styles.thread, { backgroundColor: palette.subtle }]}>
    {(expanded ? replies : replies.slice(0, 2)).map(reply => {
      const name = displayName(reply, t);
      return <Pressable key={reply.id} onLongPress={() => open(reply)}
        accessibilityActions={[{ name: 'longpress', label: t('Comment actions for {name}', { name }) }]}
        onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'longpress') open(reply); }}
        style={styles.reply}>
        <View style={styles.replyHeader}>
          <Text style={[styles.replyName, { color: palette.primary }]}>{name}</Text>
          {reply.replyToAuthorName ? <Text style={[styles.meta, { color: palette.tertiary }]}>
            {t('Replying to {name}', { name: reply.replyToAuthorName })}
          </Text> : null}
        </View>
        <Text style={[styles.replyText, { color: palette.secondary }]}>{reply.content}</Text>
      </Pressable>;
    })}
    {remaining > 0 && <Disclosure expanded={expanded} toggle={() => setExpanded(!expanded)} color={palette.accent}
      more={remaining === 1 ? t('View 1 more reply') : t('View {count} more replies', { count: remaining })} />}
  </View>;
}

export const CommentRow = memo(function CommentRow({ item, offline, language, open, divider, palette }: Props) {
  const t = useT();
  const avatar = offline ? undefined : avatarUri(item.avatarURL);
  return <>
    <Pressable accessible={false} style={styles.row} onLongPress={() => open(item)}>
      <Avatar key={avatar ?? 'offline'} name={displayName(item, t)} url={avatar} border={palette.divider} />
      <View style={styles.column}>
        <Byline item={item} language={language} open={open} palette={palette} />
        <MainText key={item.id} content={item.content} palette={palette} />
        {item.replies.length > 0 && <Replies key={`replies-${item.id}`} replies={item.replies} open={open} palette={palette} />}
      </View>
    </Pressable>
    {divider && <View style={[styles.divider, { backgroundColor: palette.divider }]} />}
  </>;
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, paddingHorizontal: 18, paddingVertical: 14 },
  column: { flex: 1, gap: 6 },
  avatar: { marginTop: 1, width: 34, height: 34, borderRadius: 17, overflow: 'hidden' },
  initialBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  initial: { color: 'rgba(255,255,255,0.94)', fontSize: 14, fontWeight: '600' },
  ring: { borderRadius: 17, borderWidth: 0.5 },
  byline: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  identity: { flex: 1, gap: 2 },
  authorLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  author: { flexShrink: 1, fontSize: 15, lineHeight: 20, fontWeight: '600', opacity: 0.92 },
  badge: { maxWidth: '46%', paddingHorizontal: 6, paddingVertical: 1.5 },
  badgeTint: { opacity: 0.14, borderRadius: 20 },
  tag: { fontSize: 10, lineHeight: 13, fontWeight: '600' },
  meta: { fontSize: 11, lineHeight: 14, flexShrink: 1 },
  likes: { flexDirection: 'row', alignItems: 'center', minHeight: 22, gap: 3 },
  count: { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  menu: { width: 24, height: 22, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.55 },
  message: { gap: 4 },
  body: { fontSize: 15, lineHeight: 22.5 },
  disclosure: { alignSelf: 'flex-start', paddingTop: 1 },
  link: { fontSize: 12, lineHeight: 17, fontWeight: '600' },
  thread: { borderRadius: 10, marginTop: 2, paddingVertical: 9, paddingHorizontal: 11, gap: 6 },
  reply: { gap: 2 },
  replyHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 4, flexWrap: 'wrap' },
  replyName: { fontSize: 12, lineHeight: 16, fontWeight: '600', opacity: 0.86, flexShrink: 1 },
  replyText: { fontSize: 13, lineHeight: 19 },
  divider: { height: 0.5, marginStart: 63, marginEnd: 18 },
});
