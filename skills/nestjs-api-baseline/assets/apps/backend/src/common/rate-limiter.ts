export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Segundos até a janela recomeçar (vai no Retry-After). */
  resetSeconds: number;
}

/**
 * Janela fixa por chave, em memória, com relógio injetável. Vale para UM processo: com réplicas
 * cada uma conta sozinha e o limite multiplica; aí o contador vai para Postgres ou Redis, com a
 * mesma interface. Para ação cara específica (envio de formulário, geração por IA, chave
 * publicável por chave+IP) onde o @nestjs/throttler não encaixa.
 *
 * Registre por `useFactory` (`{ provide: X_LIMITER, useFactory: () => new RateLimiter(10, 3_600_000) }`):
 * parâmetro com default no construtor de um @Injectable quebra o DI.
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  hit(key: string): RateLimitResult {
    const now = this.now();
    let w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      if (this.windows.size >= this.maxKeys) this.sweep(now);
      w = { start: now, count: 0 };
      this.windows.set(key, w);
    }
    w.count += 1;
    return {
      allowed: w.count <= this.limit,
      limit: this.limit,
      remaining: Math.max(0, this.limit - w.count),
      resetSeconds: Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000)),
    };
  }

  private sweep(now: number): void {
    for (const [k, w] of this.windows) if (now - w.start >= this.windowMs) this.windows.delete(k);
  }
}
