/**
 * Fairmark design tokens: the single source of truth. `src/tokens.css` is generated from this
 * file (`pnpm --filter @fairmark/ui gen`) and a test fails if the two drift apart.
 * Brand: deep teal #0F4C5C, amber #E09F3E, ink #0B1215, mist #F6F7F4 (docs/06-brand.md).
 */
export const colorTokens = {
  bg: { light: '#F6F7F4', dark: '#0B1215', use: 'App background' },
  surface: { light: '#FFFFFF', dark: '#121C20', use: 'Cards, panels' },
  'surface-raised': { light: '#FFFFFF', dark: '#18252A', use: 'Popovers, menus' },
  'surface-sunken': { light: '#EDF0EC', dark: '#081013', use: 'Navigation rail, wells' },
  border: { light: '#DDE3E0', dark: '#24343A', use: 'Hairlines between surfaces (decorative)' },
  'border-strong': { light: '#7D8D91', dark: '#5F747A', use: 'Input and control boundaries (≥ 3:1)' },
  text: { light: '#10232A', dark: '#E6EEEE', use: 'Body text' },
  'text-muted': { light: '#56666B', dark: '#95A7AB', use: 'Secondary text' },
  primary: { light: '#0F4C5C', dark: '#7CC4D4', use: 'Primary actions, active navigation' },
  'primary-hover': { light: '#0B3B48', dark: '#9AD3DF', use: 'Primary action hover' },
  'primary-fg': { light: '#FFFFFF', dark: '#0B1215', use: 'Text on primary' },
  'primary-soft': { light: '#E3EFF1', dark: '#16323A', use: 'Selected rows, soft highlights' },
  accent: { light: '#E09F3E', dark: '#E09F3E', use: 'Markers, focus halo, highlights. Never text on light.' },
  success: { light: '#1F7A4D', dark: '#5CC48E', use: 'Delivered, passed, verified' },
  warning: { light: '#9A6200', dark: '#F0B54A', use: 'Needs review, postponed' },
  danger: { light: '#B42318', dark: '#F28B82', use: 'Failed verification, destructive' },
  info: { light: '#1D5FA8', dark: '#7DB3F0', use: 'Neutral notices' },
} as const;

export type ColorToken = keyof typeof colorTokens;

/** Text-like pairs that must reach WCAG AA 4.5:1 in both themes. */
export const textPairs: [fg: ColorToken, bg: ColorToken][] = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'surface-sunken'],
  ['text', 'primary-soft'],
  ['text-muted', 'bg'],
  ['text-muted', 'surface'],
  ['text-muted', 'surface-sunken'],
  ['primary', 'bg'],
  ['primary', 'surface'],
  ['primary', 'primary-soft'],
  ['primary-fg', 'primary'],
  ['primary-fg', 'primary-hover'],
  ['success', 'surface'],
  ['warning', 'surface'],
  ['danger', 'surface'],
  ['info', 'surface'],
];

/** Non-text UI pairs that must reach 3:1 (WCAG 1.4.11): control boundaries and focus. */
export const uiPairs: [fg: ColorToken, bg: ColorToken][] = [
  ['border-strong', 'surface'],
  ['border-strong', 'bg'],
  ['primary', 'bg'],
];

export const fontTokens = {
  display: '"Plus Jakarta Sans Variable", "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif',
  body: '"Inter Variable", Inter, "Segoe UI", system-ui, sans-serif',
  arabic: '"IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif',
  mono: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
} as const;

/** 4 px grid. */
export const spaceTokens = { 1: '4px', 2: '8px', 3: '12px', 4: '16px', 5: '24px', 6: '32px', 7: '48px' } as const;
export const radiusTokens = { sm: '6px', md: '10px', full: '999px' } as const;
/** rem type scale: 12 · 14 · 16 · 20 · 24 · 32. */
export const textSizeTokens = { xs: '0.75rem', sm: '0.875rem', md: '1rem', lg: '1.25rem', xl: '1.5rem', '2xl': '2rem' } as const;
