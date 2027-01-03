/** Independent native layout constraints for the AMLL-inspired player. */
import { amllPlayerControlLayout, LANDSCAPE_COVER_MIN, LANDSCAPE_FOOTER, landscapeMetadataHeight } from './amllPlayerControls';
export interface AmllRect { x: number; y: number; size: number }
export interface AmllPlayerLayoutInput {
  width: number;
  viewportWidth?: number;
  /** Full window coordinates are used only by the measured portrait template. */
  viewportHeight?: number;
  topInset?: number;
  height: number;
  fontScale: number;
  showVolume: boolean;
  showQuality: boolean;
  volumeBelow?: boolean;
  hasBar?: boolean;
  lyricBar?: boolean;
  lyricHasBar?: boolean;
}
export const AMLL_TOP_PADDING = 8;
export interface AmllPlayerHeaderArea {
  top: number;
  handleBottom: number;
  bottom: number;
  columnLeft: number;
  columnRight: number;
  columnOnly: boolean;
}

/** The safe-area owner passes the already-inset viewport. */
export function amllPlayerLayout({ width, viewportWidth = width, height, viewportHeight: fullHeight = height,
  topInset = 0, fontScale, showVolume, volumeBelow, hasBar = true, lyricBar = false, lyricHasBar = true }: AmllPlayerLayoutInput) {
  const w = Math.max(1, Number.isFinite(width) ? width : 1);
  const h = Math.max(1, Number.isFinite(height) ? height : 1);
  const scale = Math.max(1, Math.min(2.5, Number.isFinite(fontScale) ? fontScale : 1));
  const horizontal = w > h && w >= 600;
  const padding = horizontal ? Math.min(36, Math.max(20, w * .045)) : 0;
  // Only landscape has an independent footer. Portrait lyrics optionally reserve
  // the exact height of the compact transport, without moving the cover frame.
  const footerHeight = horizontal && (hasBar || lyricHasBar) ? LANDSCAPE_FOOTER : 0;
  const innerWidth = Math.max(1, w - padding * 2);
  const leftWidth = horizontal ? Math.max(1, innerWidth * .45) : innerWidth;
  const metadataHeight = horizontal ? landscapeMetadataHeight(scale) : 58.1333333333 * scale;
  const compactMetadataHeight = Math.max(72, Math.ceil(42 * scale + 4));
  const controlLayout = amllPlayerControlLayout({ width: leftWidth,
    viewportWidth, viewportHeight: horizontal ? h : fullHeight, horizontal, showVolume, fontScale: scale, volumeBelow, hasBar });
  const lyricControls = !horizontal && lyricBar ? amllPlayerControlLayout({
    width: leftWidth, viewportWidth, viewportHeight: fullHeight, horizontal: false, showVolume: false,
    fontScale: scale, compactLyrics: true, hasBar: lyricHasBar,
  }) : null;
  // Quality sits between time labels rather than reserving a separate row.
  const qualityHeight = 0;
  const seekHeight = controlLayout.progressHeight;
  const volumeHeight = controlLayout.volumeHeight;
  const compactControlsHeight = controlLayout.height;
  const fullControlsHeight = controlLayout.height;
  // Spend spare height on the top gap only after allowing room for artwork.
  const headerHeight = horizontal
    ? Math.max(0, Math.min(44, h - footerHeight - metadataHeight - compactControlsHeight - 120))
    : 44;
  const viewportHeight = Math.max(1, h - headerHeight - footerHeight);
  // Leave breathing room beneath portrait controls instead of anchoring the
  // whole information group against the gesture bar. Short screens retain a
  // scrollable column, and lyrics can still occupy the complete viewport.
  // A short phone may scroll the bounded left/control column. No content is
  // silently clipped merely to preserve a desktop-style two-column ratio.
  const minimumContent = horizontal
    ? LANDSCAPE_COVER_MIN + metadataHeight + compactControlsHeight
    : Math.max(8 + compactMetadataHeight + 20 + 96 + 8 + (lyricControls ? lyricControls.height + 12 : 0),
      96 + metadataHeight + fullControlsHeight + 24);
  const referenceScale = Math.max(.7, Math.min(1.35, fullHeight / 832));
  const columnOrigin = topInset + AMLL_TOP_PADDING + headerHeight;
  const portraitMetadataTop = Math.max(112, 483.7333333333 * referenceScale - columnOrigin);
  const portraitControlsTop = Math.max(544.4 * referenceScale - columnOrigin,
    portraitMetadataTop + metadataHeight + 2.5333333334 * referenceScale);
  const contentHeight = Math.max(viewportHeight, minimumContent,
    horizontal ? 0 : portraitControlsTop + fullControlsHeight + 20 * referenceScale);
  const controlsTop = horizontal ? contentHeight - compactControlsHeight : portraitControlsTop;
  const metadataTop = horizontal ? controlsTop - metadataHeight - 8 : portraitMetadataTop;
  const portraitCoverTop = Math.max(8, 106.9333333333 * referenceScale - columnOrigin);
  const maxCover = Math.max(1, metadataTop - (horizontal ? 20 : portraitCoverTop + 40.8 * referenceScale));
  const largeSize = Math.max(1, Math.min(
    horizontal ? h * .45 : Math.min(480, w * .875),
    Math.max(1, leftWidth - (horizontal ? 24 : 0)), maxCover,
  ));
  const largeCover: AmllRect = {
    x: (leftWidth - largeSize) / 2,
    y: horizontal ? Math.max(8, (metadataTop - largeSize) / 2) : portraitCoverTop,
    size: largeSize,
  };
  const smallSize = Math.min(72, Math.max(1, innerWidth * .26));
  const metadataInset = horizontal ? 0 : w / 12;
  const smallCover: AmllRect = horizontal ? largeCover : { x: metadataInset, y: 8, size: smallSize };
  const lyricsTop = horizontal ? 0 : smallCover.y + compactMetadataHeight + 20;
  const lyricControlsTop = lyricControls ? Math.max(lyricsTop + 104, contentHeight - lyricControls.height - 12) : contentHeight;
  const lyricsHeight = horizontal ? viewportHeight : Math.max(1, lyricControlsTop - lyricsTop - 8);
  return {
    horizontal, padding, innerWidth, leftWidth, headerHeight, footerHeight,
    referenceHeight: horizontal ? h : fullHeight, controlLayout, metadataInset,
    viewportHeight, contentHeight, scrollable: contentHeight > viewportHeight + 1,
    metadataHeight, compactMetadataHeight, metadataTop, qualityHeight, seekHeight, volumeHeight, compactControlsHeight, fullControlsHeight,
    compactControlsTop: controlsTop, controlsTop,
    largeCover, coverFrame: largeCover,
    pausedCover: { x: largeCover.x + largeSize * .075, y: largeCover.y + largeSize * .075, size: largeSize * .85 },
    smallCover, lyricsTop, lyricsHeight, lyricControlsTop,
    centeredColumnLeft: horizontal ? (innerWidth - leftWidth) / 2 : 0,
  };
}

