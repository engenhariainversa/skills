import { colors, fonts, radii, toKebab, type Scheme } from './tokens';

/**
 * Preset Tailwind v3 para o NativeWind (apps/mobile). As cores são as MESMAS variáveis `--app-*`
 * do web, então `bg-app-surface` no mobile e `bg-surface` no web leem o mesmo token. O
 * `ThemeProvider` do app injeta os valores com `vars(themeVars(scheme))` (skill react-native-mobile-app).
 *
 *   // apps/mobile/tailwind.config.js
 *   module.exports = { presets: [require('nativewind/preset'), require('@repo/brand/tailwind-preset').default], ... }
 */
const appColors = Object.fromEntries(
  Object.keys(colors.light).map((key) => [`app-${toKebab(key)}`, `var(--app-${toKebab(key)})`]),
);

const brandPreset = {
  theme: {
    extend: {
      colors: appColors,
      fontFamily: {
        sans: [fonts.body.family],
        heading: [fonts.heading.family],
      },
      borderRadius: Object.fromEntries(Object.entries(radii).map(([k, v]) => [k, `${v}px`])),
    },
  },
};

export default brandPreset;

/** `{ '--app-bg': '#F6F7F9', ... }` do esquema, para `vars()` do NativeWind. */
export function themeVars(scheme: Scheme): Record<string, string> {
  return Object.fromEntries(Object.entries(colors[scheme]).map(([k, v]) => [`--app-${toKebab(k)}`, v]));
}
