import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MINI_PLAYER_GAP, MINI_PLAYER_HEIGHT, spacing, TAB_BAR_BOTTOM_GAP, TAB_BAR_HEIGHT } from '@/theme';
import { useGlassTuning } from '@/store/glassTuning';
import { useSelectionBar } from '@/store/selectionBar';
import { AMPP_DOCK } from '@/lib/amppDock';
import { useMiniPlayerShown, useTabBarShown } from './useTabBar';

/**
 * Bottom space that a list or scroll view must reserve to avoid being covered
 * by the floating MiniPlayer (and, where there is one, by the navigation bar).
 *
 * Replaces the fixed SCREEN_BOTTOM_PADDING constant, which ignored the bottom
 * safe area: with 3-button navigation (or large screens/fonts) that inset grows
 * and the MiniPlayer would end up covering the last item.
 *
 * The calculation mirrors the MiniPlayer position in `GlobalMiniPlayer`: above
 * the navigation bar wherever there is one, and at the bottom otherwise.
 */
export function useScreenBottomPadding(): number {
  const { bottom, height } = useMiniPlayerSlot();
  return bottom + height + spacing.md;
}

export function useMiniPlayerSlot(): { bottom: number; height: number } {
  const insets = useSafeAreaInsets();
  const withBar = useTabBarShown();
  const amPlus = useGlassTuning((state) => state.mode === 'amPlus');
  const miniBottom = withBar ? insets.bottom + (amPlus
    ? AMPP_DOCK.bottomGap + AMPP_DOCK.navigationHeight + AMPP_DOCK.gap
    : TAB_BAR_BOTTOM_GAP + TAB_BAR_HEIGHT + MINI_PLAYER_GAP) : insets.bottom + spacing.sm;
  return { bottom: miniBottom, height: amPlus ? AMPP_DOCK.miniHeight : MINI_PLAYER_HEIGHT };
}

/**
 * Toasts and other overlays clear the MiniPlayer slot if it contains a player
 * or selection actions. The list padding reserves that slot even when empty.
 */
export function useFloatingBottom(): number {
  const { bottom, height } = useMiniPlayerSlot();
  const withMini = useMiniPlayerShown();
  const selecting = useSelectionBar((state) => state.visible);
  return bottom + (withMini || selecting ? height : 0) + spacing.md;
}
