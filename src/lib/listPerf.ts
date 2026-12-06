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

/** Smaller edge-drag steps, at the same configured rate as Android Fabric. */
export function reorderAutoscroll(platform: string, fabric: boolean) {
  if (platform !== 'android' || !fabric) return undefined;
  // react-native-reorderable-list 0.18's Fabric defaults are an 80-point
  // increment and a 50ms delay. Its speed scale multiplies the increment.
  const autoscrollDelay = 16;
  return { autoscrollDelay, autoscrollSpeedScale: autoscrollDelay / 50 };
}
