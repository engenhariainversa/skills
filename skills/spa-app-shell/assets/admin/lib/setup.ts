import 'server-only';
import { apiUrl } from '@repo/session';
import { createSetupStatus, type SetupState } from '@repo/session/setup-gate';

/** O mesmo `loginPath` do `createSession` do admin (`lib/session.ts`). */
export const LOGIN_PATH = '/login';

let status: (() => Promise<SetupState>) | null = null;

/**
 * Estado do primeiro acesso visto do servidor (página /setup), com o mesmo cache do middleware.
 * Criado na primeira chamada: `apiUrl()` no import quebraria o `next build` sem env.
 */
export function setupState(): Promise<SetupState> {
  status ??= createSetupStatus({ url: `${apiUrl()}/setup/status` });
  return status();
}
