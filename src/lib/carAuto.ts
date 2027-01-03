/**
 * JS ↔ `CarAuto` native module bridge (Android Auto / Automotive OS).
 *
 * The native module holds ONE MediaLibrarySession (Media3) that provides the
 * car controls and the browse tree. From JS:
 *  - `setNodes` pushes the browse tree (root → albums/artists/...).
 *  - `setNowPlaying`/`setQueue`/`setPlaybackState` keep the car session in
 *    sync with actual playback.
 *  - `onPlay` fires when a playable leaf is tapped in the car.
 *  - `onTransport` fires with transport buttons (play/pause/next...).
 *
 * On platforms without the module (web, iOS) everything is a no-op.
 */
import { requireOptionalNativeModule } from 'expo-modules-core';

const native = requireOptionalNativeModule('CarAuto');

export const carAutoAvailable = !!native;

/** A node of the browse tree shown in the car. */
export interface CarNode {
  id: string;
  title: string;
  subtitle?: string;
  /** http(s) → downloaded by host; file:// → embedded; data: unsupported. */
  artworkUrl?: string;
  /** true = playable leaf; false = browsable folder. */
  playable: boolean;
  /** How to render children of a browsable node: "list" | "grid". */
  contentStyle?: 'list' | 'grid';
  /**
   * What the item is. The car draws each kind its own way — an artist's cover
   * comes out round, an album's square — and without this everything browsable
   * is a folder to it. Left out, it falls back to that.
   */
  mediaType?: 'album' | 'artist' | 'playlist' | 'podcast' | 'episode';
  /**
   * The heading this item sits under. Consecutive items sharing one are drawn
   * as a group beneath it, which is how a tab holds several shelves without
   * spending a screen on each.
   */
  group?: string;
}

/** Tree: parentId → children map. Root is the "root" key. */
export interface CarTree {
  nodes: Record<string, CarNode[]>;
  /**
   * True for a tree that holds the lists but not the songs inside them. The
   * native side lays one of these over what it already has instead of taking
   * it as the whole truth, and keeps it out of the snapshot it writes: that
   * file is what the car reads when it starts the service on its own, and a
   * partial tree written there is an album that opens onto nothing.
   */
  partial?: boolean;
  /** The account it was built from, so one profile's tree is never merged
   *  into another's. `profileScopeId()`. */
  profile?: string;
  /** Refresh a changed layout in a same-profile cold start snapshot. */
  keep?: boolean;
  failed?: boolean;
}

export interface CarTrack {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  durationMs?: number;
}

export type TransportEvent =
  | { action: 'play' | 'pause' | 'next' | 'previous' | 'favorite' }
  | { action: 'seek'; value: number } // ms
  | { action: 'seekToIndex'; value: number }
  | { action: 'shuffle'; value: number } // 1/0
  | { action: 'repeat'; value: 'off' | 'all' | 'one' };

export interface PlayEvent {
  mediaId: string;
  parentId?: string;
}

export function setNodes(tree: CarTree): void {
  native?.setNodes(JSON.stringify(tree));
}

export function setNowPlaying(track: CarTrack | null): void {
  native?.setNowPlaying(track ? JSON.stringify(track) : null);
}

export function setQueue(tracks: CarTrack[], currentIndex: number): void {
  native?.setQueue(JSON.stringify({ tracks, currentIndex }));
}

/** A track change within the same mirrored queue only needs its index. */
export function setQueueIndex(index: number): boolean {
  if (typeof native?.setQueueIndex !== 'function') return false;
  native.setQueueIndex(index);
  return true;
}

export function setPlaybackState(state: {
  isPlaying: boolean;
  positionMs: number;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  /** Optional for older senders; native defaults to1× and not buffering. */
  speed?: number;
  isBuffering?: boolean;
  /** The heart on the car's playback screen; null hides it. */
  favorite: boolean | null;
  /** What the heart is called, in the app's language. */
  favoriteLabel?: string;
}): void {
  native?.setPlaybackState(JSON.stringify(state));
}

export function onPlay(cb: (e: PlayEvent) => void): { remove: () => void } | undefined {
  return native?.addListener('play', cb);
}

export function onTransport(cb: (e: TransportEvent) => void): { remove: () => void } | undefined {
  return native?.addListener('transport', cb);
}

/** A car asked for the browse tree's root, which is Android Auto opening. */
export function onCarConnected(cb: () => void): { remove: () => void } | undefined {
  return native?.addListener('connect', cb);
}
/** A controller attached to the native session, which may have just started. */
export function onCarSessionReady(cb: () => void): { remove: () => void } | undefined {
  return native?.addListener('sessionReady', cb);
}
/** A folder is being opened; used for small local podcast pages only. */
export function onCarBrowse(cb: (event: { parentId: string }) => void): { remove: () => void } | undefined { return native?.addListener('browse', cb); }
export function notifyCarBrowseChanged(parentId: string): void { native?.notifyBrowseChanged?.(parentId); }
