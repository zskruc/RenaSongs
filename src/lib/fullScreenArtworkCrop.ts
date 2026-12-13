export type PlayerArtworkFocus = { x: number; y: number; aspect: number };

/** Position in Expo Image's available movement range, keeping faces above the controls. */
export function playerArtworkCrop(focus: PlayerArtworkFocus | null, viewportAspect: number): { left: string; top: string } {
  function position(point: number, visible: number, target: number) {
    if (visible >= 1 || !Number.isFinite(point)) return '50%';
    const fraction = (point - target * visible) / (1 - visible);
    return `${Math.round(100 * Math.max(0, Math.min(1, fraction)))}%`;
  }
  if (!focus || !Number.isFinite(viewportAspect) || viewportAspect <= 0
    || !Number.isFinite(focus.aspect) || focus.aspect <= 0) return { left: '50%', top: '50%' };
  return {
    left: position(focus.x, viewportAspect / focus.aspect, 0.5),
    top: position(focus.y, focus.aspect / viewportAspect, 0.37),
  };
}
