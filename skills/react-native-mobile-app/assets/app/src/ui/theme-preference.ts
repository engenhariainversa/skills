import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { deviceStateStorage } from '@/services/storage';
import type { SchemeName } from '@/theme/tokens';

/**
 * Preferência de tema do app: escuro (padrão), claro ou sistema. Escuro é o padrão do produto, igual
 * ao web; quem quer claro ou seguir o SO escolhe na tela de configurações (`useThemePreference`).
 * Persistida no MMKV do aparelho: MMKV é síncrono, então a store já nasce hidratada e o primeiro
 * frame sai no tema certo, sem piscar. Sem React Native aqui: a lógica roda no projeto `logic`.
 */
export const THEME_PREFERENCES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'dark';

export function parseThemePreference(value: unknown): ThemePreference {
  return (THEME_PREFERENCES as readonly unknown[]).includes(value) ? (value as ThemePreference) : DEFAULT_THEME_PREFERENCE;
}

/** Esquema efetivo. `system` vem de `useColorScheme()`; sem resposta do SO, vale o padrão (escuro). */
export function resolveScheme(preference: ThemePreference, system: string | null | undefined): SchemeName {
  if (preference !== 'system') return preference;
  return system === 'light' ? 'light' : 'dark';
}

interface ThemePreferenceState {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
}

export const useThemePreferenceStore = create<ThemePreferenceState>()(
  persist(
    (set) => ({
      preference: DEFAULT_THEME_PREFERENCE,
      setPreference: (preference) => set({ preference: parseThemePreference(preference) }),
    }),
    {
      name: 'theme',
      storage: createJSONStorage(() => deviceStateStorage),
      partialize: (s) => ({ preference: s.preference }),
      // Valor gravado por outra versão do app (ou corrompido) volta ao padrão em vez de quebrar a tela.
      merge: (persisted, current) => ({
        ...current,
        preference: parseThemePreference((persisted as { preference?: unknown } | undefined)?.preference),
      }),
    },
  ),
);

/** Para a tela de configurações: `const { preference, setPreference } = useThemePreference();` */
export function useThemePreference(): ThemePreferenceState {
  const preference = useThemePreferenceStore((s) => s.preference);
  const setPreference = useThemePreferenceStore((s) => s.setPreference);
  return { preference, setPreference };
}
