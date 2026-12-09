import type { PrismaClient } from '@repo/database';
import { envFlag, envPositive, PgQueueWorker, type ClaimedJob, type JobOutcome, type QueueWorkerConfig, type WorkerLogger } from '../queue/worker';
import { classifyAttempt, type WebhookSender } from './sender';
import { EVENT_ID_HEADER, EVENT_TYPE_HEADER, openSecret, SIGNATURE_HEADER, signWebhook } from './signature';

/** 6 tentativas: na hora, 30 s, 2 min, 10 min, 1 h, 6 h (cerca de 7 h no total). */
export const WEBHOOK_BACKOFF_SECONDS = [30, 120, 600, 3_600, 21_600] as const;

export function webhookDispatcherConfig(env: NodeJS.ProcessEnv = process.env): QueueWorkerConfig {
  return {
    name: 'webhook-dispatcher',
    table: 'WebhookDelivery',
    columns: ['endpointId', 'eventId', 'createdAt'],
    disabled: envFlag(env, 'WEBHOOKS_DISABLED'),
    pollMs: envPositive(env, 'WEBHOOKS_POLL_MS', 5_000),
    batch: envPositive(env, 'WEBHOOKS_BATCH', 10),
    reclaimMs: envPositive(env, 'WEBHOOKS_RECLAIM_MS', 120_000),
    maxAttempts: 6,
    backoffSeconds: WEBHOOK_BACKOFF_SECONDS,
    // Reenviar um webhook interrompido é aceitável: o receptor deduplica pelo id do evento.
    onAbandoned: 'retry',
    retentionDays: null, // os eventos são apagados por purgeOldWebhookEvents (cascade)
  };
}

/** Quem avisa o dono quando o endpoint é desligado (e-mail, notificação no painel). */
export interface EndpointDisabledNotifier {
  endpointDisabled(endpointId: string, maskedUrl: string): Promise<void>;
}

export class WebhookDispatcher extends PgQueueWorker {
  constructor(
    prisma: PrismaClient,
    private readonly sender: WebhookSender,
    private readonly notifier: EndpointDisabledNotifier,
    config: QueueWorkerConfig = webhookDispatcherConfig(),
    logger?: WorkerLogger,
  ) {
    super(prisma, config, logger);
  }

  protected async handle(job: ClaimedJob): Promise<JobOutcome> {
    const row = await this.prisma.webhookDelivery.findUnique({
      where: { id: job.id },
      include: { event: { select: { id: true, type: true, payload: true } }, endpoint: true },
    });
    if (!row) return { kind: 'fail', error: 'gone' };
    if (row.endpoint.status !== 'ACTIVE') return { kind: 'fail', error: 'endpoint_disabled' };

    let secret: string;
    try {
      secret = openSecret(row.endpoint);
    } catch {
      return { kind: 'fail', error: 'secret_unreadable' };
    }
    const body = JSON.stringify(row.event.payload);
    // Relógio lido por envio, não por rodada: uma rodada longa assinaria com `t` velho.
    const t = Math.floor(Date.now() / 1000);
    const result = await this.sender.send({
      url: row.endpoint.url,
      body,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AppWebhooks/1.0',
        [EVENT_ID_HEADER]: row.event.id,
        [EVENT_TYPE_HEADER]: row.event.type,
        [SIGNATURE_HEADER]: signWebhook(secret, t, body),
      },
    });

    // Diagnóstico para o painel do integrador; gravado só enquanto ainda somos donos do claim.
    await this.prisma.webhookDelivery.updateMany({
      where: { id: job.id, claimedBy: this.workerId, attempts: job.attempts },
      data: { lastStatusCode: result.statusCode, lastResponseBody: result.responseBody, lastAttemptAt: new Date() },
    });
    if (result.ok) {
      // Monotônico: marca que o endpoint está vivo. É o que impede desligar endpoint saudável.
      const now = new Date();
      await this.prisma.webhookEndpoint.updateMany({
        where: { id: row.endpointId, OR: [{ lastDeliveredAt: null }, { lastDeliveredAt: { lt: now } }] },
        data: { lastDeliveredAt: now },
      });
    }
    return classifyAttempt(result);
  }

  /**
   * Entrega desistida E nenhum sucesso no endpoint desde que o evento nasceu (ou seja, falhou
   * durante toda a janela de backoff): desliga o endpoint e avisa o dono. Condicional, então
   * falhas simultâneas desligam e avisam uma vez só. Por quê não um contador de falhas
   * seguidas: entregas paralelas no mesmo endpoint correm umas sobre as outras no contador.
   */
  protected async afterRecord(job: ClaimedJob, status: 'done' | 'queued' | 'dead'): Promise<void> {
    if (status !== 'dead') return;
    const createdAt = job.createdAt as Date;
    const { count } = await this.prisma.webhookEndpoint.updateMany({
      where: { id: job.endpointId as string, status: 'ACTIVE', OR: [{ lastDeliveredAt: null }, { lastDeliveredAt: { lt: createdAt } }] },
      data: { status: 'DISABLED', disabledAt: new Date(), disabledReason: 'auto' },
    });
    if (count !== 1) return;
    this.logger.warn(`webhook endpoint ${String(job.endpointId)} auto-disabled`);
    const endpoint = await this.prisma.webhookEndpoint.findUnique({ where: { id: job.endpointId as string }, select: { url: true } });
    if (endpoint) await this.notifier.endpointDisabled(job.endpointId as string, maskUrl(endpoint.url)).catch(() => undefined);
  }
}

/** Só a origem: caminho e query podem ser o token do integrador. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname.length > 1 || u.search ? `${u.origin}/…` : u.origin;
  } catch {
    return '';
  }
}
