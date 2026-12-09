import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@repo/database';

/**
 * Fila no próprio Postgres, sem Redis. A tabela É a fila: cada linha tem
 * status ('queued' | 'done' | 'dead'), attempts, nextAttemptAt, claimedBy, claimedAt,
 * lastError, finishedAt, createdAt, updatedAt (modelo em assets/prisma/models/queue.prisma).
 *
 * Regras (references/queue.md):
 * - claim em um UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING:
 *   vários processos nunca pegam a mesma linha;
 * - a tentativa conta no claim: um processo que morre no meio ainda gasta tentativa;
 * - claim abandonado (claimedAt velho) volta à fila, ou vira 'dead' se o job tem efeito
 *   colateral (onAbandoned: 'fail'), para não repetir o que talvez já aconteceu;
 * - o resultado só é gravado se este worker ainda é dono do claim (claimedBy + attempts);
 * - rodadas nunca se sobrepõem; erro na rodada só loga (classe, nunca a mensagem);
 * - `<NOME>_DISABLED=1` desliga o timer; testes chamam `drain()`.
 */

export type JobOutcome =
  | { kind: 'done' }
  /** Erro passageiro (rede, 5xx, 429, timeout): tenta de novo com backoff até maxAttempts. */
  | { kind: 'retry'; error: string }
  /** Erro definitivo (4xx, dado inválido): repetir não ajuda. */
  | { kind: 'fail'; error: string };

export type ClaimedJob = { id: string; attempts: number } & Record<string, unknown>;

export interface QueueWorkerConfig {
  /** Nome no log e na mensagem do drain. */
  name: string;
  /** Tabela do Postgres. Constante do código, nunca entrada de usuário. */
  table: string;
  /** Colunas extras devolvidas pelo claim (além de id e attempts). */
  columns?: readonly string[];
  disabled: boolean;
  pollMs: number;
  /** Linhas por rodada; é também o paralelismo da rodada. */
  batch: number;
  /** Claim mais velho que isso é de um processo que morreu. */
  reclaimMs: number;
  maxAttempts: number;
  /** Espera antes da tentativa n+1, em segundos; o último valor se repete. */
  backoffSeconds: readonly number[];
  /** 'retry': claim abandonado volta à fila. 'fail': vira 'dead' (efeito pode ter acontecido). */
  onAbandoned: 'retry' | 'fail';
  /** Jobs longos: renova claimedAt enquanto rodam. Deve ser bem menor que reclaimMs. */
  heartbeatMs?: number;
  /** Apaga 'done'/'dead' mais velhos que isso, em lotes. null = não apaga. */
  retentionDays: number | null;
}

