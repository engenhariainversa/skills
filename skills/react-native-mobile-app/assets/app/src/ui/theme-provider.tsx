import { colorScheme, vars } from 'nativewind';
import { useEffect, useMemo, type ReactNode } from 'react';
import { View, useColorScheme } from 'react-native';
import { cssVars, type SchemeName } from '@/theme/tokens';
import { resolveScheme, useThemePreferenceStore } from './theme-preference';

export { useThemePreference, type ThemePreference } from './theme-preference';

/** Esquema efetivo: a preferência salva (padrão escuro); "sistema" segue o SO. */
export function useSchemeName(): SchemeName {
  const preference = useThemePreferenceStore((s) => s.preference);
  return resolveScheme(preference, useColorScheme());
}

/** Injeta as variáveis CSS do tema: `bg-app-bg` etc. trocam de cor sem `dark:` nas telas. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const preference = useThemePreferenceStore((s) => s.preference);
  const scheme = useSchemeName();
  const style = useMemo(() => vars(cssVars(scheme)), [scheme]);
  useEffect(() => {
    // A PREFERÊNCIA, não o esquema resolvido: `colorScheme.set` chama `Appearance.setColorScheme`,
    // que sobrepõe o `useColorScheme()`. Passar 'dark'/'light' prende o app nesse valor; só
    // 'system' solta a sobreposição e devolve o SO ao `useColorScheme()`.
    colorScheme.set(preference);
  }, [preference]);
  return (
    <View style={style} className="flex-1 bg-app-bg">
      {children}
    </View>
  );
}
