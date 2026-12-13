/**
 * WCAG 2.x relative luminance and contrast ratio.
 * Used by the design-system test to prove every text/background pair we ship
 * clears AA (4.5:1 normal text, 3:1 large text and UI boundaries).
 */

export type Rgb = readonly [number, number, number];

/** Parse #rgb, #rrggbb or #rrggbbaa into 0-255 channels. */
export function hexToRgb(hex: string): Rgb {
  const h = hex.trim().replace(/^#/, '');
  const expand = (s: string): number => parseInt(s.length === 1 ? s + s : s, 16);
  if (h.length !== 3 && h.length !== 6 && h.length !== 8) {
    throw new Error(`not a hex color: ${hex}`);
  }
  const r = expand(h.slice(0, h.length === 3 ? 1 : 2));
  const g = expand(h.slice(h.length === 3 ? 1 : 2, h.length === 3 ? 2 : 4));
  const b = expand(h.slice(h.length === 3 ? 2 : 4, h.length === 3 ? 3 : 6));
  return [r, g, b];
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance of an sRGB color. */
export function relativeLuminance(color: Rgb): number {
  const [r, g, b] = color;
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/** Contrast ratio between two colors, 1..21. Order-independent. */
export function contrastRatio(a: Rgb | string, b: Rgb | string): number {
  const ca = typeof a === 'string' ? hexToRgb(a) : a;
  const cb = typeof b === 'string' ? hexToRgb(b) : b;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export type ContrastVerdict = 'AAA' | 'AA' | 'AA-large' | 'fail';

/** Judge a ratio for normal text (AA needs 4.5, AAA needs 7). */
export function normalTextVerdict(ratio: number): ContrastVerdict {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  return 'fail';
}

/** Judge a ratio for large text or non-text UI (AA needs 3). */
export function largeTextVerdict(ratio: number): ContrastVerdict {
  if (ratio >= 4.5) return 'AAA';
  if (ratio >= 3) return 'AA';
  return 'fail';
}
