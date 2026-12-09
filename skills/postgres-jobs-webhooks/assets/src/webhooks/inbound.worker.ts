import type { IncomingMessage } from 'node:http';
import type { PrismaClient } from '@repo/database';
import { envFlag, envPositive, PgQueueWorker, type ClaimedJob, type JobOutcome, type QueueWorkerConfig, type WorkerLogger } from '../queue/worker';

/** Token do Nest: lista de `InboundProvider`, um por provedor. */
export const INBOUND_PROVIDERS = 'INBOUND_PROVIDERS';

/** Estado do objeto como o PROVEDOR diz agora (nunca como o corpo do webhook disse). */
export interface ProviderObject {
  ref: string;
  status: string;
  amountMinor: number;
  /** ISO 4217. Dinheiro nunca anda sem a moeda. */
  currency: string;
}

/** Adapter do provedor (pagamento, rede social, e-mail...). Um por provedor. */
export interface InboundProvider {
  readonly name: string;
  /** HMAC sobre os bytes recebidos, em tempo constante; false = recusa. Nunca lança. */
  verify(rawBody: Buffer, headers: IncomingMessage['headers']): boolean;
  /** Id da ENTREGA (dedupe), tipo e referência do objeto. Lança se o formato não é conhecido. */
  parse(body: unknown, headers: IncomingMessage['headers']): { deliveryId: string; type: string; ref: string | null };
  /** Lê o objeto na API do provedor. null = o provedor não conhece a ref (definitivo). */
  fetch(ref: string): Promise<ProviderObject | null>;
}

/** Aplica no domínio. Idempotente: upsert por @@unique([provider, ref]) e transição só para frente. */
export interface InboundApplier {
  apply(provider: string, object: ProviderObject): Promise<void>;
}

/** Erro do provedor com status HTTP: decide entre repetir e desistir. */
export class ProviderHttpError extends Error {
  constructor(readonly status: number) {
    super(`provider answered ${status}`);
    this.name = 'ProviderHttpError';
  }
}

export function inboundWorkerConfig(env: NodeJS.ProcessEnv = process.env): QueueWorkerConfig {
  return {
    name: 'inbound-webhooks',
    table: 'InboundEvent',
    columns: ['provider', 'type', 'ref'],
    disabled: envFlag(env, 'INBOUND_WEBHOOKS_DISABLED'),
    pollMs: envPositive(env, 'INBOUND_WEBHOOKS_POLL_MS', 30_000),
    batch: 10,
    reclaimMs: 5 * 60_000,
    maxAttempts: 5,
    backoffSeconds: [60, 120, 240, 480],
    // Reprocessar é seguro: a leitura é no provedor e a aplicação é idempotente.
    onAbandoned: 'retry',
    retentionDays: 90,
  };
}

/**
 * Processa os eventos gravados pelo controller. É também o cron de retry: evento que o
 * processo não chegou a processar (caiu depois do 200) ou cuja leitura falhou volta na
 * próxima rodada com backoff.
 */
export class InboundWorker extends PgQueueWorker {
  private readonly providers: Map<string, InboundProvider>;

  constructor(
    prisma: PrismaClient,
    providers: InboundProvider[],
    private readonly applier: InboundApplier,
    config: QueueWorkerConfig = inboundWorkerConfig(),
    logger?: WorkerLogger,
  ) {
    super(prisma, config, logger);
    this.providers = new Map(providers.map((p) => [p.name, p]));
  }

  protected async handle(job: ClaimedJob): Promise<JobOutcome> {
    const provider = this.providers.get(job.provider as string);
    if (!provider) return { kind: 'fail', error: 'unknown_provider' };
    const ref = job.ref as string | null;
    if (!ref) return { kind: 'done' }; // evento sem objeto (ping, tipo ignorado): fica só no log
    let object: ProviderObject | null;
    try {
      object = await provider.fetch(ref);
    } catch (err) {
      if (err instanceof ProviderHttpError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        return { kind: 'fail', error: `provider_${err.status}` };
      }
      return { kind: 'retry', error: err instanceof ProviderHttpError ? `provider_${err.status}` : 'provider_unreachable' };
    }
    if (!object) return { kind: 'fail', error: 'unknown_ref' };
    await this.applier.apply(provider.name, object);
    return { kind: 'done' };
  }
}