/** Bounds are local to the full safe-area view, including its padding. */
export function amllPlayerHeaderArea(
  layout: ReturnType<typeof amllPlayerLayout>, showLyrics: boolean, topInset: number, leftInset: number,
): AmllPlayerHeaderArea {
  const handleBottom = topInset + AMLL_TOP_PADDING + layout.headerHeight;
  return {
    top: topInset,
    handleBottom,
    bottom: handleBottom + (showLyrics
      ? layout.horizontal ? layout.metadataTop + layout.metadataHeight : layout.lyricsTop
      : layout.controlsTop),
    columnLeft: leftInset + layout.padding,
    columnRight: leftInset + layout.padding + layout.leftWidth,
    columnOnly: showLyrics && layout.horizontal,
  };
}

/** Decide at touch-down only; an accepted drag can continue into the lyrics. */
export function isAmllPlayerHeaderTouch(area: AmllPlayerHeaderArea, x: number, y: number, scrollOffset: number): boolean {
  'worklet';
  if (!Number.isFinite(x) || !Number.isFinite(y) || y < area.top) return false;
  if (y < area.handleBottom) return true;
  const offset = Number.isFinite(scrollOffset) ? Math.max(0, scrollOffset) : 0;
  return y < Math.max(area.handleBottom, area.bottom - offset)
    && (!area.columnOnly || (x >= area.columnLeft && x < area.columnRight));
}
