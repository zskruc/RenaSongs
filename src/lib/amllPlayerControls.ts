/**
 * SPDX-License-Identifier: AGPL-3.0-only
 * Compact native layout for AMLL controls, commit 5fee356362353dbb24ce9bea3a62536478040de7.
 * Source and modifications: THIRD_PARTY_NOTICES.md; full license: licenses/AMLL-AGPL-3.0.txt.
 */
import type { PlayerAction } from './playerControlLayout';

export type AmllTransportAction = 'previous' | 'toggle' | 'next';
export type AmllBottomAction = 'lyrics' | 'output' | 'queue';

const valid = (value: number, fallback: number) => Number.isFinite(value) && value > 0 ? value : fallback;

export function amllControlVisuals(viewportWidth: number, viewportHeight: number, horizontal: boolean) {
  const width = valid(viewportWidth, 360), height = valid(viewportHeight, 640);
  const skipInkSize = !horizontal ? width <= 480 ? 36 : 44
    : height <= 512 ? 24 : height <= 768 ? 34 : 44;
  const playInkSize = !horizontal ? width <= 480 ? 46 : 60
    : height <= 512 ? 22 : height <= 768 ? 32 : 44;
  // These SVG viewBoxes include whitespace: keep the original path geometry,
  // compensating only image bounds to recover the former native visual sizes.
  return { skipGlyphSize: skipInkSize * 134 / 84, playGlyphSize: playInkSize * 38 / 34.1406,
    utilityGlyphSize: 36, utilitySelectedGlyphSize: 24, utilitySize: 48, utilityGap: 32 };
}

// The landscape cover and its margins share a column with the controls.
export const LANDSCAPE_COVER_MIN = 44 + 20 + 8;
export const LANDSCAPE_FOOTER = 48;
export const landscapeMetadataHeight = (scale: number) => Math.ceil(58.1333333333 * scale);

export function amllPlayerControlLayout({ width, viewportWidth = width, viewportHeight, horizontal, showVolume, fontScale = 1,
  volumeBelow = false, hasBar = true, compactLyrics = false }: {
  width: number;
  viewportWidth?: number;
  viewportHeight: number;
  horizontal: boolean;
  showVolume: boolean;
  fontScale?: number;
  volumeBelow?: boolean;
  hasBar?: boolean;
  compactLyrics?: boolean;
}) {
  const availableWidth = valid(width, 1);
  const height = valid(viewportHeight, 640);
  const scale = Math.max(1, Math.min(2.5, valid(fontScale, 1)));
  // Preserve the original anchors even when the two outer slots are empty.
  const actions: AmllTransportAction[] = ['previous', 'toggle', 'next'];
  const referenceColumns = 5;
  const contentWidth = Math.max(availableWidth, referenceColumns * 44);
  const referenceScale = Math.max(.7, Math.min(1.35, height / 832));
  const progressHeight = 44 + Math.ceil(16 * scale);
  const volumeHeight = showVolume ? 44 : 0;
  // Keep the cover, title, time, volume and shortcuts in view on phones
  // rotated to landscape, without reducing touch targets below 44 dp.
  const landscapeBudget = height - LANDSCAPE_COVER_MIN - landscapeMetadataHeight(scale)
    - progressHeight - volumeHeight - LANDSCAPE_FOOTER;
  const transportButtonSize = horizontal ? Math.max(44, Math.min(96, contentWidth * .18, landscapeBudget))
    : contentWidth >= 344 ? Math.min(68, 2 * (contentWidth * .2211805556 - Math.max(22, contentWidth * .0625)) - 44)
      : Math.max(44, Math.min(60, contentWidth / 5));
  // Keep the reference's main three centers (85 / 192 / 299 on a 384dp
  // phone). Both outer slots have at least a 44dp hit target.
  const centers = !horizontal && contentWidth >= 344
    ? [contentWidth * .2211805556, contentWidth / 2, contentWidth * .7788194444]
    : actions.map((_, index) => horizontal
      ? transportButtonSize / 2 + (index + 1) * (contentWidth - transportButtonSize) / 4
      : (index + 1.5) * contentWidth / referenceColumns);
  const slots = actions.map((action, index) => {
    return { action, left: centers[index] - transportButtonSize / 2, top: 0, size: transportButtonSize };
  });
  const visuals = amllControlVisuals(viewportWidth, height, horizontal);
  const auxiliaryHeight = horizontal || !hasBar ? 0 : visuals.utilitySize;
  const below = horizontal || (volumeBelow && showVolume);
  const transportTop = horizontal || compactLyrics ? progressHeight : Math.max(
    (below ? 112 : 129.8) * referenceScale - transportButtonSize / 2,
    progressHeight + (below ? 4 : volumeHeight + (showVolume ? 8 : 0)));
  const transportHeight = transportButtonSize;
  const transportEnd = transportTop + transportHeight;
  const volumeTop = below ? transportEnd : progressHeight;
  const mainEnd = below ? volumeTop + volumeHeight : transportEnd;
  const auxiliaryTop = horizontal ? 0 : compactLyrics ? mainEnd + 4
    : Math.max(228.6 * referenceScale - auxiliaryHeight / 2, mainEnd + (below ? 4 : 16));
  const fullHeight = auxiliaryHeight ? auxiliaryTop + auxiliaryHeight : mainEnd;
  const edgeSize = 44;
  const edgeInset = Math.max(0, Math.min(slots[0].left - edgeSize, contentWidth / 16 - edgeSize / 2));
  const edges = {
    leading: edgeInset, trailing: contentWidth - edgeInset - edgeSize,
    top: (transportHeight - edgeSize) / 2, size: edgeSize,
  };
  return {
    height: fullHeight,
    contentWidth, scrollable: contentWidth > availableWidth,
    progressHeight, transportHeight, transportButtonSize, transportPaddingTop: 0,
    transportTop, auxiliaryTop, volumeTop,
    ...visuals, auxiliaryHeight, volumeHeight, volumeBottomPadding: 0, slots, edges,
    rows: ['progress', ...(!below && showVolume ? ['volume'] : []), 'transport',
      ...(below && showVolume ? ['volume'] : []), ...(auxiliaryHeight ? ['auxiliary'] : [])],
  };
}

