/** Show/hide and reorder the library's filters, without changing its page style. */
import { GlassSwitch } from '@/components/glass';
import { SettingsReorderItem, SettingsReorderRow } from '@/components/SettingsReorderItem';
import { ScreenHeader, SettingsSafeArea } from '@/components/SettingsUI';
import { useLiquidDockScrollHandler } from '@/hooks/useLiquidDock';
import { useScreenBottomPadding } from '@/hooks/useScreenBottomPadding';
import { centredPadding, useScreenSize } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { useSettings, type LibraryChip, type LibraryChipKey } from '@/store/settings';
import { colors, fontSize, spacing, themed, useTheme } from '@/theme';
import { Text } from 'react-native';
import ReorderableList, { type ReorderableListReorderEvent } from 'react-native-reorderable-list';

const LABEL: Record<LibraryChipKey, string> = {
  playlists: 'Playlists', albums: 'Albums', artists: 'Artists', podcasts: 'Podcasts',
};

function ChipRow({ chip }: { chip: LibraryChip }) {
  const t = useT(), { accent } = useTheme();
  const setChip = useSettings((state) => state.setLibraryChip);
  return <SettingsReorderRow label={t(LABEL[chip.key])}>
    <GlassSwitch accessibilityLabel={t(LABEL[chip.key])} value={chip.enabled} onValueChange={(value) => setChip(chip.key, value)}
      trackColor={{ false: colors.control, true: accent }} thumbColor={colors.knob} />
  </SettingsReorderRow>;
}

export default function LibraryChipsSettings() {
  useTheme();
  const t = useT(), { width } = useScreenSize();
  const bottomPad = useScreenBottomPadding(), dockScroll = useLiquidDockScrollHandler();
  const chips = useSettings((state) => state.libraryChips);
  const setChips = useSettings((state) => state.setLibraryChips);
  return <SettingsSafeArea>
    <ScreenHeader title={t('Your library chips')} />
    <Text style={[styles.hint, { paddingHorizontal: centredPadding(width, spacing.lg) }]}>{t('Drag to reorder, toggle to show or hide.')}</Text>
    <ReorderableList data={chips} onScroll={dockScroll} shouldUpdateActiveItem
      keyExtractor={(item) => item.key} renderItem={({ item, index }) => (
        <SettingsReorderItem index={index} count={chips.length}>
          <ChipRow chip={item} />
        </SettingsReorderItem>
      )}
      contentContainerStyle={{ paddingBottom: bottomPad, paddingHorizontal: centredPadding(width, spacing.lg) }}
      onReorder={({ from, to }: ReorderableListReorderEvent) => {
        if (from === to || from < 0 || to < 0 || from >= chips.length || to >= chips.length) return;
        const next = chips.slice(), [moved] = next.splice(from, 1);
        next.splice(to, 0, moved); setChips(next);
      }} />
  </SettingsSafeArea>;
}

const styles = themed((palette) => ({
  hint: { color: palette.textSecondary, fontSize: fontSize.sm, lineHeight: 20, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
}));
