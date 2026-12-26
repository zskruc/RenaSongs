/**
 * Settings › Explore sections: which pills are at the top of Explore, and in
 * what order.
 *
 * The same draggable list the Home chips and the navigation bar use, switches
 * and all. Unlike the Home chips, the last one on cannot be turned off: those
 * can all go and the row simply disappears, while Explore is the only way into
 * the whole of a library, so a tab with no chips is a catalogue with no way in.
 * It is the same floor the navigation bar puts under Home and the library
 * settings put under the last library.
 *
 * Every section is listed whether or not this profile can reach it (see the
 * hint below), and the tab still leaves out what it has no answer for: a
 * Jellyfin account has no folder tree, and offline there are no stations.
 */
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { GlassSwitch } from '@/components/glass';
import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { Text } from 'react-native';
import ReorderableList, { type ReorderableListReorderEvent } from 'react-native-reorderable-list';

import { ScreenHeader, SettingsSafeArea } from '@/components/SettingsUI';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { useSettings, type ExploreSection, type ExploreSectionKey } from '@/store/settings';
import { useToast } from '@/store/toast';
import {
  colors,
  fontSize,
  spacing,
  SCREEN_BOTTOM_PADDING,
  themed,
  useTheme,
} from '@/theme';

/** Each section's label, as an i18n key. The same ones the tab draws. */
const LABEL: Record<ExploreSectionKey, string> = {
  playlists: 'Playlists',
  albums: 'Albums',
  artists: 'Artists',
  songs: 'Songs',
  genres: 'Genres',
  radio: 'Radio',
  podcasts: 'Podcasts',
  folders: 'Folders',
  downloaded: 'Downloaded',
};

function SectionRow({
  section,
  onToggle,
}: {
  section: ExploreSection;
  onToggle: (value: boolean) => void;
}) {
  const t = useT();
  // From the store, not `colors.accent`: without subscription the switch would
  // keep the previous accent while the screen stays mounted.
  const { accent } = useTheme();
  return (
    <SettingsReorderRow label={t(LABEL[section.key])}>
      <GlassSwitch
        accessibilityLabel={t(LABEL[section.key])}
        value={section.enabled}
        onValueChange={onToggle}
        trackColor={{ false: colors.control, true: accent }}
        thumbColor={colors.knob}
      />
    </SettingsReorderRow>
  );
}

export default function ExploreSectionsSettings() {
  const dockScroll = useLiquidDockScrollHandler();
  // Repaints on a change of appearance or accent: a stack keeps this screen
  // mounted while you are on another one, out of reach of anything else.
  useTheme();
  const bottomPad = useScreenBottomPadding();
  const { width } = useScreenSize();
  const t = useT();
  const sections = useSettings((s) => s.exploreSections);
  const setSections = useSettings((s) => s.setExploreSections);
  const setSection = useSettings((s) => s.setExploreSection);
  const toast = useToast((s) => s.show);
  const enabledCount = sections.filter((s) => s.enabled && s.key !== 'downloaded').length;

  /** The last one on stays on: see the note at the top of the file. */
  function toggle(key: ExploreSectionKey, value: boolean) {
    if (key !== 'downloaded' && !value && enabledCount <= 1) {
      toast(t('Keep at least one section on'));
      return;
    }
    setSection(key, value);
  }

  return (
    <SettingsSafeArea>
      <ScreenHeader title={t('Explore sections')} />
      {/* Every section is listed, including the ones this profile cannot reach:
          what is stored is a preference about any profile, and a Jellyfin
          account rearranging the list an offline one comes back to is the kind
          of surprise nobody asked for (#114). */}
      <Text style={[styles.hint, { paddingHorizontal: centredPadding(width, spacing.lg) }]}>{t('Drag to reorder, toggle to show or hide.')}</Text>
      <ReorderableList
        onScroll={dockScroll}
        data={sections}
        shouldUpdateActiveItem
        keyExtractor={(item) => item.key}
        renderItem={({ item, index }) => (
          <SettingsReorderItem index={index} count={sections.length}>
            <SectionRow section={item} onToggle={(v) => toggle(item.key, v)} />
          </SettingsReorderItem>
        )}
        onReorder={({ from, to }: ReorderableListReorderEvent) => {
          if (from === to || from < 0 || to < 0 || from >= sections.length || to >= sections.length) return;
          const next = sections.slice();
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          setSections(next);
        }}
        contentContainerStyle={[
          styles.list,
          // Centred once the screen is wider than a list wants to be, like
          // every other settings screen (#131).
          { paddingBottom: bottomPad, paddingHorizontal: centredPadding(width, spacing.lg) },
        ]}
      />
    </SettingsSafeArea>
  );
}

const styles = themed((colors) => ({
  hint: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    lineHeight: 20,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  list: { paddingHorizontal: spacing.lg, paddingBottom: SCREEN_BOTTOM_PADDING },
}));
