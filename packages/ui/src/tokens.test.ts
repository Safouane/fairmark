import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildTokensCss } from './build-css.ts';
import { contrastRatio } from './contrast.ts';
import { colorTokens, textPairs, uiPairs } from './tokens.ts';

describe('contrastRatio', () => {
  it('matches known WCAG values', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
  });
});

describe('Fairmark tokens meet WCAG 2.2 AA in both themes', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const [fg, bg] of textPairs) {
      it(`${theme}: ${fg} on ${bg} ≥ 4.5:1`, () => {
        expect(contrastRatio(colorTokens[fg][theme], colorTokens[bg][theme])).toBeGreaterThanOrEqual(4.5);
      });
    }
    for (const [fg, bg] of uiPairs) {
      it(`${theme}: ${fg} on ${bg} ≥ 3:1 (non-text)`, () => {
        expect(contrastRatio(colorTokens[fg][theme], colorTokens[bg][theme])).toBeGreaterThanOrEqual(3);
      });
    }
  }

  it('accent works as a marker on dark surfaces', () => {
    expect(contrastRatio(colorTokens.accent.dark, colorTokens.bg.dark)).toBeGreaterThanOrEqual(3);
  });
});

describe('generated CSS', () => {
  it('is in sync with tokens.ts (run `pnpm --filter @fairmark/ui gen`)', () => {
    const onDisk = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
    expect(onDisk).toBe(buildTokensCss());
  });

  it('defines every colour token in the light root and both dark blocks', () => {
    const css = buildTokensCss();
    for (const name of Object.keys(colorTokens)) {
      expect(css.match(new RegExp(`--${name}:`, 'g'))?.length).toBe(3);
    }
  });
});
