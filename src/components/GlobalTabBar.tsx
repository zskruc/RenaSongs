/**
 * The navigation bar, for the whole app (#96).
 *
 * A stack can get deep: an artist, one of its albums, another artist off a
 * track, a genre from there, and Home is five taps back. With "Always show the
 * navigation bar" on, this puts every tab within one tap of anywhere, and that
 * tap also clears the stack it was covering.
 *
 * It is the only bar there is. The tabs navigator draws none of its own
 * (`tabBar={() => null}` in the tabs layout) and this is rendered next to the
 * Stack, like `GlobalMiniPlayer`: one bar owns its state across routes.
 * Two would have to be kept looking identical by
 * hand, and the handover showed as a blink of empty space in the middle of
 * every back animation.
 *
 * Search has its own glass circle on the right; the other tabs share a capsule.
 */
import Icon from '@/components/Icon';
import { useNavigationContainerRef, useRouter, useSegments } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, I18nManager, Pressable, StyleSheet, Text, View, type PressableProps } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { useBarBlur } from '@/components/BarBlur';
import { FloatingGlassBackdrop } from '@/components/glass';
import { isLiquidGlassAvailable, LiquidGlassTabsView, restoreNativeDockScrollTarget, updateNativeDockProgress, updateNativeTabsMotion } from '../../modules/liquid-glass';

import { usePlayerDockUnderlay, useTabBarShown } from '@/hooks/useTabBar';
import { PlayerDockUnderlay, usePlayerDockMaterialReady } from './PlayerDockUnderlay';
import { COMPACT_DOCK_GAP, COMPACT_DOCK_SIZE, useLiquidDock } from '@/hooks/useLiquidDock';
import { useScreenSize } from '@/hooks/useScreenSize';
import { motion } from '@/theme/motion';
import { useT } from '@/i18n';
import { rememberTab, requestSearchFocus, reselectTab, tabOrigin, TABS, type TabSegment } from '@/lib/tabOrigin';
import { getActiveTabJumpAction } from '@/lib/tabNavigation';
import { useLiquidTabsPress } from '@/hooks/useLiquidTabsPress';
import { useRetainedDockProgress } from '@/hooks/useRetainedDockProgress';
import { getCompactNavigationContentStyle, getLiquidDockGeometry } from '@/lib/liquidDock';
import { AMPP_DOCK, amppExpandedAlpha, amppProgress, amppSearchAlpha, amppSprungProgress, getAmppControls, getAmppDockGeometry, getAmppSlotTranslation } from '@/lib/amppDock';
import { useSettings } from '@/store/settings';
import { resolveGlassProfile, useGlassTuning } from '@/store/glassTuning';
import { glassMaterialTuningMask } from '@/lib/glassMaterialTuning';
import { BOTTOM_BAR_HORIZONTAL_MARGIN, BOTTOM_BAR_MAX_WIDTH, TAB_BAR_BOTTOM_GAP, TAB_BAR_HEIGHT, useTheme, useThemeMode } from '@/theme';

const ICONS: Record<string, 'home' | 'search' | 'library' | 'albums' | 'settings'> = {
  index: 'home',
  search: 'search',
  library: 'library',
  explore: 'albums',
  options: 'settings',
};

// Same critically damped tracking and soft shape springs as the upstream tabs.
const SELECTION_SPRING = { damping: 63.25, stiffness: 1000, mass: 1, reduceMotion: motion.reduceMotion.decorative };
const INNER_GAP = 4;
const HORIZONTAL_INSET = 12;

function NavigationItem({
  showLabels, glassPressed, amPlus, onPressedChange, onPressIn, onPressOut, ...props
}: Omit<PressableProps, 'style'> & {
  showLabels: boolean;
  glassPressed: boolean;
  amPlus: boolean;
  onPressedChange?: (pressed: boolean) => void;
}) {
  return (
    <Pressable
      {...props}
      style={[styles.item, amPlus && { borderRadius: AMPP_DOCK.navigationHeight / 2 - INNER_GAP }, !showLabels && styles.itemIconOnly, glassPressed && styles.pressedItem]}
      onPressIn={(event) => {
        onPressedChange?.(true);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        onPressedChange?.(false);
        onPressOut?.(event);
      }}
    />
  );
}

/** Keep each glyph/text layer sharp while its slot follows the narrowing native panel. */
function NavigationSlot({ amPlus, index, count, rowWidth, rtl, progress, children }: {
  amPlus: boolean; index: number; count: number; rowWidth: number; rtl: boolean;
  progress: SharedValue<number>; children: ReactNode;
}) {
  const style = useAnimatedStyle(() => {
    if (!amPlus) return {};
    return { transform: [{ translateX: getAmppSlotTranslation(rowWidth, index, count, rtl, progress.get()) }] };
  });
  return amPlus ? <Animated.View pointerEvents="box-none" style={[{ flex: 1 }, style]}>{children}</Animated.View> : <>{children}</>;
}

