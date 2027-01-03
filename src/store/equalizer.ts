/**
 * Equalizer (native module modules/audio-eq, Android).
 *
 * Processing is handled by the Android framework; here we only store the state
 * (enabled + per-band gain) and pass it to the native effect. The player calls
 * `attach` for every AudioPlayer before its first source is installed, so
 * both crossfade players start with the same configured effect.
 *
 * Gains are in millibels (100 mB = 1 dB), which is the unit of
 * android.media.audiofx.Equalizer.
 */
import { requireOptionalNativeModule } from 'expo-modules-core';
import { create } from 'zustand';

import { levelsFor, type SavedEqualizer } from '@/lib/settingsExtras';
import { getItem, setItem } from '@/lib/storage';

const KEY = 'resonus.equalizer';

/** A band of the device's equalizer. */
export interface EqBand {
  index: number;
  /** Center frequency in Hz. */
  centerFreq: number;
}

/** Capabilities of the device's equalizer. */
interface EqInfo {
  supported: boolean;
  bands?: EqBand[];
  /** Gain range in millibels. */
  minLevel?: number;
  maxLevel?: number;
  presets?: string[];
}

interface NativeAudioEq {
  getInfo: () => EqInfo;
  attach: (sessionId: number) => void;
  setSpeechEnhancement?: (sessionId: number, on: boolean) => void;
  prepareStartup?: () => void;
  setEnabled: (on: boolean) => void;
  setBandLevels: (millibels: number[]) => void;
  setBandLevel: (band: number, millibels: number) => void;
  usePreset: (preset: number) => number[];
  getBandLevels: () => number[];
}

/** A temporary curve on the output that is playing speech. The saved EQ stays intact. */
export function setSpeechEnhancement(player: EffectPlayer, enabled: boolean): void {
  if (!native?.setSpeechEnhancement || !useEqualizer.getState().supported) return;
  const sessionId = enabled ? (player.ensureAudioSessionId?.() ?? player.audioSessionId) : player.audioSessionId;
  if (sessionId > 0) native.setSpeechEnhancement(sessionId, enabled);
}

// Optional: in a build without the module (or iOS) there is simply no equalizer.
const native = requireOptionalNativeModule<NativeAudioEq>('AudioEq');
let hydration: Promise<void> | undefined;

interface EffectPlayer {
  audioSessionId: number;
  ensureAudioSessionId?: () => number;
  configureEqualizerSoftStart?: (enabled: boolean) => void;
}

interface Stored {
  enabled: boolean;
  levels: number[];
}

interface EqState {
  /** The device exposes an equalizer and the module is present. */
  supported: boolean;
  bands: EqBand[];
  minLevel: number;
  maxLevel: number;
  presets: string[];
  enabled: boolean;
  /** Per-band gain in millibels. */
  levels: number[];
  hydrate: () => Promise<void>;
  restore: (saved: SavedEqualizer) => void;
  /** Registers a player before Media3 opens its first AudioTrack. */
  attach: (player: EffectPlayer) => void;
  setEnabled: (on: boolean) => void;
  setBandLevel: (band: number, millibels: number) => void;
  /** Applies a device preset (not named `usePreset` so it doesn't look like a
   *  React hook). */
  applyPreset: (preset: number) => void;
  /** Resets all bands to 0 dB. */
  reset: () => void;
}

function persist(s: Pick<EqState, 'enabled' | 'levels'>) {
  const data: Stored = { enabled: s.enabled, levels: s.levels };
  void setItem(KEY, JSON.stringify(data));
}

export const useEqualizer = create<EqState>((set, get) => ({
  supported: false,
  bands: [],
  minLevel: -1500,
  maxLevel: 1500,
  presets: [],
  enabled: false,
  levels: [],

  hydrate: () => hydration ??= (async () => {
    if (!native) return;
    const info = native.getInfo();
    if (!info.supported || !info.bands?.length) return;
    // Saved state; if it doesn't match the device's bands, it's ignored.
    let stored: Stored | null = null;
    try {
      const raw = await getItem(KEY);
      if (raw) stored = JSON.parse(raw) as Stored;
    } catch {
      // no previous data
    }
    const minLevel = info.minLevel ?? -1500;
    const maxLevel = info.maxLevel ?? 1500;
    const savedLevels = Array.isArray(stored?.levels) && stored.levels.length === info.bands.length
      ? stored.levels : undefined;
    const levels = info.bands.map((_, index) => {
      const gain = savedLevels?.[index];
      return typeof gain === 'number' && Number.isFinite(gain)
        ? Math.min(maxLevel, Math.max(minLevel, Math.round(gain))) : 0;
    });
    const enabled = stored?.enabled === true;
    // Restore the native configuration before publishing the setting. The
    // player consumes both the EQ state and the offload policy before prepare.
    native.setBandLevels(levels);
    if (enabled) native.prepareStartup?.();
    native.setEnabled(enabled);
    set({
      supported: true,
      bands: info.bands,
      minLevel,
      maxLevel,
      presets: info.presets ?? [],
      enabled,
      levels,
    });
  })().catch(() => {
    // Unsupported vendor effects must not prevent the first track playing.
  }),

  attach: (player) => {
    if (!native || !get().supported) return;
    try {
      const sessionId = player.ensureAudioSessionId?.() ?? player.audioSessionId;
      if (sessionId > 0) {
        native.attach(sessionId);
        player.configureEqualizerSoftStart?.(get().enabled);
      }
    } catch {
      // Playback still works on outputs which reject a session effect.
    }
  },

  restore: (saved) => {
    const { supported, bands, minLevel, maxLevel } = get();
    if (!native || !supported || !saved.bands.length) return;
    const levels = levelsFor(saved.bands, bands.map((band) => band.centerFreq), minLevel, maxLevel);
    native.setBandLevels(levels);
    native.setEnabled(saved.enabled);
    const restored = { levels, enabled: saved.enabled };
    set(restored);
    persist(restored);
  },

  setEnabled: (on) => {
    if (!native) return;
    native.setEnabled(on);
    set({ enabled: on });
    persist({ enabled: on, levels: get().levels });
  },

  setBandLevel: (band, millibels) => {
    if (!native) return;
    native.setBandLevel(band, millibels);
    const levels = get().levels.slice();
    levels[band] = millibels;
    set({ levels });
    persist({ enabled: get().enabled, levels });
  },

  applyPreset: (preset) => {
    if (!native) return;
    // The system applies the preset: it returns the resulting gains so the
    // sliders show what's actually set.
    const levels = native.usePreset(preset);
    set({ levels });
    persist({ enabled: get().enabled, levels });
  },

  reset: () => {
    if (!native) return;
    const levels = get().bands.map(() => 0);
    native.setBandLevels(levels);
    set({ levels });
    persist({ enabled: get().enabled, levels });
  },
}));
