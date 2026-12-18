'use server';

import { redirect } from 'next/navigation';
import { apiUrl, proxyFetch } from '@repo/session';
import { LOGIN_PATH } from '@/lib/setup';

export interface SetupFormState {
  /** Código do catálogo da API (SETUP_TOKEN_INVALID, SETUP_EMAIL_NOT_ALLOWED, RATE_LIMITED...). */
  error?: string;
  field?: string;
  /** Devolvidos para o form não perder o que foi digitado. O token NUNCA volta. */
  values?: { name: string; email: string };
}

/**
 * Cria o primeiro admin. `proxyFetch` repassa o IP real (rate limit e auditoria da API).
 * Sucesso ou setup já fechado: vai para o login, onde o admin entra com o Google do e-mail cadastrado.
 */
export async function completeSetup(_prev: SetupFormState, form: FormData): Promise<SetupFormState> {
  const values = { name: String(form.get('name') ?? '').trim(), email: String(form.get('email') ?? '').trim() };
  const token = String(form.get('token') ?? '').trim();

  let res: Response;
  try {
    res = await proxyFetch()(`${apiUrl()}/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, ...values }),
      cache: 'no-store',
    });
  } catch {
    return { error: 'SERVICE_UNAVAILABLE', values };
  }

  if (res.status === 410) redirect(`${LOGIN_PATH}?setup=fechado`);
  if (!res.ok) {
    const problem = (await res.json().catch(() => ({}))) as { code?: string; field?: string };
    return { error: problem.code ?? 'UNKNOWN', field: problem.field, values };
  }
  redirect(`${LOGIN_PATH}?setup=ok`);
}
