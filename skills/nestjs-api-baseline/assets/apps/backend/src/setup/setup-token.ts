import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Tamanho mínimo do `SETUP_TOKEN` vindo do env (o gerado tem 43 chars, 256 bits). */
export const SETUP_TOKEN_MIN_LENGTH = 32;
/** Acima disso nem compara: corpo grande não vira CPU. */
const MAX_PROVIDED_LENGTH = 256;

/**
 * Comparação em tempo constante que não vaza o tamanho: compara os sha256 (sempre 32 bytes),
 * não as strings. `timingSafeEqual` direto nas strings lança com tamanhos diferentes, e conferir
 * o tamanho antes já diria ao atacante quantos caracteres o token tem.
 */
export function safeEqual(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Token do primeiro acesso (`POST /setup`). Vem de `SETUP_TOKEN` no env; sem ele, é gerado no
 * processo e impresso UMA vez no log, a única exceção à regra "log sem segredo" do kit, porque
 * quem lê o log do servidor já é quem opera o servidor.
 *
 * Uso único na prática: o setup grava a marca `StaffSetup` e fecha para sempre, com ou sem o
 * token certo. O gerado vive só na memória: reiniciar a API gera outro (e imprime de novo).
 * Com mais de uma réplica (blue-green), cada processo teria o seu: defina `SETUP_TOKEN` no env.
 */
export class SetupToken {
  private generated: string | null = null;

  constructor(
    private readonly fromEnv: string | undefined,
    private readonly announce: (lines: string[]) => void,
  ) {}

  get source(): 'env' | 'generated' {
    return this.fromEnv ? 'env' : 'generated';
  }

  /** O token vigente. Sem env, gera na primeira chamada e anuncia no log nessa hora, só nessa. */
  current(): string {
    if (this.fromEnv) return this.fromEnv;
    if (!this.generated) {
      this.generated = randomBytes(32).toString('base64url');
      this.announce([
        '================ PRIMEIRO ACESSO ================',
        'Nenhum membro da equipe ainda. Abra https://<host-do-admin>/setup e use:',
        `SETUP_TOKEN=${this.generated}`,
        'Vale até o primeiro admin ser criado ou a API reiniciar.',
        'Para fixar o token (ou com mais de uma réplica), defina SETUP_TOKEN no .env.',
        '=================================================',
      ]);
    }
    return this.generated;
  }

  matches(provided: unknown): boolean {
    if (typeof provided !== 'string' || provided.length === 0 || provided.length > MAX_PROVIDED_LENGTH) return false;
    return safeEqual(provided, this.current());
  }
}
