'use server';

import { cookies } from 'next/headers';
import { parseTheme, THEME_COOKIE, THEME_COOKIE_MAX_AGE, type ThemePreference } from '@repo/ui/lib/theme';

/**
 * Grava a preferência de tema. O cliente já aplicou na hora (`applyTheme`); isto só faz o próximo
 * HTML do servidor sair igual. HttpOnly: só o servidor precisa ler. Preferência que deve seguir a
 * pessoa entre aparelhos? Grave também no usuário e reescreva o cookie no login.
 */
export async function setThemeAction(theme: ThemePreference): Promise<void> {
  (await cookies()).set(THEME_COOKIE, parseTheme(theme), {
    path: '/',
    maxAge: THEME_COOKIE_MAX_AGE,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  });
}