export function GlobalTabBar() {
  const insets = useSafeAreaInsets();
  const colors = useTheme();
  const dark = useThemeMode() === 'dark';
  const rtl = I18nManager.isRTL;
  const reduceMotion = useReducedMotion();
  const { width: screenWidth } = useScreenSize();
  const dock = useLiquidDock();
  const { compact: targetCompact, uiCompact: dockCompactTarget,
    expand, hasSearch: dockHasSearch, enabled: dockEnabled, scope: dockScope,
    nativeInput, nativeInputHost, requestNativeCompact, uiScope: dockUiScope, generation: dockGeneration, notifyCompact } = dock;
  const navigationOverrides = useGlassTuning((s) => s.mode === 'amPlus' ? s.amPlusOverrides.navigation : s.overrides.navigation);
  const glassMode = useGlassTuning((s) => s.mode);
  const amPlus = glassMode === 'amPlus';
  const navHeight = amPlus ? AMPP_DOCK.navigationHeight : TAB_BAR_HEIGHT;
  const compactSize = amPlus ? AMPP_DOCK.compactSize : COMPACT_DOCK_SIZE;
  const outerMargin = amPlus ? AMPP_DOCK.margin : BOTTOM_BAR_HORIZONTAL_MARGIN;
  const bottomGap = amPlus ? AMPP_DOCK.bottomGap : TAB_BAR_BOTTOM_GAP;
  const horizontalInset = amPlus ? AMPP_DOCK.tabInset : HORIZONTAL_INSET;
  const iconSize = amPlus ? AMPP_DOCK.iconSize : 30;
  const glass = resolveGlassProfile('navigation', dark, navigationOverrides, glassMode);
  const router = useRouter();
  const navigationRef = useNavigationContainerRef();
  const t = useT();
  const segments = useSegments() as string[];
  const shown = useTabBarShown();
  const queueCover = segments[0] === 'queue' || segments[0] === 'song-comments';
  const underlay = usePlayerDockUnderlay(shown);
  const underlayMaterial = usePlayerDockMaterialReady(underlay.reveal);
  // Opening the player resets the provider for its new route. Keep the last
  // visible dock geometry during this bar's existing fade-out transition.
  const [lastDockTarget, setLastDockTarget] = useState({ compact: targetCompact, hasSearch: dockHasSearch });
  if (shown && (lastDockTarget.compact !== targetCompact || lastDockTarget.hasSearch !== dockHasSearch)) {
    setLastDockTarget({ compact: targetCompact, hasSearch: dockHasSearch });
  }
  const compact = shown ? targetCompact : lastDockTarget.compact;
  const hasSearch = shown ? dockHasSearch : lastDockTarget.hasSearch;
  const dockProgress = useRetainedDockProgress(shown, dock);
  // Mirror the collapse intent. A row that is visible and interactive during
  // expansion can navigate without waiting for the spring to reach exactly 0.
  // JS taps must not synchronously read a UI-thread shared value.
  const dockNavigationBlocked = useRef(compact);
  const updateDockNavigationBlocked = useCallback((blocked: boolean) => {
    dockNavigationBlocked.current = blocked;
  }, []);
  useLayoutEffect(() => {
    if (compact) dockNavigationBlocked.current = true;
  }, [compact]);
  // A collapse intent still makes the first tap expand the dock. Once that
  // intent is cleared, expandedInteractive owns the row's hit eligibility.
  useAnimatedReaction(() => dockCompactTarget.get(), (blocked, previous) => {
    if (blocked !== previous) scheduleOnRN(updateDockNavigationBlocked, blocked);
  });
  // It is also the bar of the tab screens (the tabs navigator draws none):
  // the blur only works from out here (`BarBlur`). The setting only decides
  // where else it shows.
  const blur = useBarBlur('tabs');
  const bottomTabs = useSettings((s) => s.bottomTabs);
  const appleMusic = useSettings((s) => s.uiStyle === 'appleMusic');
  const showLabels = useSettings((s) => s.showTabLabels);
  const root = segments[0];
  const inTabs = root === '(tabs)' || root === undefined;
  const liveSelectionTarget = inTabs ? 1 : .38;
  const retainSelection = underlay.reveal || underlay.returning;
  const [lastSelectionTarget, setLastSelectionTarget] = useState(liveSelectionTarget);
  if (shown && !retainSelection && lastSelectionTarget !== liveSelectionTarget) {
    setLastSelectionTarget(liveSelectionTarget);
  }
  const selectionTarget = retainSelection ? lastSelectionTarget : liveSelectionTarget;
  // Where a stack opened from here would belong; the back arrow reads the same
  // thing to know where to let you out (see `tabOrigin`).
  if (inTabs) rememberTab(segments[1]);
  const origin = tabOrigin();
  const current = inTabs ? origin : null;
  // A pushed page still belongs to the tab it opened from. Keep that tab's
  // accent/selected state, while `current` only controls main-screen reselects.
  const selectedSegment = current ?? origin;
  const enabledTabs = bottomTabs
    .filter((tab) => tab.enabled)
    .map(({ key }) => TABS.find((tab) => tab.segment === key))
    .filter((tab): tab is (typeof TABS)[number] => !!tab);
  const searchTab = enabledTabs.find((tab) => tab.segment === 'search');
  // AM++ puts Search at the expanded row's end and only detaches it on collapse.
  const mainTabs = enabledTabs.filter((tab) => tab.segment !== 'search');
  const tabs = amPlus && searchTab ? [...mainTabs, searchTab] : mainTabs;
  const tabOrder = tabs.map((tab) => tab.segment).join(',');
  // The gesture always uses expanded coordinates. Measuring the morphing
  // capsule with onLayout would send a JS state update on every layout frame.
  const fullWidth = Math.min(BOTTOM_BAR_MAX_WIDTH, Math.max(compactSize, screenWidth - outerMargin * 2));
  const geometry = amPlus ? getAmppDockGeometry(fullWidth, tabs.length, hasSearch, rtl)
    : getLiquidDockGeometry(fullWidth, navHeight, compactSize, COMPACT_DOCK_GAP, hasSearch, rtl);
  const searchExpandedWidth = amPlus
    ? Math.min(fullWidth, Math.max(compactSize, (fullWidth - horizontalInset * 2) / Math.max(1, tabs.length))) : navHeight;
  const navigationOffsetX = geometry.navigationOffsetX;
  const barWidth = geometry.navigationWidth;
  const baseMargin = Math.max(outerMargin, (screenWidth - BOTTOM_BAR_MAX_WIDTH) / 2);
  const [glassPressed, setGlassPressed] = useState(false);
  const tabWidth = tabs.length > 0 ? Math.max(0, barWidth - horizontalInset * 2) / tabs.length : 0;
  const selectedIndex = tabs.findIndex((tab) => tab.segment === selectedSegment);
  const [lastMainTab, setLastMainTab] = useState(tabs[selectedIndex]?.segment ?? tabs[0]?.segment);
  if (selectedIndex >= 0 && tabs[selectedIndex].segment !== lastMainTab) setLastMainTab(tabs[selectedIndex].segment);
  const selectedTab = tabs[selectedIndex] ?? tabs.find((tab) => tab.segment === lastMainTab) ?? tabs[0];
  const compactTab = amPlus && selectedTab?.segment === 'search' ? mainTabs[0] ?? selectedTab : selectedTab;
  const [amPlusInteraction, setAmPlusInteraction] = useState({ expanded: true, search: false });
  useAnimatedReaction(
    () => amPlus ? [amppExpandedAlpha(dockProgress.get()) > 0.5, amppSearchAlpha(dockProgress.get()) > 0.5] : null,
    (value, previous) => {
      if (value && (!previous || value[0] !== previous[0] || value[1] !== previous[1]))
        scheduleOnRN(setAmPlusInteraction, { expanded: value[0], search: value[1] });
    },
  );
  const expandedInteractive = amPlus ? amPlusInteraction.expanded : !compact;
  const compactInteractive = amPlus ? !amPlusInteraction.expanded : compact;
  const searchInteractive = !amPlus || amPlusInteraction.search;
  const tabCount = tabs.length;
  const selectionPosition = useSharedValue(0);
  const selectionDestination = useSharedValue(-1);
  const selectionOpacity = useSharedValue(0);
  const pressProgress = useSharedValue(0);
  const scaleX = useSharedValue(1);
  const scaleY = useSharedValue(1);
  const dragVelocity = useSharedValue(0);
  const panelOffset = useSharedValue(0);
  const routeSelection = useSharedValue(0);
  const dragFinished = useSharedValue(false);
  const dragging = useSharedValue(false);
  const panOwnsPress = useSharedValue(false);
  const geometryGeneration = useSharedValue(0);
  const geometryGenerationRef = useRef(0);
  const dragGeneration = useSharedValue(0);
  const tapGeneration = useSharedValue(0);
  const selectionRequest = useSharedValue(0);
  const deliveredRequest = useRef(0);
  const selectTabRef = useRef<(index: number, allowReselect?: boolean) => void>(() => {});
  useLayoutEffect(() => () => {
    geometryGenerationRef.current++;
    selectTabRef.current = () => {};
  }, []);
  const positioned = useRef(false);
  const nativeMotionHost = useSharedValue(0);
  const latestMotionHost = useRef(0);
  const lastNativeMotion = useSharedValue<number[]>([]);
  const motionEnabled = useSharedValue(false);
  const { press, release, releasePending, releaseFrameReady } = useLiquidTabsPress({
    count: tabCount, amPlus, reduceMotion, pressProgress, scaleX, scaleY, dragVelocity,
    panelOffset, selectionPosition, selectionDestination, dragging,
  });
  useLayoutEffect(() => {
    // A rotation, changed layout style, hidden bar, or reordered tabs invalidates a gesture that
    // started with different coordinates. It must not select an old index.
    const nextGeneration = ++geometryGenerationRef.current;
    scheduleOnUI(() => {
      geometryGeneration.set(nextGeneration);
      dragging.set(false);
      panOwnsPress.set(false);
      dragFinished.set(false);
      pressProgress.set(0);
      scaleX.set(1);
      scaleY.set(1);
      dragVelocity.set(0);
      panelOffset.set(0);
      releasePending.set(false);
      releaseFrameReady.set(0);
      scheduleOnRN(setGlassPressed, false);
    });
  }, [tabWidth, tabOrder, shown, compact, amPlus, geometryGeneration, dragging, panOwnsPress, dragFinished, pressProgress, scaleX, scaleY, dragVelocity, panelOffset, releasePending, releaseFrameReady]);
  useLayoutEffect(() => {
    if (tabWidth <= 0 || selectedIndex < 0) {
      selectionOpacity.set(withTiming(0, { duration: motion.duration.exit }));
      return;
    }
    const target = rtl ? tabs.length - 1 - selectedIndex : selectedIndex;
    const animate = positioned.current && !reduceMotion;
    positioned.current = true;
    scheduleOnUI(() => {
      const routeChanged = routeSelection.get() !== target;
      routeSelection.set(target);
      // Pointer activation already starts this spring on the UI thread. Route
      // commits remain authoritative for accessibility and external navigation.
      if (selectionDestination.get() !== target) {
        // Accessibility/external navigation and a corrected destination still
        // receive the source press/shape. A matching pointer activation already
        // owns both this destination and its release, so it does not pulse twice.
        if (animate && routeChanged && shown && expandedInteractive && dockProgress.get() <= .001) press();
        selectionDestination.set(target);
        selectionPosition.set(animate ? withSpring(target, SELECTION_SPRING) : target);
        if (animate && routeChanged) release();
      }
      // The revealed dock belongs to the covered route. Player segments must
      // not dim its original selection and start a second fade after route pop.
      selectionOpacity.set(retainSelection ? selectionTarget
        : withTiming(selectionTarget, { duration: motion.duration.exit }));
    });
  }, [tabWidth, selectedIndex, tabs.length, selectionTarget, retainSelection, routeSelection, selectionDestination, selectionPosition, selectionOpacity, reduceMotion, rtl, shown, expandedInteractive, dockProgress, press, release]);
  const selectionStyle = useAnimatedStyle(() => {
    const progress = Math.max(0, Math.min(1, dockProgress.value));
    return {
      width: tabWidth,
      // Unsupported platforms use endpoint geometry rather than native morph.
      opacity: amPlus ? selectionOpacity.value * amppExpandedAlpha(progress)
        : compact ? 0 : selectionOpacity.value * (1 - progress),
      transform: [{ translateX: (selectionPosition.value - (rtl ? tabs.length - 1 : 0)) * tabWidth },
        { scaleX: scaleX.value }, { scaleY: scaleY.value }],
    };
  });
  // Dispatch the prepared values in the same mapper pass as the foreground.
  // An extra RAF would read derived progress before the next mapper update,
  // leaving the native material a frame behind. Last values stay outside
  // prepare so dispatch cannot trigger its own reaction or an idle frame loop.
  useAnimatedReaction(() => motionEnabled.value ? [nativeMotionHost.value,
    selectionPosition.value, pressProgress.value, scaleX.value, scaleY.value,
    dragVelocity.value, panelOffset.value,
    selectionOpacity.value * (amPlus ? amppExpandedAlpha(dockProgress.value) : 1 - amppProgress(dockProgress.value)),
    amPlus ? amppSprungProgress(dockProgress.value) : amppProgress(dockProgress.value)] : null, (motionState) => {
    if (!motionState || !updateNativeTabsMotion || motionState[0] <= 0) return;
    const previous = lastNativeMotion.value;
    if (previous.length === motionState.length && motionState.every((value, index) => value === previous[index])) return;
    // A dock-only frame does not change the selected lens. In particular, the
    // AM++ spring keeps moving after the selector has faded completely out.
    // Do not create a native mutable snapshot for the same eight tab values.
    let tabsChanged = previous.length !== motionState.length;
    for (let i = 0; !tabsChanged && i < 8; i++) tabsChanged = previous[i] !== motionState[i];
    const tabsAccepted = !tabsChanged || updateNativeTabsMotion(motionState[0], motionState[1], motionState[2], motionState[3], motionState[4],
      motionState[5], motionState[6], motionState[7]);
    const dockChanged = previous[0] !== motionState[0] || previous[8] !== motionState[8];
    const dockAccepted = !dockChanged || updateNativeDockProgress?.(motionState[0], motionState[8]);
    if (tabsAccepted && dockAccepted) lastNativeMotion.set(motionState);
  });

  const foregroundShadow = amPlus ? {} : {
    textShadowColor: dark ? 'rgba(0,0,0,0.65)' : 'rgba(255,255,255,0.85)',
    textShadowOffset: { width: 0, height: dark ? 1 : 0 },
    textShadowRadius: dark ? 2 : 1.5,
  };
  /**
   * Going, rather than gone.
   *
   * This bar is drawn after the Stack, so it is over everything, the player
   * included — which is why it has to take itself off screen for the screens
   * that cover the app. It used to do that the instant the route changed,
   * while the modal still had its ~165 ms of animation to run: the strip it
   * had been covering was left showing the list rows underneath, and the way
   * into the player began with a hole.
   *
   * Fading rather than timing the disappearance to the animation. A fixed wait
   * is wrong in both directions and only one of them is recoverable: too short
   * leaves the hole again, too long puts the navigation bar on top of the
   * player. Fading, being early or late by a few frames costs a little more or
   * a little less of something already almost transparent.
   */
  const fade = useSharedValue(1);
  // The blur redraws every frame it is on screen, invisible or not, so it goes
  // once the bar has faded out.
  const [blurOn, setBlurOn] = useState(shown);
  const materialOn = !queueCover && (blurOn || underlay.reveal);
  useEffect(() => {
    motionEnabled.set((shown || underlayMaterial) && materialOn && isLiquidGlassAvailable);
    return () => { motionEnabled.set(false); };
  }, [shown, underlayMaterial, materialOn, motionEnabled]);
  if (shown && !blurOn) setBlurOn(true);
  const visible = shown || underlay.reveal || underlay.returning;
  useLayoutEffect(() => {
    // Once the outgoing bar is unmounted, restore the opacity before it can
    // mount again. A newly mounted bar must not depend on a later style flush.
    fade.value = visible || !blurOn
      ? 1
      : withTiming(0, { duration: motion.duration.exit }, (done) => {
          if (done) scheduleOnRN(setBlurOn, false);
        });
  }, [visible, blurOn, fade]);
  const fadeStyle = useAnimatedStyle(() => ({ opacity: underlay.reveal || underlay.returning ? 1 : fade.value }));
  const searchDockStyle = useAnimatedStyle(() => ({
    // One opacity owner: Reanimated applies animated styles by update order,
    // so a resumed fade must never reveal Search inside the expanded capsule.
    opacity: (underlay.reveal || underlay.returning ? 1 : fade.value) * (amPlus ? amppSearchAlpha(dockProgress.value) : 1),
    transform: [{ translateX: amPlus ? 0 : geometry.searchTranslationX * amppProgress(dockProgress.value) }],
  }), [geometry.searchTranslationX, amPlus, underlay.reveal, underlay.returning]);
  const expandedContentStyle = useAnimatedStyle(() => ({
    opacity: amPlus ? amppExpandedAlpha(dockProgress.value) : 1 - amppProgress(dockProgress.value),
  }));
  const compactContentStyle = useAnimatedStyle(() => getCompactNavigationContentStyle(
    amPlus, dockProgress.value, fullWidth, searchExpandedWidth, navHeight, compactSize,
  ));
  const expandedSearchIconTop = amPlus ? (navHeight - iconSize) / 2 : showLabels ? 10 : (navHeight - iconSize) / 2;
  const searchIconStyle = useAnimatedStyle(() => {
    const progress = amppProgress(dockProgress.value);
    if (amPlus) {
      const controls = getAmppControls(fullWidth, searchExpandedWidth, dockProgress.value);
      return { transform: [
        { translateX: (searchExpandedWidth - controls.searchWidth) / 2 },
        { translateY: controls.top + (controls.height - iconSize) / 2 - expandedSearchIconTop },
      ] };
    }
    return { transform: [
      { translateX: (compactSize - navHeight) / 2 * progress },
      { translateY: (navHeight - compactSize + (compactSize - iconSize) / 2 - expandedSearchIconTop) * progress },
    ] };
  }, [expandedSearchIconTop, amPlus, fullWidth, searchExpandedWidth, navHeight, compactSize, iconSize]);

  /** Leaves for a tab, dropping the screens piled on top of it. */
  const go = (href: string, segment: TabSegment) => {
    if (inTabs && navigationRef.isReady()) {
      const action = getActiveTabJumpAction(navigationRef.getRootState(), segment);
      if (action) {
        // Expo Router's URL API queues navigation until a later React effect.
        // An existing tab can switch directly in the current event instead.
        navigationRef.dispatch(action);
        return;
      }
    }
    // `canDismiss`, not `canGoBack`: inside the tabs there is history to go
    // back to but no stack to pop, and asking for it anyway is the navigator
    // warning about POP_TO_TOP going unhandled.
    if (router.canDismiss()) router.dismissAll();
    router.navigate(href);
  };

  const selectTab = (index: number, allowReselect = true) => {
    const tab = tabs[index];
    if (!tab || !shown) return;
    if (tab.segment === 'search') {
      if (current === 'search') reselectTab('search');
      else requestSearchFocus();
      expand();
      go(tab.href, tab.segment);
      return;
    }
    if (allowReselect && current === tab.segment) reselectTab(tab.segment);
    go(tab.href, tab.segment);
  };
  useLayoutEffect(() => {
    selectTabRef.current = (index, allowReselect) => {
      if (index < 0) { if (shown) expand(); }
      else selectTab(index, allowReselect);
    };
  });
  const selectFromGesture = useCallback((index: number, allowReselect: boolean, generation: number, request: number) => {
    // Geometry changes invalidate queued indices; a newer delivered activation
    // cannot be undone by an old UI callback arriving after it.
    if (generation !== geometryGenerationRef.current || request <= deliveredRequest.current) return;
    deliveredRequest.current = request;
    selectTabRef.current(index, allowReselect);
  }, []);
  const tabsPan = Gesture.Pan()
    .enabled(shown && expandedInteractive && tabWidth > 0 && tabs.length > 1)
    .activeOffsetX([-6, 6])
    .failOffsetY([-8, 8])
    .onBegin(() => {
      if (dockCompactTarget.get()) {
        dragGeneration.set(-1);
        return;
      }
      dragGeneration.set(geometryGeneration.value);
      dragFinished.set(false);
      dragging.set(false);
      panOwnsPress.set(false);
    })
    .onStart(() => {
      if (dragGeneration.value !== geometryGeneration.value) return;
      dragging.set(true);
      panOwnsPress.set(true);
      scheduleOnRN(setGlassPressed, true);
      press(true);
    })
    .onUpdate((event) => {
      if (dragGeneration.value !== geometryGeneration.value) return;
      const liveWidth = amPlus ? barWidth + (compactSize - barWidth) * amppProgress(dockProgress.get()) : barWidth;
      const liveTabWidth = amPlus ? Math.max(1, (liveWidth - horizontalInset * 2) / tabs.length) : tabWidth;
      const target = Math.max(0, Math.min(tabs.length - 1, (event.x - horizontalInset) / liveTabWidth - 0.5));
      selectionDestination.set(target);
      selectionPosition.set(reduceMotion ? target : withSpring(target, SELECTION_SPRING));
      if (!reduceMotion) {
        dragVelocity.set(Math.max(-10, Math.min(10, event.velocityX / tabWidth / Math.max(1, tabs.length - 1))));
        const fraction = Math.max(-1, Math.min(1, event.translationX / barWidth));
        panelOffset.set(4 * Math.sign(fraction) * (1 - Math.pow(1 - Math.abs(fraction), 3)));
      }
    })
    // eslint-disable-next-line react-hooks/refs -- RNGH invokes this after native release; the scheduled RN callback reads refs later.
    .onEnd((event, success) => {
      if (!success || dragGeneration.value !== geometryGeneration.value) return;
      const liveWidth = amPlus ? barWidth + (compactSize - barWidth) * amppProgress(dockProgress.get()) : barWidth;
      const liveTabWidth = amPlus ? Math.max(1, (liveWidth - horizontalInset * 2) / tabs.length) : tabWidth;
      const physicalIndex = Math.max(0, Math.min(tabs.length - 1, Math.round((event.x - horizontalInset) / liveTabWidth - 0.5)));
      dragFinished.set(true);
      selectionDestination.set(physicalIndex);
      selectionPosition.set(reduceMotion ? physicalIndex : withSpring(physicalIndex, SELECTION_SPRING));
      const logicalIndex = rtl ? tabs.length - 1 - physicalIndex : physicalIndex;
      const request = selectionRequest.get() + 1;
      selectionRequest.set(request);
      scheduleOnRN(selectFromGesture, logicalIndex, false, dragGeneration.get(), request);
    })
    .onFinalize(() => {
      // Vertical pulls and system interruptions give the glass back to the
      // actual route; a completed horizontal drag keeps its chosen destination.
      const wasDragging = dragging.get();
      dragging.set(false);
      if (wasDragging) scheduleOnRN(setGlassPressed, false);
      // A failed Pan is an ordinary tap's pending recognizer. Its Tap owns
      // release, so it cannot shrink the lens before the tap retargets it.
      if (!wasDragging || dragGeneration.value !== geometryGeneration.value) return;
      if (wasDragging && !dragFinished.value) {
        selectionDestination.set(routeSelection.value);
        selectionPosition.set(reduceMotion ? routeSelection.value : withSpring(routeSelection.value, SELECTION_SPRING));
      }
      release();
    });
  const tabsTap = Gesture.Tap()
    .enabled(shown && expandedInteractive && tabWidth > 0 && tabs.length > 0)
    .maxDeltaX(6)
    .maxDeltaY(8)
    // Match Pressable's hold-to-release semantics instead of Tap's 500 ms cap.
    .maxDuration(2_147_483_647)
    .onBegin(() => {
      tapGeneration.set(geometryGeneration.get());
      panOwnsPress.set(false);
      if (!dockCompactTarget.get()) press();
    })
    // eslint-disable-next-line react-hooks/refs -- RNGH invokes this after native release; the scheduled RN callback reads refs later.
    .onEnd((event, success) => {
      if (!success || tapGeneration.get() !== geometryGeneration.get()) return;
      if (dockCompactTarget.get()) {
        const request = selectionRequest.get() + 1;
        selectionRequest.set(request);
        scheduleOnRN(selectFromGesture, -1, false, tapGeneration.get(), request);
        return;
      }
      const liveWidth = amPlus ? barWidth + (compactSize - barWidth) * amppProgress(dockProgress.get()) : barWidth;
      const liveTabWidth = amPlus ? Math.max(1, (liveWidth - horizontalInset * 2) / tabs.length) : tabWidth;
      const physicalIndex = Math.max(0, Math.min(tabs.length - 1, Math.round((event.x - horizontalInset) / liveTabWidth - 0.5)));
      selectionDestination.set(physicalIndex);
      selectionPosition.set(reduceMotion ? physicalIndex : withSpring(physicalIndex, SELECTION_SPRING));
      const request = selectionRequest.get() + 1;
      selectionRequest.set(request);
      scheduleOnRN(selectFromGesture, rtl ? tabs.length - 1 - physicalIndex : physicalIndex,
        true, tapGeneration.get(), request);
    })
    .onFinalize(() => {
      if (!panOwnsPress.get() && tapGeneration.get() === geometryGeneration.get()) release();
    });

  /* eslint-disable react-hooks/preserve-manual-memoization -- Reanimated shared values remain mutable on the UI runtime; the React compiler is disabled for this app. */
  const restoreMotionHost = useCallback((hostId?: number) => {
    if (hostId !== undefined) {
      if (hostId <= latestMotionHost.current) return;
      latestMotionHost.current = hostId;
    }
    const nextGeneration = ++geometryGenerationRef.current;
    scheduleOnUI(() => {
      // A delayed readiness event must not rebind a host superseded by a
      // newer focus/attachment cycle. Tokens increase for the native process.
      if (hostId !== undefined && hostId < nativeMotionHost.get()) return;
      geometryGeneration.set(nextGeneration);
      dragging.set(false);
      panOwnsPress.set(false);
      dragFinished.set(false);
      pressProgress.set(0);
      scaleX.set(1);
      scaleY.set(1);
      dragVelocity.set(0);
      panelOffset.set(0);
      releasePending.set(false);
      releaseFrameReady.set(0);
      selectionDestination.set(routeSelection.get());
      selectionPosition.set(routeSelection.get());
      lastNativeMotion.set([]);
      if (hostId !== undefined) {
        nativeMotionHost.set(hostId);
        nativeInputHost.set(hostId);
        if (nativeInput) restoreNativeDockScrollTarget?.(hostId, dockUiScope.get(), dockCompactTarget.get());
      }
      if (dockCompactTarget.get() !== targetCompact)
        scheduleOnRN(notifyCompact, dockCompactTarget.get(), dockGeneration.get());
    });
    setGlassPressed(false);
  }, [geometryGeneration, dragging, panOwnsPress, dragFinished, pressProgress, scaleX, scaleY,
    dragVelocity, panelOffset, releasePending, releaseFrameReady, selectionPosition, selectionDestination,
    lastNativeMotion, nativeMotionHost, nativeInputHost, nativeInput, dockUiScope, dockCompactTarget, dockGeneration, notifyCompact, routeSelection, targetCompact]);
  /* eslint-enable react-hooks/preserve-manual-memoization */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', () => restoreMotionHost());
    return () => subscription.remove();
  }, [restoreMotionHost]);

  // The queue replaces the player's clipped underlay. Its native glass must
  // leave with that clip, before an inherited fade can paint over the queue.
  if (queueCover || (!visible && !blurOn) || (tabs.length === 0 && !searchTab)) return null;
  return (
    <PlayerDockUnderlay active={underlay.reveal}>
    {tabs.length > 0 ? (
    <Animated.View
      // Nothing to press once it is on its way out, so a tap meant for the
      // screen taking over does not land on a bar that is no longer there.
      pointerEvents={shown ? 'box-none' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      collapsable={false}
      style={[
        styles.frame,
        { bottom: insets.bottom + bottomGap, width: barWidth,
          height: navHeight,
          start: rtl ? screenWidth - baseMargin - navigationOffsetX - barWidth : baseMargin + navigationOffsetX },
        fadeStyle,
      ]}
    >
      <View style={[styles.shell, { borderRadius: navHeight / 2 }]} pointerEvents="box-none">
        <GestureDetector gesture={Gesture.Exclusive(tabsPan, tabsTap)}>
        <View collapsable={false} style={[styles.bar, { borderRadius: navHeight / 2 }]} pointerEvents={expandedInteractive ? 'auto' : 'box-none'}>
          {materialOn ? isLiquidGlassAvailable && tabs.length > 0 ? (
            <LiquidGlassTabsView style={StyleSheet.absoluteFill} radius={navHeight / 2}
              materialPreset={amPlus ? 'amPlus' : glassMode === 'kyantDefault' ? 'tabs' : 'custom'}
              materialTuningMask={amPlus ? glassMaterialTuningMask(navigationOverrides) : 0}
              tabAccentColor={amPlus ? colors.accent : undefined}
              dockScrollEnabled={shown && dockEnabled && nativeInput}
              dockScrollScope={dockScope} dockScrollCollapsed={compact}
              onDockCollapseIntent={(event) => requestNativeCompact(event.nativeEvent.collapsed, event.nativeEvent.scope)}
              dockRole={amPlus ? 'navigation' : undefined} dockRowWidth={amPlus ? fullWidth : undefined}
              tabsCount={tabs.length} tabHorizontalInset={horizontalInset} tabVerticalInset={INNER_GAP}
              dockCompactWidth={compactSize} dockCompactHeight={compactSize}
              dockCompactOffsetX={geometry.compactNavigationOffsetX}
              onMotionHostReady={(event) => restoreMotionHost(event.nativeEvent.hostId)}
              blur={blur ? glass.blur : 0} refraction={blur ? glass.refraction : 0}
              refractionHeight={blur ? glass.refractionHeight : 0}
              highlightWidth={glass.highlightWidth} highlightOpacity={glass.highlightOpacity}
              depthEffect={glass.depthEffect} chromaticAberration={glass.chromaticAberration}
              tintColor={glass.tintColor ?? colors.surface} tintOpacity={blur ? glass.tintOpacity : 1}
              dark={dark} enabled={!underlay.reveal || underlayMaterial} />
          ) : <View pointerEvents="none" style={[styles.fallbackMaterial,
            { width: compact ? compactSize : barWidth, height: compact ? compactSize : navHeight,
              start: rtl && compact ? barWidth - compactSize : 0 }]}>
              <FloatingGlassBackdrop radius={navHeight / 2} tint={colors.surface} blurred={blur} />
            </View> : null}
          {materialOn && !isLiquidGlassAvailable && tabWidth > 0 && selectedIndex >= 0 ? (
            <Animated.View pointerEvents="none" collapsable={false} style={[styles.selection, { start: horizontalInset, borderRadius: navHeight / 2 - INNER_GAP }, selectionStyle]}>
              <FloatingGlassBackdrop appearance="selection" radius={navHeight / 2 - INNER_GAP} tint={colors.surface} blurred={blur} />
            </Animated.View>
          ) : null}
          <View style={[styles.contentClip, { borderRadius: navHeight / 2 }]} pointerEvents={expandedInteractive ? 'box-none' : 'none'}
            accessibilityElementsHidden={!expandedInteractive} importantForAccessibility={expandedInteractive ? 'auto' : 'no-hide-descendants'}>
          <Animated.View style={[styles.items, { width: barWidth - horizontalInset * 2,
            start: horizontalInset, height: navHeight - INNER_GAP * 2 }, expandedContentStyle]}>
          {/* The user's order, and only the ones they kept (Settings › Appearance
              › Navigation bar). `TABS` stays the catalogue: it is what says where
              each one goes and what it is called. */}
          {tabs.map((tab, index) => {
              const here = selectedSegment === tab.segment;
              const color = here ? colors.accent : colors.text;
              return (
                <NavigationSlot key={tab.href} amPlus={amPlus} index={index} count={tabs.length}
                  rowWidth={fullWidth} rtl={rtl} progress={dockProgress}>
                <NavigationItem
                  // Same height without the names, so nothing else has to move: the
                  // icons just sit in the middle of it.
                  showLabels={showLabels}
                  amPlus={amPlus}
                  glassPressed={glassPressed && index === selectedIndex}
                  // Pointer feedback belongs to the UI Pan/Tap session;
                  // Pressability below remains the accessibility/keyboard path.
                  accessibilityRole="tab"
                  accessibilityState={{ selected: here }}
                  accessibilityLabel={t(appleMusic && tab.segment === 'library' ? 'Library' : tab.label)}
                  onPress={(event) => {
                    // Physical taps belong to the UI recognizer. Android's
                    // accessibility click has no touch identifier and keeps
                    // this ordinary Pressable activation path.
                    if (event?.nativeEvent?.identifier !== undefined) return;
                    if (!expandedInteractive || dockNavigationBlocked.current) {
                      expand();
                      return;
                    }
                    // Already here: this is the second press, which is a screen's to
                    // answer (Search puts the cursor in its box). Still navigates,
                    // since there may be a stack on top to drop.
                    selectTab(index);
                  }}
                >
                  <View style={[styles.iconBox, { width: iconSize, height: iconSize }]}>
                    <Icon
                      name={here ? ICONS[tab.segment] : `${ICONS[tab.segment]}-outline`}
                      size={iconSize}
                      color={color}
                      style={foregroundShadow}
                    />
                  </View>
                  {showLabels ? (
                    <Text style={[styles.label, here && styles.selectedLabel, amPlus && { fontSize: AMPP_DOCK.labelSize, fontWeight: '500' }, { color }, foregroundShadow]} numberOfLines={1}>
                      {t(appleMusic && tab.segment === 'library' ? 'Library' : tab.shortLabel ?? tab.label)}
                    </Text>
                  ) : null}
                </NavigationItem>
                </NavigationSlot>
              );
            })}
          </Animated.View>
          </View>
          <Animated.View pointerEvents={compactInteractive ? 'box-none' : 'none'}
            accessibilityElementsHidden={!compactInteractive} importantForAccessibility={compactInteractive ? 'auto' : 'no-hide-descendants'}
            style={[styles.compactContent, { start: rtl ? barWidth - compactSize : 0, width: compactSize, height: compactSize }, compactContentStyle]}>
            <Pressable style={[styles.compactButton, { borderRadius: compactSize / 2 }]} accessibilityRole="button"
              accessibilityLabel={`${t(appleMusic && compactTab.segment === 'library' ? 'Library' : compactTab.label)}, ${t('Navigation bar')}`}
              onPress={expand}>
              <Icon name={ICONS[compactTab.segment]} size={iconSize} color={amPlus && selectedSegment === 'search' ? colors.text : colors.accent} style={foregroundShadow} />
            </Pressable>
          </Animated.View>
        </View>
        </GestureDetector>
      </View>
    </Animated.View>
    ) : null}
    {hasSearch && searchTab && materialOn ? (
      <Animated.View pointerEvents={shown && searchInteractive ? 'box-none' : 'none'} collapsable={false}
        accessibilityElementsHidden={!shown || !searchInteractive} importantForAccessibility={shown && searchInteractive ? 'auto' : 'no-hide-descendants'}
        style={[styles.searchFrame, { bottom: insets.bottom + bottomGap,
          start: rtl ? screenWidth - baseMargin - geometry.searchOffsetX - searchExpandedWidth
            : baseMargin + geometry.searchOffsetX, width: searchExpandedWidth, height: navHeight }, searchDockStyle]}>
        <View pointerEvents="box-none" collapsable={false} style={styles.searchCircle}>
          {(!underlay.reveal || underlayMaterial) ? <FloatingGlassBackdrop radius={navHeight / 2} tint={colors.surface} blurred={blur}
            dockProgress={dockProgress} dockExpandedWidth={searchExpandedWidth}
            dockRole={amPlus ? 'search' : undefined} dockRowWidth={amPlus ? fullWidth : undefined}
            dockCompactWidth={compactSize} dockCompactHeight={compactSize}
            dockCompactOffsetX={amPlus ? searchExpandedWidth - compactSize : undefined} /> : null}
          <Pressable style={[styles.searchButton, { width: amPlus ? compactSize : compact ? compactSize : navHeight,
            height: amPlus ? compactSize : compact ? compactSize : navHeight,
            start: amPlus ? undefined : rtl && compact ? navHeight - compactSize : 0,
            right: amPlus ? 0 : undefined }]} accessibilityRole="tab"
            accessibilityState={{ selected: selectedSegment === 'search' }} accessibilityLabel={t('Search')}
            onPress={() => {
              if (current === 'search') reselectTab('search');
              else requestSearchFocus();
              expand();
              go(searchTab.href, searchTab.segment);
            }} />
          <Animated.View pointerEvents="none" style={[styles.searchIcon,
            { top: expandedSearchIconTop, left: (searchExpandedWidth - iconSize) / 2, width: iconSize, height: iconSize }, searchIconStyle]}>
            <Icon name="search" size={iconSize} color={selectedSegment === 'search' ? colors.accent : colors.text} style={foregroundShadow} />
          </Animated.View>
          {showLabels && !amPlus ? <Animated.View pointerEvents="none" style={[styles.searchLabel, expandedContentStyle]}>
            <Text style={[styles.label, selectedSegment === 'search' && styles.selectedLabel,
              { color: selectedSegment === 'search' ? colors.accent : colors.text }, foregroundShadow]} numberOfLines={1}>
              {t('Search')}
            </Text>
          </Animated.View> : null}
        </View>
      </Animated.View>
    ) : null}
    </PlayerDockUnderlay>
  );
}

