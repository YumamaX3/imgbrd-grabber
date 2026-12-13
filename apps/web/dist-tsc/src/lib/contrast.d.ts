/**
 * WCAG 2.x relative luminance and contrast ratio.
 * Used by the design-system test to prove every text/background pair we ship
 * clears AA (4.5:1 normal text, 3:1 large text and UI boundaries).
 */
export type Rgb = readonly [number, number, number];
/** Parse #rgb, #rrggbb or #rrggbbaa into 0-255 channels. */
export declare function hexToRgb(hex: string): Rgb;
/** WCAG relative luminance of an sRGB color. */
export declare function relativeLuminance(color: Rgb): number;
/** Contrast ratio between two colors, 1..21. Order-independent. */
export declare function contrastRatio(a: Rgb | string, b: Rgb | string): number;
export type ContrastVerdict = 'AAA' | 'AA' | 'AA-large' | 'fail';
/** Judge a ratio for normal text (AA needs 4.5, AAA needs 7). */
export declare function normalTextVerdict(ratio: number): ContrastVerdict;
/** Judge a ratio for large text or non-text UI (AA needs 3). */
export declare function largeTextVerdict(ratio: number): ContrastVerdict;
