/**
 * Album row for lists: small cover art, name, and artist. The list-mode
 * sibling of `AlbumCard`; until now it only existed loose inside the Library.
 *
 * The pin is optional because pinning belongs to the Library: when browsing
 * there are no pinned items to show.
 */
import { DetailLink } from '@/components/DetailLink';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import Icon from '@/components/Icon';
import { COVER, coverArtUrl, type Album } from '@/api/data';
import { usePressFeedback } from '@/hooks/usePressFeedback';
import { useAppleMusicStyle } from '@/hooks/useAppleMusicStyle';
import { appleMusicStyles } from '@/theme/appleMusic';
import { haptic } from '@/lib/haptics';
import { useMediaMenu } from '@/store/mediaMenu';
import { useSettings } from '@/store/settings';
import { artistNameLabel } from '@/lib/artistNameDisplay';
import { fontSize, spacing, themed, useTheme } from '@/theme';
import { bump } from '@/lib/perfLog';
import { albumEditionPresentation } from '@/lib/albumEdition';
import { Cover } from './Cover';
import { ExplicitBadge, useExplicitBadge } from './ExplicitBadge';

interface Props {
  album: Album;
  /** Marks the album as pinned, with a pin next to the artist. */
  pinned?: boolean;
  dimmed?: boolean;
  downloaded?: boolean;
}

export function AlbumRow({ album, pinned, dimmed, downloaded }: Props) {
  bump('render · AlbumRow');
  const openMenu = useMediaMenu((s) => s.open);
  // Subscribed, not read straight off `colors`: without it the pin would keep
  // the previous accent while the screen stays mounted.
  const { accent } = useTheme();
  const explicit = useExplicitBadge(album.explicitStatus);
  const press = usePressFeedback();
  const appleMusic = useAppleMusicStyle();
  const spacious = useSettings((s) => s.listDensity === 'spacious');
  const editionDisplay = useSettings((s) => s.albumEditionDisplay);
  const { title, edition } = albumEditionPresentation(album.name, album.version, editionDisplay);
  const artist = artistNameLabel(album.artist, useSettings(s => s.artistNameDisplay), album);
  const subtitle = edition && artist ? `${edition} · ${artist}` : edition ?? artist;

  // The fade sits outside the Link: its child is handed to a `Slot`, which
  // refuses an array of styles, and an animated one cannot be flattened into
  // the single object it wants.
  return (
    <Animated.View style={press.style}>
      <DetailLink kind="album" id={album.id} asChild>
        <Pressable
          style={StyleSheet.flatten([styles.row, appleMusic && appleMusicStyles.mediaRow, spacious && styles.spacious, dimmed && { opacity: 0.4 }])}
          onPressIn={press.onPressIn}
          onPressOut={press.onPressOut}
          onLongPress={() => {
            haptic('light');
            openMenu({ kind: 'album', album });
          }}
        >
          <Cover uri={coverArtUrl(album.coverArt ?? album.id, COVER.thumb)} size={spacious ? 64 : 56} style={appleMusic ? appleMusicStyles.cover : undefined} />
          <View style={[styles.info, appleMusic && appleMusicStyles.rowInfo]}>
            <Text style={[styles.name, appleMusic && appleMusicStyles.rowTitle]} numberOfLines={1}>
              {title}
            </Text>
            {subtitle || pinned || explicit || downloaded ? (
              <View style={styles.subLine}>
                {downloaded ? <Icon name="arrow-down-circle" size={14} color={accent} /> : null}
                {pinned ? (
                  <Icon name="pin" size={13} color={accent} />
                ) : null}
                <ExplicitBadge status={album.explicitStatus} />
                {subtitle ? (
                  <Text style={[styles.sub, appleMusic && appleMusicStyles.rowSubtitle]} numberOfLines={1}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        </Pressable>
      </DetailLink>
    </Animated.View>
  );
}

const styles = themed((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  spacious: { paddingVertical: 11 },
  info: { flex: 1 },
  name: { color: colors.text, fontSize: fontSize.md, fontWeight: '500' },
  subLine: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  sub: { color: colors.textSecondary, fontSize: fontSize.xs, flexShrink: 1 },
  // The MCI pin icon is vertical; rotated 45° it looks like Spotify's.
}));
