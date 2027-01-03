/** The preview snaps to a free edge so that search targets, sliders and the dock stay reachable. */
export function playerPreviewSize(width: number, height: number, preferred: number) {
  const side = width >= 580 && width > height;
  const limit = Math.min(260, (height - (side ? 72 : 240)) * 168 / 246, width - (side ? 402 : 86));
  const compact = limit < 105;
  const size = Math.round(Math.min(Math.max(105, limit), Math.max(105, preferred)));
  return { side: side && !compact, compact, width: size, height: Math.round(size * 246 / 168) };
}

export function previewEdge(end: boolean, offset: number, available: number) {
  'worklet';
  return Math.abs(offset) >= Math.min(72, available * .2) ? offset > 0 : end;
}
