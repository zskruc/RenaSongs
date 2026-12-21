/**
 * Shared FlatList virtualization props. Make scrolling smoother and reduce
 * memory in long lists (favorites, browse, queue) without changing behavior:
 * they only control how many items are mounted at once.
 */
export const listPerf = {
  removeClippedSubviews: true,
  initialNumToRender: 10,
  maxToRenderPerBatch: 10,
  windowSize: 11,
};

// Drag helpers need off-screen cells to remain mounted during reorder.
export const reorderListPerf = {
  initialNumToRender: listPerf.initialNumToRender,
  maxToRenderPerBatch: listPerf.maxToRenderPerBatch,
  windowSize: listPerf.windowSize,
};

/** Short, immediate edge-drag steps for the Android Fabric queue and playlist. */
export function reorderAutoscroll(platform: string, fabric: boolean) {
  if (platform !== 'android' || !fabric) return undefined;
  // Each new tick used to interrupt the animation started by the previous
  // tick. A 0.12 scale gives a roughly 10-point step with the default 80.
  return { autoscrollDelay: 16, autoscrollSpeedScale: 0.12, animatedAutoscroll: false };
}