export interface WorkerLogger {
  log(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RETENTION_BATCH = 1000;
const RETENTION_EVERY_MS = 60 * 60 * 1000;
/** O sinal de "linha nova" dispara antes do commit de quem enfileirou: uma rodada extra depois. */
const KICK_RETICK_MS = 1_500;

const errorName = (err: unknown) => (err instanceof Error ? err.constructor.name : typeof err);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  return env[name] === '1';
}

export function envPositive(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const n = Number(env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export abstract class PgQueueWorker {
  readonly workerId = `${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;
  private retickTimer: NodeJS.Timeout | null = null;
  private running = false;
  private rerun = false;
  private stopping = false;
  private lastRetention = 0;
  private readonly t: Prisma.Sql;
  private readonly returning: Prisma.Sql;

  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly config: QueueWorkerConfig,
    protected readonly logger: WorkerLogger = console,
  ) {
    const cols = config.columns ?? [];
    for (const name of [config.table, ...cols]) {
      if (!IDENT.test(name)) throw new Error(`invalid identifier: ${name}`);
    }
    this.t = Prisma.raw(`"${config.table}"`);
    this.returning = Prisma.raw(['id', 'attempts', ...cols].map((c) => `q."${c}"`).join(', '));
  }

  /** O trabalho de um job. Lançar = retry com o nome da classe do erro. */
  protected abstract handle(job: ClaimedJob): Promise<JobOutcome>;

  /** Gancho depois de gravar o resultado (ex.: desligar endpoint quando vira 'dead'). */
  protected async afterRecord(_job: ClaimedJob, _status: 'done' | 'queued' | 'dead', _error: string | null): Promise<void> {}

  start(): void {
    if (this.config.disabled || this.timer) return;
    this.stopping = false;
    const loop = () => {
      this.timer = setTimeout(async () => {
        await this.tick();
        if (!this.stopping) loop();
      }, this.config.pollMs);
    };
    loop();
  }

  async stop(graceMs = 10_000): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.retickTimer) clearTimeout(this.retickTimer);
    this.timer = this.retickTimer = null;
    const deadline = Date.now() + graceMs;
    while (this.running && Date.now() < deadline) await sleep(50);
  }

  /** "Tem linha nova": roda logo e mais uma vez em KICK_RETICK_MS (coalescido). */
  kick(): void {
    if (this.config.disabled) return;
    this.runSoon();
    if (this.retickTimer) return;
    this.retickTimer = setTimeout(() => {
      this.retickTimer = null;
      this.runSoon();
    }, KICK_RETICK_MS);
    this.retickTimer.unref?.();
  }

  private runSoon(): void {
    if (this.running) {
      this.rerun = true;
      return;
    }
    setImmediate(() => void this.tick());
  }

  /** Uma rodada. Devolve quantos jobs pegou. Nunca lança. */
  async tick(): Promise<number> {
    if (this.running) {
      this.rerun = true;
      return 0;
    }
    this.running = true;
    try {
      await this.sweepAbandoned();
      const jobs = await this.claim();
      await Promise.all(jobs.map((job) => this.run(job)));
      await this.retention();
      return jobs.length;
    } catch (err) {
      this.logger.error(`[${this.config.name}] tick failed: ${errorName(err)}`);
      return 0;
    } finally {
      this.running = false;
      if (this.rerun && !this.stopping) {
        this.rerun = false;
        this.runSoon();
      }
    }
  }

  /**
   * Testes: roda até não sobrar nada devido. Orçamento explícito (rodadas E tempo): sob CI
   * lenta, quem chama aumenta o orçamento em vez de o teste estourar sem explicação.
   */
  async drain(opts: { maxRounds?: number; timeoutMs?: number } = {}): Promise<void> {
    const maxRounds = opts.maxRounds ?? 50;
    const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
    for (let i = 0; i < maxRounds && Date.now() < deadline; i++) {
      while (this.running) await sleep(10);
      if ((await this.tick()) === 0) return;
    }
    throw new Error(`${this.config.name} did not drain (maxRounds=${maxRounds}, timeoutMs=${opts.timeoutMs ?? 30_000})`);
  }

  /** Pega até `batch` jobs devidos. A tentativa conta aqui. */
  private claim(): Promise<ClaimedJob[]> {
    const reclaimSecs = this.config.reclaimMs / 1000;
    return this.prisma.$queryRaw<ClaimedJob[]>(Prisma.sql`
      UPDATE ${this.t} q
      SET "claimedBy" = ${this.workerId}, "claimedAt" = now(), attempts = q.attempts + 1, "updatedAt" = now()
      WHERE q.id IN (
        SELECT id FROM ${this.t}
        WHERE status = 'queued'
          AND "nextAttemptAt" <= now()
          AND attempts < ${this.config.maxAttempts}
          AND ("claimedAt" IS NULL OR "claimedAt" < now() - make_interval(secs => ${reclaimSecs}::double precision))
        ORDER BY "nextAttemptAt", "createdAt"
        LIMIT ${this.config.batch}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING ${this.returning}`);
  }

  private async run(job: ClaimedJob): Promise<void> {
    const beat = this.config.heartbeatMs ? setInterval(() => void this.heartbeat(job), this.config.heartbeatMs) : null;
    let outcome: JobOutcome;
    try {
      outcome = await this.handle(job);
    } catch (err) {
      // Nunca a mensagem: pode carregar URL, token ou dado pessoal.
      this.logger.error(`[${this.config.name}] job ${job.id} crashed: ${errorName(err)}`);
      outcome = { kind: 'retry', error: errorName(err) };
    } finally {
      if (beat) clearInterval(beat);
    }
    try {
      await this.record(job, outcome);
    } catch (err) {
      // O claim expira em reclaimMs e o sweep decide o destino.
      this.logger.error(`[${this.config.name}] job ${job.id} not recorded: ${errorName(err)}`);
    }
  }

  /** Condição de dono: outro worker que retomou o claim incrementou attempts. */
  protected owner(job: ClaimedJob): Prisma.Sql {
    return Prisma.sql`id = ${job.id} AND "claimedBy" = ${this.workerId} AND attempts = ${job.attempts}`;
  }

  private async heartbeat(job: ClaimedJob) {
    await this.prisma
      .$executeRaw(Prisma.sql`UPDATE ${this.t} SET "claimedAt" = now() WHERE ${this.owner(job)}`)
      .catch(() => undefined);
  }

  private async record(job: ClaimedJob, outcome: JobOutcome): Promise<void> {
    let status: 'done' | 'queued' | 'dead';
    let error: string | null = null;
    let count: number;
    if (outcome.kind === 'done') {
      status = 'done';
      count = await this.prisma.$executeRaw(Prisma.sql`
        UPDATE ${this.t} SET status = 'done', "lastError" = NULL, "finishedAt" = now(),
          "claimedBy" = NULL, "claimedAt" = NULL, "updatedAt" = now()
        WHERE ${this.owner(job)}`);
    } else if (outcome.kind === 'retry' && job.attempts < this.config.maxAttempts) {
      status = 'queued';
      error = outcome.error;
      const steps = this.config.backoffSeconds;
      const wait = steps[Math.min(job.attempts - 1, steps.length - 1)] ?? 60;
      count = await this.prisma.$executeRaw(Prisma.sql`
        UPDATE ${this.t} SET "lastError" = ${error},
          "nextAttemptAt" = now() + make_interval(secs => ${wait}::double precision),
          "claimedBy" = NULL, "claimedAt" = NULL, "updatedAt" = now()
        WHERE ${this.owner(job)}`);
    } else {
      status = 'dead';
      error = outcome.error;
      count = await this.prisma.$executeRaw(Prisma.sql`
        UPDATE ${this.t} SET status = 'dead', "lastError" = ${error}, "finishedAt" = now(),
          "claimedBy" = NULL, "claimedAt" = NULL, "updatedAt" = now()
        WHERE ${this.owner(job)}`);
    }
    if (count !== 1) {
      this.logger.warn(`[${this.config.name}] job ${job.id}: claim lost before recording`);
      return;
    }
    await this.afterRecord(job, status, error);
  }

  /**
   * Claims de processo morto. Sem tentativa sobrando: 'dead'. Com efeito colateral
   * (onAbandoned 'fail'): 'dead' sempre, porque a chamada externa pode ter acontecido.
   */
  private async sweepAbandoned(): Promise<void> {
    const reclaimSecs = this.config.reclaimMs / 1000;
    const all = this.config.onAbandoned === 'fail';
    await this.prisma.$executeRaw(Prisma.sql`
      UPDATE ${this.t}
      SET status = 'dead', "lastError" = COALESCE("lastError", 'INTERRUPTED'), "finishedAt" = now(),
        "claimedBy" = NULL, "claimedAt" = NULL, "updatedAt" = now()
      WHERE status = 'queued'
        AND "claimedAt" < now() - make_interval(secs => ${reclaimSecs}::double precision)
        AND (${all} OR attempts >= ${this.config.maxAttempts})`);
  }

  /** Retenção em lotes: nenhum DELETE trava uma faixa grande da tabela. */
  private async retention(): Promise<void> {
    const days = this.config.retentionDays;
    if (days === null || Date.now() - this.lastRetention < RETENTION_EVERY_MS) return;
    this.lastRetention = Date.now();
    for (;;) {
      const deleted = await this.prisma.$executeRaw(Prisma.sql`
        DELETE FROM ${this.t} WHERE id IN (
          SELECT id FROM ${this.t}
          WHERE status IN ('done', 'dead') AND "finishedAt" < now() - make_interval(days => ${days}::int)
          LIMIT ${RETENTION_BATCH}
        )`);
      if (deleted < RETENTION_BATCH) return;
    }
  }
}
