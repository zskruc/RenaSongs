import { buildPlayerPalette } from './playerPalette';

export interface CommentPalette {
  primary: string;
  secondary: string;
  tertiary: string;
  divider: string;
  subtle: string;
  accent: string;
  orange: string;
  highlight: string;
  chip: string;
  dark: boolean;
}

export function commentPalette(dark: boolean, accent: string): CommentPalette {
  const ink = (alpha: number) => `rgba(${dark ? '255,255,255' : '16,16,22'},${alpha})`;
  return {
    dark, primary: dark ? '#fff' : '#141418', secondary: ink(0.86), tertiary: ink(0.76),
    divider: ink(0.09), subtle: ink(0.06), chip: ink(0.08), highlight: ink(0.13),
    accent: buildPlayerPalette(accent, dark)?.accent ?? (dark ? '#99d7ff' : '#00599a'),
    orange: dark ? '#ff9f0a' : '#e07700',
  };
}

/** Straight-alpha layers, bottom to top. No opaque base below them. Use a
 * denser tint when the platform cannot soften text behind the sheet. */
export function commentMaterial(dark: boolean, softened: boolean, top: string, bottom: string) {
  const coverage = softened ? '90' : 'dc';
  const tint = dark
    ? [top + coverage, bottom + coverage] as const
    : ['#f2f4fa' + coverage, '#f9f9fc' + coverage] as const;
  return {
    tint,
    textureOpacity: dark ? 0.28 : 0.30,
    veil: dark
      ? ['#1f23305c', '#1e222f60', '#2327366b'] as const
      : ['#fbfbff71', '#f8f8fd76', '#f7f7fc82'] as const,
  };
}

let formatter: Intl.NumberFormat | undefined;
let previousLocale: string | undefined;
export function compactCommentCount(value: number, language = 'zh-CN'): string {
  if (value < 1000) return String(value);
  if (language !== previousLocale) {
    previousLocale = language;
    try {
      formatter = new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 });
    } catch { formatter = undefined; }
  }
  // Older Android Intl implementations silently ignore compact notation.
  if (formatter?.resolvedOptions().notation === 'compact') return formatter.format(value);
  const chinese = /^zh/i.test(language);
  const divisor = chinese ? (value >= 1e8 ? 1e8 : 1e4) : (value >= 1e6 ? 1e6 : 1e3);
  if (value < divisor) return String(value);
  const suffix = chinese ? (divisor === 1e8 ? '亿' : '万') : (divisor === 1e6 ? 'M' : 'K');
  return String(Math.round(value * 10 / divisor) / 10) + suffix;
}
