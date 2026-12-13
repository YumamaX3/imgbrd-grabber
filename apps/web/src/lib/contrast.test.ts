import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  hexToRgb,
  largeTextVerdict,
  normalTextVerdict,
} from './contrast';

/**
 * Design-token contrast proof.
 *
 * Every foreground/background pair the app actually renders text on is
 * measured here from the raw token hex values in styles.css. Normal text
 * must clear WCAG AA (4.5:1); large text and non-text UI (borders, focus
 * rings) must clear AA-large (3:1). Mirrors the AAA/AA/AA-large/fail
 * verdict ladder of antislop's contrast checker.
 */

// Dark theme tokens (deep ocean)
const DARK = {
  bg: '#060b14',
  surface: '#0d1626',
  borderStrong: '#5a7396',
  surface2: '#142034',
  surface3: '#1c2b44',
  border: '#22314a',
  fg: '#e9eff7',
  fgMuted: '#a4b3c7',
  fgSubtle: '#8698b1',
  accent: '#4fd1c5',
  accentHover: '#6ee0d5',
  accentFg: '#04140f',
  accentSoft: '#123a3a',
  danger: '#ff8a80',
  dangerSoft: '#3a1614',
  success: '#6ee7a8',
  successSoft: '#0f2e1f',
  warning: '#f8c667',
  warningSoft: '#33260d',
  info: '#8ab4f8',
  infoSoft: '#12233d',
} as const;

// Light theme tokens (paper)
const LIGHT = {
  bg: '#f6f8fa',
  surface: '#ffffff',
  surface2: '#eef2f6',
  surface3: '#e3e9f0',
  border: '#d3dbe5',
  borderStrong: '#75859c',
  fg: '#10161f',
  fgMuted: '#4a5568',
  fgSubtle: '#5b6b82',
  accent: '#0b6e66',
  accentHover: '#0a655f',
  accentFg: '#ffffff',
  accentSoft: '#d5f0ec',
  danger: '#b42318',
  dangerSoft: '#fde8e6',
  success: '#116b3a',
  successSoft: '#dcf3e6',
  warning: '#8a5200',
  warningSoft: '#fdf0d5',
  info: '#1d4f91',
  infoSoft: '#e0ebfa',
} as const;

function fmt(hex: string): string {
  return hexToRgb(hex).join(',');
}

function expectAa(label: string, fg: string, bg: string): void {
  const ratio = contrastRatio(fg, bg);
  const verdict = normalTextVerdict(ratio);
  expect(verdict === 'AA' || verdict === 'AAA', `${label}: ${ratio.toFixed(2)}:1 (${fmt(fg)} on ${fmt(bg)})`).toBe(true);
}

function expectLarge(label: string, fg: string, bg: string): void {
  const ratio = contrastRatio(fg, bg);
  const verdict = largeTextVerdict(ratio);
  expect(verdict === 'AA' || verdict === 'AAA', `${label}: ${ratio.toFixed(2)}:1 (${fmt(fg)} on ${fmt(bg)})`).toBe(true);
}

function report(themeName: 'dark' | 'light', tokens: typeof DARK | typeof LIGHT): void {
  // Body text on every surface ladder rung
  for (const surface of ['bg', 'surface', 'surface2', 'surface3'] as const) {
    expectAa(`${themeName} fg on ${surface}`, tokens.fg, tokens[surface]);
    expectAa(`${themeName} fg-muted on ${surface}`, tokens.fgMuted, tokens[surface]);
  }
  expectAa(`${themeName} fg-subtle on bg`, tokens.fgSubtle, tokens.bg);
  expectAa(`${themeName} fg-subtle on surface`, tokens.fgSubtle, tokens.surface);
  expectAa(`${themeName} fg-subtle on surface2`, tokens.fgSubtle, tokens.surface2);

  // Accent as text and as a filled button
  expectAa(`${themeName} accent on bg`, tokens.accent, tokens.bg);
  expectAa(`${themeName} accent on surface`, tokens.accent, tokens.surface);
  expectAa(`${themeName} accent on surface2`, tokens.accent, tokens.surface2);
  expectAa(`${themeName} accent on accent-soft`, tokens.accent, tokens.accentSoft);
  expectAa(`${themeName} accent-fg on accent`, tokens.accentFg, tokens.accent);
  expectAa(`${themeName} accent-fg on accent-hover`, tokens.accentFg, tokens.accentHover);

  // Semantics on their soft chips and on plain surfaces
  for (const [name, fg, soft] of [
    ['danger', tokens.danger, tokens.dangerSoft],
    ['success', tokens.success, tokens.successSoft],
    ['warning', tokens.warning, tokens.warningSoft],
    ['info', tokens.info, tokens.infoSoft],
  ] as const) {
    expectAa(`${themeName} ${name} on soft`, fg, soft);
    expectAa(`${themeName} ${name} on surface`, fg, tokens.surface);
    expectAa(`${themeName} ${name} on bg`, fg, tokens.bg);
  }

  // Non-text: boundaries and focus rings need 3:1 against their ground
  expectLarge(`${themeName} border-strong on bg`, tokens.borderStrong, tokens.bg);
  expectLarge(`${themeName} border-strong on surface`, tokens.borderStrong, tokens.surface);
  expectLarge(`${themeName} accent ring on bg`, tokens.accent, tokens.bg);
  expectLarge(`${themeName} accent ring on surface`, tokens.accent, tokens.surface);
}

describe('design token contrast (WCAG AA)', () => {
  it('dark theme: every body-text pair clears AA', () => {
    report('dark', DARK);
  });

  it('light theme: every body-text pair clears AA', () => {
    report('light', LIGHT);
  });

  it('prints the measured ratios for the record', () => {
    const rows: Array<[string, string, string]> = [
      ['dark fg/bg', DARK.fg, DARK.bg],
      ['dark fg-muted/surface', DARK.fgMuted, DARK.surface],
      ['dark accent/bg', DARK.accent, DARK.bg],
      ['dark accent-fg/accent', DARK.accentFg, DARK.accent],
      ['light fg/bg', LIGHT.fg, LIGHT.bg],
      ['light fg-muted/surface', LIGHT.fgMuted, LIGHT.surface],
      ['light accent/surface', LIGHT.accent, LIGHT.surface],
      ['light accent-fg/accent', LIGHT.accentFg, LIGHT.accent],
    ];
    for (const [label, fg, bg] of rows) {
      console.log(`${label}: ${contrastRatio(fg, bg).toFixed(2)}:1`);
    }
    expect(rows.length).toBe(8);
  });
});
