// Projeto `logic`: Node puro, MMKV fake (test/fakes). Nada de react-native.
import { deviceMmkv, resetPersistedStores } from '@/services/storage';
import { parseThemePreference, resolveScheme, useThemePreferenceStore } from './theme-preference';

test('quem nunca escolheu recebe escuro', () => {
  expect(useThemePreferenceStore.getState().preference).toBe('dark');
  expect(parseThemePreference(undefined)).toBe('dark');
  expect(parseThemePreference('sepia')).toBe('dark');
});

test('"sistema" segue o SO; sem resposta do SO, escuro', () => {
  expect(resolveScheme('system', 'light')).toBe('light');
  expect(resolveScheme('system', 'dark')).toBe('dark');
  expect(resolveScheme('system', null)).toBe('dark');
  expect(resolveScheme('light', 'dark')).toBe('light');
  expect(resolveScheme('dark', 'light')).toBe('dark');
});

test('a escolha fica no MMKV do aparelho e sobrevive ao logout', () => {
  useThemePreferenceStore.getState().setPreference('light');
  resetPersistedStores();
  expect(JSON.parse(deviceMmkv.getString('theme') ?? '{}').state.preference).toBe('light');
});
