import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Sessão local do servidor MCP stdio da equipe: par access/refresh em disco e lock de processo.

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

/** `$<APP>_MCP_HOME` ou `~/.config/<app>-mcp`. A variável deixa ter duas sessões na mesma máquina. */
export function sessionDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.APP_MCP_HOME || join(homedir(), '.config', '<app>-mcp');
}

/** Arquivo 0600, pasta 0700, escrita atômica (tmp + rename): nunca fica meio escrito. */
export function fileStorage(dir: string) {
  const file = join(dir, 'session.json');
  const tmp = `${file}.tmp`;
  return {
    getTokens(): SessionTokens | null {
      try {
        const t = JSON.parse(readFileSync(file, 'utf8')) as Partial<SessionTokens>;
        return typeof t.accessToken === 'string' && typeof t.refreshToken === 'string' ? { accessToken: t.accessToken, refreshToken: t.refreshToken } : null;
      } catch {
        return null;
      }
    },
    setTokens(tokens: SessionTokens | null): void {
      if (!tokens) {
        rmSync(file, { force: true });
        return;
      }
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(dir, 0o700); // mkdir não muda o modo de pasta que já existia
      writeFileSync(tmp, JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }), { mode: 0o600 });
      chmodSync(tmp, 0o600); // umask pode ter afrouxado o mode do writeFileSync
      renameSync(tmp, file);
    },
  };
}

export class SessionLockedError extends Error {
  constructor(readonly pid: number) {
    super(`Sessão MCP já em uso pelo processo ${pid}.`);
    this.name = 'SessionLockedError';
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // existe, mas é de outro usuário
  }
}

function readPid(file: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(file, 'utf8').trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Um processo por sessão: o refresh token gira a cada uso, e dois processos com a mesma
 * sessão revogam um ao outro (detecção de reuso). Devolve a função de liberar.
 *
 * O lock nunca aparece vazio: o pid vai para um tmp privado e é publicado com `link` (atômico,
 * EEXIST se ocupado). Lock velho (pid morto) é movido com `rename` e conferido de novo, então
 * dois processos na corrida não apagam o lock um do outro.
 */
export function acquireLock(dir: string): () => void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'session.lock');
  const tmp = `${file}.${process.pid}.tmp`;
  const aside = `${file}.stale.${process.pid}`;
  writeFileSync(tmp, String(process.pid), { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        linkSync(tmp, file);
        return () => {
          if (readPid(file) === process.pid) rmSync(file, { force: true });
        };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      const holder = readPid(file);
      if (holder !== null && isAlive(holder)) throw new SessionLockedError(holder);
      try {
        renameSync(file, aside);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw e;
      }
      const moved = readPid(aside);
      if (moved !== null && isAlive(moved)) {
        // Alguém pegou o lock entre a leitura e o rename: devolve o dele.
        try {
          linkSync(aside, file);
        } catch {
          // já existe um mais novo; o dele vence
        }
        rmSync(aside, { force: true });
        throw new SessionLockedError(moved);
      }
      rmSync(aside, { force: true });
    }
    throw new SessionLockedError(readPid(file) ?? 0);
  } finally {
    rmSync(tmp, { force: true });
  }
}
