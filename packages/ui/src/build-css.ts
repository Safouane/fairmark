import { colorTokens, fontTokens, radiusTokens, spaceTokens, textSizeTokens } from './tokens.ts';

const colorBlock = (theme: 'light' | 'dark', indent: string) =>
  Object.entries(colorTokens)
    .map(([name, v]) => `${indent}--${name}: ${v[theme]};`)
    .join('\n');

/**
 * Emits the theme CSS. Three states, as required by the design system:
 * explicit `data-theme="light|dark"` on <html>, or nothing (follow the OS).
 */
export function buildTokensCss(): string {
  const scalars = [
    ...Object.entries(fontTokens).map(([k, v]) => `  --font-${k}: ${v};`),
    ...Object.entries(spaceTokens).map(([k, v]) => `  --space-${k}: ${v};`),
    ...Object.entries(radiusTokens).map(([k, v]) => `  --radius-${k}: ${v};`),
    ...Object.entries(textSizeTokens).map(([k, v]) => `  --text-${k}: ${v};`),
  ].join('\n');

  return `/* Generated from src/tokens.ts by \`pnpm --filter @fairmark/ui gen\`. Do not edit by hand. */
:root {
${colorBlock('light', '  ')}
${scalars}
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
${colorBlock('dark', '    ')}
    color-scheme: dark;
  }
}

:root[data-theme='dark'] {
${colorBlock('dark', '  ')}
  color-scheme: dark;
}
`;
}
