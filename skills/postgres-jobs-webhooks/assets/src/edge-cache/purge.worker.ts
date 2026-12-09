import type { PrismaClient } from '@repo/database';
import { envFlag, envPositive, PgQueueWorker, type ClaimedJob, type JobOutcome, type QueueWorkerConfig, type WorkerLogger } from '../queue/worker';

/**
 * Purga de cache da Cloudflare por URL como fila: exemplo de consumidor do worker genérico.
 * Quem muda conteúdo público chama `enqueuePurge` DEPOIS do commit (nunca dentro da
 * transação: a purga não pode fazer a mudança falhar). O worker envia com retry.
 *
 * Token da Cloudflare: só a permissão Zone › Cache Purge, só a zona do app. Nunca vai ao log.
 * Dev e testes: CACHE_PURGE_FAKE=1 (nada sai da máquina; `FakePurgeClient.calls` para assert).
 */

/** Fora do Enterprise, a API aceita no máximo 30 URLs por pedido. */
export const PURGE_BATCH = 30;

/** Status HTTP da resposta, ou null quando não houve resposta (DNS, recusa, timeout). */
export interface CachePurgeClient {
  purge(urls: string[]): Promise<number | null>;
}

export class CloudflarePurgeClient implements CachePurgeClient {
  constructor(
    private readonly cfg: { zoneId: string; apiToken: string; endpoint?: string; timeoutMs?: number },
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async purge(urls: string[]): Promise<number | null> {
    const base = this.cfg.endpoint ?? 'https://api.cloudflare.com/client/v4';
    try {
      const res = await this.fetchFn(`${base}/zones/${encodeURIComponent(this.cfg.zoneId)}/purge_cache`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.cfg.apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: urls }),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000),
      });
      return res.status;
    } catch {
      return null;
    }
  }
}

export class FakePurgeClient implements CachePurgeClient {
  readonly calls: string[][] = [];
  status: number | null = 200;
  async purge(urls: string[]): Promise<number | null> {
    this.calls.push(urls);
    return this.status;
  }
}

/** Escolhe o cliente pelo ambiente; null = purga desligada (sem credencial e sem fake). */
export function purgeClientFromEnv(env: NodeJS.ProcessEnv = process.env): CachePurgeClient | null {
  if (env.CACHE_PURGE_FAKE === '1') return new FakePurgeClient();
  const zoneId = env.CLOUDFLARE_ZONE_ID?.trim();
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
  return zoneId && apiToken ? new CloudflarePurgeClient({ zoneId, apiToken }) : null;
}

/** Enfileira em linhas de até 30 URLs. Nunca lança: falha só loga. */
export async function enqueuePurge(prisma: PrismaClient, urls: string[], logger: WorkerLogger = console): Promise<number> {
  const unique = [...new Set(urls)];
  if (unique.length === 0) return 0;
  const rows: { urls: string[] }[] = [];
  for (let i = 0; i < unique.length; i += PURGE_BATCH) rows.push({ urls: unique.slice(i, i + PURGE_BATCH) });
  try {
    await prisma.cachePurge.createMany({ data: rows });
    return unique.length;
  } catch (err) {
    logger.error(`purge enqueue failed: ${(err as Error)?.constructor?.name}`);
    return 0;
  }
}

/** 2xx enviado; 4xx (menos 408/429) é token, zona ou URL errados: repetir não ajuda. */
export function classifyPurge(status: number | null): JobOutcome {
  if (status !== null && status >= 200 && status < 300) return { kind: 'done' };
  if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) return { kind: 'fail', error: `http_${status}` };
  return { kind: 'retry', error: status === null ? 'network' : `http_${status}` };
}

export function purgeWorkerConfig(env: NodeJS.ProcessEnv = process.env): QueueWorkerConfig {
  return {
    name: 'cache-purge',
    table: 'CachePurge',
    columns: ['urls'],
    disabled: envFlag(env, 'CACHE_PURGE_DISABLED'),
    pollMs: envPositive(env, 'CACHE_PURGE_POLL_MS', 15_000),
    batch: 10,
    reclaimMs: 5 * 60_000,
    maxAttempts: 8,
    backoffSeconds: [60, 240, 960, 3_600, 14_400, 43_200],
    onAbandoned: 'retry', // purgar duas vezes é inofensivo
    retentionDays: 7,
  };
}

export class CachePurgeWorker extends PgQueueWorker {
  constructor(prisma: PrismaClient, private readonly client: CachePurgeClient, config: QueueWorkerConfig = purgeWorkerConfig(), logger?: WorkerLogger) {
    super(prisma, config, logger);
  }

  protected async handle(job: ClaimedJob): Promise<JobOutcome> {
    return classifyPurge(await this.client.purge(job.urls as string[]));
  }
}
