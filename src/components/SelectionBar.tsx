/**
 * The focused selection takes the same dock slot as the mini player, so lists
 * can use the same padding in both modes. Extra actions live in the ⋯ menu.
 */
import { useIsFocused } from 'expo-router';
import { useLayoutEffect, useRef } from 'react';
import { Text } from 'react-native';

import Icon from '@/components/Icon';
import { GlassPressable, GlassSurface } from '@/components/glass';
import { MenuMorphItem } from '@/components/MenuMorphItem';
import { useMiniPlayerSlot } from '@/hooks/useScreenBottomPadding';
import { useScreenSize } from '@/hooks/useScreenSize';
import { useT } from '@/i18n';
import { AMPP_DOCK } from '@/lib/amppDock';
import { useGlassTuning } from '@/store/glassTuning';
import { useSelectionBar } from '@/store/selectionBar';
import { BOTTOM_BAR_HORIZONTAL_MARGIN, BOTTOM_BAR_MAX_WIDTH, colors, fontSize, radius, spacing, themed } from '@/theme';
import { SheetModal } from './SheetModal';

export interface SelectionAction {
  icon: keyof typeof Icon.glyphMap;
  label: string;
  onPress: () => void;
}

export function SelectionBar({
  actions,
  menu,
  count,
}: {
  /** Buttons on the bar, at most two: the rest of the room goes to ⋯. */
  actions: SelectionAction[];
  /** What goes behind ⋯, `actions` aside. Without any there is no ⋯ button. */
  menu?: SelectionAction[];
  count: number;
}) {
  const { bottom, height } = useMiniPlayerSlot();
  const { width } = useScreenSize();
  const margin = useGlassTuning((state) => state.mode === 'amPlus') ? AMPP_DOCK.margin : BOTTOM_BAR_HORIZONTAL_MARGIN;
  const inset = Math.max(margin, (width - BOTTOM_BAR_MAX_WIDTH) / 2);
  const focused = useIsFocused();
  const t = useT();
  const openMenu = useRef<() => void>(() => {});
  // Chosen in the sheet, run once it is off screen: an action clears the
  // selection, and that unmounts this bar with the sheet still inside it.
  const chosen = useRef<(() => void) | null>(null);

  const hasMenu = !!menu && menu.length > 0;
  const shown = actions.slice(0, hasMenu ? 2 : 3);
  const visible = focused && (shown.length > 0 || hasMenu);
  useLayoutEffect(() => {
    if (visible) return useSelectionBar.getState().occupy();
  }, [visible]);
  if (!visible) return null;

  return (
    <>
      <GlassSurface radius={radius.lg} variant="prominent" tint={colors.snackbar}
        style={[styles.bar, { bottom, minHeight: height, left: inset, right: inset }]}>
        {shown.map((a) => (
          <BarButton key={a.label} action={a} disabled={count === 0} onPress={a.onPress} />
        ))}
        {hasMenu ? (
          <BarButton
            action={{ icon: 'ellipsis-horizontal', label: t('More') }}
            disabled={count === 0}
            onPress={() => openMenu.current()}
          />
        ) : null}
      </GlassSurface>
      {hasMenu ? (
        <SheetModal
          openRef={openMenu}
          onClosed={() => {
            const run = chosen.current;
            chosen.current = null;
            run?.();
          }}
        >
          {(close) => (
            <>
              {menu.map((a) => (
                <MenuMorphItem
                  key={a.label}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                  accessibilityRole="button"
                  onPress={() => {
                    chosen.current = a.onPress;
                    close();
                  }}
                >
                  <Icon name={a.icon} size={24} color={colors.text} />
                  <Text style={styles.rowText}>{a.label}</Text>
                </MenuMorphItem>
              ))}
            </>
          )}
        </SheetModal>
      ) : null}
    </>
  );
}

function BarButton({
  action,
  disabled,
  onPress,
}: {
  action: { icon: keyof typeof Icon.glyphMap; label: string };
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <GlassPressable
      variant="subtle"
      style={({ pressed }) => [styles.action, (pressed || disabled) && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      disabled={disabled}
      onPress={onPress}
    >
      <Icon name={action.icon} size={22} color={colors.onSnackbar} />
      <Text style={styles.label} numberOfLines={1}>
        {action.label}
      </Text>
    </GlassPressable>
  );
}

const styles = themed((colors) => ({
  bar: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.snackbar,
    borderRadius: radius.lg,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  action: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  label: {
    color: colors.onSnackbar,
    fontSize: fontSize.xs,
    fontWeight: '500',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.md,
  },
  rowText: { color: colors.text, fontSize: fontSize.md },
}));
