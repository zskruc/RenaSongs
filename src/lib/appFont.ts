/**
 * Global font defaults and Android system text weight. An explicit, adjusted
 * weight lets RN measure and draw the same typeface; leaving this to TextView
 * alone clips text because RN's separate measuring paint misses the setting.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { createElement, forwardRef, useSyncExternalStore, type ComponentRef } from 'react';
import { Platform, StyleSheet, Text, TextInput, type TextInputProps, type TextProps, type TextStyle } from 'react-native';

import { adjustedFontWeight, preservesFontWeight } from '@/lib/fontWeight';
import { getSystemFontWeightAdjustment, initSystemTypography, subscribeSystemFontWeightAdjustment } from '@/lib/systemTypography';

let currentFamily: string | undefined;
let publishedFamily: string | undefined;
let currentScale = 1, publishedScale = 1;
const familyListeners = new Set<() => void>();
let injected: TextStyle | null = null;
let installed = false;

function rebuildInjected(): void {
  const base: TextStyle = {};
  if (currentFamily) base.fontFamily = currentFamily;
  // Imported single-face fonts and icons retain the previous explicit weight.
  if (Platform.OS === 'android') base.fontWeight = 'normal';
  injected = Object.keys(base).length > 0 ? base : null;
}

rebuildInjected();

/** Called by the root render; this setter does not publish React updates. */
export function setAppFont(family: string | undefined, scale = 1): void {
  currentScale = Number.isFinite(scale) && scale >= 0.9 && scale <= 1.3 ? scale : 1;
  const next = family || undefined;
  if (next === currentFamily) return;
  currentFamily = next;
  rebuildInjected();
}

/** Publish only after the root commits, so render never updates other text. */
export function publishAppFont(): void {
  if (publishedFamily === currentFamily && publishedScale === currentScale) return;
  publishedFamily = currentFamily;
  publishedScale = currentScale;
  for (const listener of [...familyListeners]) listener();
}

function typographySnapshot(): string {
  // A primitive snapshot stays equal between reads and also tracks family
  // changes in labels whose parents are memoized or kept behind a route.
  return `${currentFamily ?? ''}:${currentScale}:${getSystemFontWeightAdjustment()}`;
}

function subscribeTypography(listener: () => void): () => void {
  familyListeners.add(listener);
  const stopWeight = subscribeSystemFontWeightAdjustment(listener);
  return () => {
    familyListeners.delete(listener);
    stopWeight();
  };
}

function textStyle(style: TextProps['style'], adjustment: number, allowScaling: boolean | undefined): TextProps['style'] {
  const own = StyleSheet.flatten(style);
  const family = own?.fontFamily ?? currentFamily;
  const overrides: TextStyle = {};
  const fixedFamily = preservesFontWeight(family);
  if (Platform.OS === 'android' && !fixedFamily) {
    overrides.fontWeight = adjustedFontWeight(own?.fontWeight, adjustment) as TextStyle['fontWeight'];
  }
  // Text without an explicit size inherits the scaled size of its parent.
  // Keep each declared line height in proportion to the glyphs it contains.
  if (allowScaling !== false && currentScale !== 1 && typeof own?.fontSize === 'number') {
    overrides.fontSize = own.fontSize * currentScale;
    if (typeof own.lineHeight === 'number') overrides.lineHeight = own.lineHeight * currentScale;
  }
  return Object.keys(overrides).length ? [injected, style, overrides] : injected ? [injected, style] : style;
}

// Subscribe at the actual native Text boundary. Memoized labels refresh when
// system bold text changes, while Animated.Text does not apply the weight twice.
// createElement bypasses our JSX wrapper; forwarded refs still point at RN views.
const SystemText = forwardRef<ComponentRef<typeof Text>, TextProps>(function SystemText(props, ref) {
  useSyncExternalStore(subscribeTypography, typographySnapshot, typographySnapshot);
  const adjustment = getSystemFontWeightAdjustment();
  return createElement(Text, { ...props, ref, style: textStyle(props.style, adjustment, props.allowFontScaling) });
});

const SystemTextInput = forwardRef<ComponentRef<typeof TextInput>, TextInputProps>(function SystemTextInput(props, ref) {
  useSyncExternalStore(subscribeTypography, typographySnapshot, typographySnapshot);
  const adjustment = getSystemFontWeightAdjustment();
  return createElement(TextInput, { ...props, ref, style: textStyle(props.style, adjustment, props.allowFontScaling) });
});

function wrapJsx(orig: (...args: any[]) => any) {
  return function wrapped(type: unknown, props: any, ...rest: any[]) {
    if ((type === Text || type === TextInput) && props) {
      type = type === Text ? SystemText : SystemTextInput;
    }
    return orig(type, props, ...rest);
  };
}

function patchRuntime(rt: any): void {
  if (!rt) return;
  if (typeof rt.jsx === 'function') rt.jsx = wrapJsx(rt.jsx);
  if (typeof rt.jsxs === 'function') rt.jsxs = wrapJsx(rt.jsxs);
  if (typeof rt.jsxDEV === 'function') rt.jsxDEV = wrapJsx(rt.jsxDEV);
}

/** Literal requires are needed by Metro; install once before root rendering. */
export function installAppFont(): void {
  if (installed) return;
  installed = true;
  initSystemTypography();
  try {
    patchRuntime(require('react/jsx-runtime'));
  } catch {
    // This runtime may be absent in a test environment.
  }
  try {
    patchRuntime(require('react/jsx-dev-runtime'));
  } catch {
    // Production does not require the development runtime.
  }
}
