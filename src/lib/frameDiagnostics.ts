import { requireOptionalNativeModule } from 'expo-modules-core';
import { create } from 'zustand';

import { perfEnabled } from './perfLog';

export interface WindowFrameSample {
  at: number;
  window: 'activity' | 'dialog' | null;
  displayHz: number | null;
  elapsedMs: number;
  frames: number;
  overBudget: number;
  lostReports: number;
  worstMs: number;
}

type NativeFrameMetrics = {
  measureWindowFrames?(enabled: boolean): Promise<void>;
  takeWindowFrameSample?(): Promise<{ current: WindowFrameSample; completed: WindowFrameSample[] } | null>;
};

export const nativeFrameMetrics = requireOptionalNativeModule<NativeFrameMetrics>('ResonusHighRefresh');
export const useFrameOverlay = create<{ visible: boolean; setVisible(value: boolean): void }>((set) => ({
  visible: false, setVisible: (visible) => set({ visible }),
}));

const samples: { screen: string; data: WindowFrameSample }[] = [];
const phases: { at: number; session: number; phase: string }[] = [];

export function recordWindowFrames(screen: string, data: WindowFrameSample): void {
  if (!perfEnabled() || (!data.frames && !data.lostReports)) return;
  samples.push({ screen, data });
  if (samples.length > 45) samples.shift();
}

export function recordMenuFramePhase(session: number, phase: string): void {
  if (!perfEnabled()) return;
  phases.push({ at: Date.now(), session, phase });
  if (phases.length > 48) phases.shift();
}

export function clearFrameDiagnostics(): void {
  samples.length = 0;
  phases.length = 0;
}

export function frameDiagnosticsReport(): string[] {
  const time = (at: number) => new Date(at).toISOString();
  const report: string[] = [];
  if (samples.length) {
    report.push('', 'Android focused window frame metrics:');
    for (const { screen, data } of samples) {
      report.push(`  ${time(data.at)} ${screen} (${data.window ?? 'window'}): ${data.displayHz?.toFixed(1) ?? '—'} Hz · ${data.frames} drawn in ${data.elapsedMs} ms · ${data.overBudget} over deadline · ${data.worstMs.toFixed(1)} ms max · ${data.lostReports} missing reports`);
    }
  }
  if (phases.length) {
    report.push('', 'Glass menu animation milestones:');
    for (const { at, session, phase } of phases) report.push(`  ${time(at)} menu ${session}: ${phase}`);
  }
  return report;
}