const styles = StyleSheet.create({
  frame: {
    position: 'absolute',
    overflow: 'visible',
  },
  shell: {
    width: '100%',
    height: '100%',
    borderRadius: TAB_BAR_HEIGHT / 2,
    overflow: 'visible',
  },
  bar: {
    height: '100%',
    borderRadius: TAB_BAR_HEIGHT / 2,
    // The upstream pressed lens grows beyond the resting capsule; its native
    // material clips to its own outline without clipping that elastic shape.
    overflow: 'visible',
  },
  contentClip: {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
    borderRadius: TAB_BAR_HEIGHT / 2,
    overflow: 'hidden',
  },
  items: {
    position: 'absolute',
    top: INNER_GAP,
    height: TAB_BAR_HEIGHT - INNER_GAP * 2,
    flexDirection: 'row',
  },
  compactContent: {
    position: 'absolute', bottom: 0,
    width: COMPACT_DOCK_SIZE, height: COMPACT_DOCK_SIZE,
  },
  fallbackMaterial: { position: 'absolute', bottom: 0 },
  compactButton: {
    position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: COMPACT_DOCK_SIZE / 2,
  },
  searchFrame: {
    position: 'absolute',
    width: TAB_BAR_HEIGHT,
    height: TAB_BAR_HEIGHT,
    borderRadius: TAB_BAR_HEIGHT / 2,
    overflow: 'visible',
  },
  searchCircle: {
    width: '100%',
    height: '100%',
    overflow: 'visible',
  },
  searchButton: { position: 'absolute', bottom: 0, borderRadius: TAB_BAR_HEIGHT / 2 },
  searchIcon: { position: 'absolute', left: (TAB_BAR_HEIGHT - 30) / 2, width: 30, height: 30 },
  searchLabel: { position: 'absolute', left: 2, right: 2, top: 40, alignItems: 'center' },
  selection: {
    position: 'absolute',
    start: HORIZONTAL_INSET,
    top: INNER_GAP,
    bottom: INNER_GAP,
    borderRadius: TAB_BAR_HEIGHT / 2 - INNER_GAP,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: TAB_BAR_HEIGHT / 2 - INNER_GAP,
    paddingHorizontal: 2,
    gap: 0,
  },
  itemIconOnly: { gap: 0 },
  pressedItem: { transform: [{ scale: 1.2 }] },
  iconBox: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, fontWeight: '500' },
  selectedLabel: { fontWeight: '700' },
});
