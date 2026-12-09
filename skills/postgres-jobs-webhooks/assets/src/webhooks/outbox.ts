import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@repo/database';

/**
 * Outbox transacional. Chame `emitWebhook` com o `tx` da transação que muda o estado: o
 * evento existe se e somente se a mudança commitou. Nada de HTTP aqui; o dispatcher envia.
 *
 * `idempotencyKey` identifica a OCORRÊNCIA, não o recurso: `<recurso>:<id>:<evento>:<versão>`.
 * Dois caminhos que gravam a mesma mudança (dois workers, uma etapa recuperada) geram a mesma
 * chave e o unique descarta o segundo. A versão vem de um contador (`statusVersion`) que a
 * própria transação incrementou com compare-and-set.
 */
export interface EmitInput {
  /** Dono dos endpoints que recebem (conta, workspace, site...). */
  ownerId: string;
  type: string;
  idempotencyKey: string;
  /** Só ids, status e códigos estáveis. Nunca conteúdo sensível nem chave. */
  data: Prisma.InputJsonObject;
  occurredAt?: Date;
}

/** Devolve o id do evento, ou null se nenhum endpoint assina (nada é gravado). */
export async function emitWebhook(tx: Prisma.TransactionClient, input: EmitInput): Promise<string | null> {
  const endpoints = await tx.webhookEndpoint.findMany({
    where: { ownerId: input.ownerId, status: 'ACTIVE', events: { has: input.type } },
    select: { id: true },
  });
  if (endpoints.length === 0) return null;

  const id = randomUUID();
  const occurredAt = input.occurredAt ?? new Date();
  // O corpo enviado é este, gravado uma vez: toda tentativa manda os mesmos bytes, com `t` novo.
  const payload = { id, type: input.type, occurredAt: occurredAt.toISOString(), data: input.data };
  const created = await tx.webhookEvent.createMany({
    data: [{ id, ownerId: input.ownerId, type: input.type, idempotencyKey: input.idempotencyKey, payload, occurredAt }],
    skipDuplicates: true,
  });
  if (created.count === 0) return null; // mesma ocorrência já enfileirada
  await tx.webhookDelivery.createMany({
    data: endpoints.map((e) => ({ endpointId: e.id, eventId: id, nextAttemptAt: occurredAt })),
  });
  return id;
}

/**
 * Retenção dos eventos (as entregas vão junto por cascade), em lotes de 1000 ids: nenhum
 * DELETE trava uma faixa grande. Rode num job diário com chave própria de liga/desliga.
 */
export async function purgeOldWebhookEvents(prisma: PrismaClient, days: number, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  let deleted = 0;
  for (;;) {
    const batch = await prisma.webhookEvent.findMany({
      where: { createdAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 1000,
    });
    if (batch.length === 0) return deleted;
    const { count } = await prisma.webhookEvent.deleteMany({ where: { id: { in: batch.map((e) => e.id) } } });
    deleted += count;
    if (batch.length < 1000) return deleted;
  }
}