const ORIGINAL_BAR: PlayerAction[] = ['lyrics', 'output', 'queue'];

/** Keep the source's output-left landscape footer for the original trio.
 * Explicitly reordered rows follow the user's physical order in both orientations. */
export function amllBottomActionLayout(width: number, horizontal: boolean, viewportWidth = width, viewportHeight = 840,
  actions: readonly PlayerAction[] = ORIGINAL_BAR) {
  const availableWidth = valid(width, 1);
  const { utilitySize: size, utilityGlyphSize: glyphSize, utilitySelectedGlyphSize: selectedGlyphSize,
    utilityGap } = amllControlVisuals(viewportWidth, viewportHeight, horizontal);
  const count = actions.length;
  const original = horizontal && count === 3 && actions.every((a, i) => a === ORIGINAL_BAR[i]);
  const contentWidth = Math.max(availableWidth, size * count + (original ? utilityGap : 0));
  const gap = Math.min(utilityGap * 2, (contentWidth - size * count) / (count + 1));
  const span = size * count + gap * Math.max(0, count - 1);
  const slots: { action: PlayerAction; left: number; size: number }[] = original ? [
    { action: 'output', left: 0, size },
    { action: 'lyrics', left: contentWidth - size * 2 - utilityGap, size },
    { action: 'queue', left: contentWidth - size, size },
  ] : actions.map((action, index) => ({
    action, size,
    left: count === 3 && !horizontal && contentWidth >= 240
      ? [88.933 / 384, .5, 295.067 / 384][index] * contentWidth - size / 2
      : (contentWidth - span) / 2 + index * (size + gap),
  }));
  return { contentWidth, scrollable: contentWidth > availableWidth, height: count ? size : 0, glyphSize, selectedGlyphSize, slots };
}

export function amllMoreButtonSize(viewportWidth: number, viewportHeight: number) {
  const width = valid(viewportWidth, 360);
  const height = valid(viewportHeight, 640);
  if (height >= width) return 28;
  return width <= 1000 ? Math.max(32, Math.min(width * .05, height * .04)) : Math.max(24, height * .035);
}
