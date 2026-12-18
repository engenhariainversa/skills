// Sem `server-only`: o middleware (edge) importa este arquivo.

/** Rota do primeiro acesso no app de staff (CMS/admin). */
export const SETUP_PATH = '/setup';

/** `unknown` = a API não respondeu: ninguém é redirecionado (quem protege é a API, não o middleware). */
export type SetupState = 'required' | 'done' | 'unknown';

/**
 * Para onde mandar a requisição, ou `null` para seguir:
 * - setup pendente: toda rota vai para `/setup` (login, callback do Google, páginas do painel);
 * - setup feito: `/setup` vai para o login (`loginPath`, o mesmo do `createSession`);
 * - estado desconhecido: segue (a página e a API decidem).
 */
export function setupRedirect(pathname: string, state: SetupState, opts: { loginPath: string; setupPath?: string }): string | null {
  const setupPath = opts.setupPath ?? SETUP_PATH;
  const onSetup = pathname === setupPath || pathname.startsWith(`${setupPath}/`);
  if (state === 'required') return onSetup ? null : setupPath;
  if (state === 'done') return onSetup ? opts.loginPath : null;
  return null;
}

export interface SetupStatusOptions {
  /** `${API_URL}/setup/status` (rede interna do compose quando houver). */
  url: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Quanto tempo um `required: true` vale antes de perguntar de novo. */
  pendingTtlMs?: number;
  timeoutMs?: number;
}

/**
 * Lê `GET /setup/status` com cache por processo, para o middleware não chamar a API a cada clique:
 * - `done` fica guardado para sempre: setup feito não reabre (a API grava a marca `StaffSetup`);
 * - `required` vale `pendingTtlMs` (5 s): logo depois do setup o admin já sai do /setup;
 * - erro, timeout ou resposta estranha: `unknown`, sem cache (a próxima requisição tenta de novo).
 */
export function createSetupStatus(opts: SetupStatusOptions): () => Promise<SetupState> {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  const ttl = opts.pendingTtlMs ?? 5_000;
  let done = false;
  let pendingSince: number | null = null;

  return async () => {
    if (done) return 'done';
    if (pendingSince !== null && now() - pendingSince < ttl) return 'required';
    try {
      const res = await doFetch(opts.url, { cache: 'no-store', signal: AbortSignal.timeout(opts.timeoutMs ?? 2_000) });
      if (!res.ok) return 'unknown';
      const body = (await res.json()) as { required?: unknown };
      if (body.required === false) {
        done = true;
        return 'done';
      }
      if (body.required === true) {
        pendingSince = now();
        return 'required';
      }
      return 'unknown';
    } catch {
      return 'unknown';
    }
  };
}
