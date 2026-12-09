import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import { createHash } from 'node:crypto';
import { PRISMA } from '../prisma/prisma.module'; // token do PrismaClient no seu backend

/**
 * `Idempotency-Key` em POST de API pública (criar cobrança, pedido, envio...).
 *
 * - A chave vale por escopo (a chave de API, a conta): `@@unique([scope, key])`.
 * - Primeira requisição grava IN_PROGRESS com lock de LOCK_MS e executa.
 * - Repetição com o MESMO corpo (hash do JSON canônico) devolve o recurso guardado (replay).
 * - Repetição com corpo DIFERENTE → IDEMPOTENCY_KEY_REUSED (422).
 * - Repetição enquanto a primeira roda → IDEMPOTENCY_IN_PROGRESS (409). Lock vencido = o
 *   processo morreu: a chave pode ser assumida.
 * - Falha na execução libera a chave (nada foi criado): o cliente tenta de novo com a mesma.
 * - TTL de 24 h; purge de hora em hora, desligável com IDEMPOTENCY_PURGE_DISABLED=1.
 */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_LOCK_MS = 2 * 60 * 1000;
/** 1 a 255 caracteres ASCII visíveis. Valide no controller antes de chamar `run`. */
export const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{1,255}$/;

export type IdempotencyErrorCode = 'IDEMPOTENCY_KEY_REUSED' | 'IDEMPOTENCY_IN_PROGRESS';

export class IdempotencyError extends Error {
  constructor(readonly code: IdempotencyErrorCode) {
    super(code);
    this.name = 'IdempotencyError';
  }
  /** 422 para corpo diferente, 409 para "ainda rodando" (o cliente espera e repete). */
  get httpStatus(): number {
    return this.code === 'IDEMPOTENCY_KEY_REUSED' ? 422 : 409;
  }
}

/** JSON com chaves ordenadas em todo nível: o mesmo corpo sempre dá o mesmo hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function requestHashOf(body: unknown): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}

export interface IdempotentResult {
  resourceId: string;
  responseStatus: number;
  /** true = devolvido do registro; responda com o header `Idempotent-Replayed: true`. */
  replayed: boolean;
}

type Claim = { kind: 'owned'; rowId: string } | { kind: 'replay'; resourceId: string; responseStatus: number } | { kind: 'retry' };

@Injectable()
export class IdempotencyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IdempotencyService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  onModuleInit(): void {
    if (process.env.IDEMPOTENCY_PURGE_DISABLED === '1') return;
    this.timer = setInterval(() => void this.purgeExpired().catch((e: unknown) => this.logger.error(`purge failed: ${(e as Error)?.name}`)), 60 * 60 * 1000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Executa `execute` no máximo uma vez por (scope, key). `execute` cria o recurso e devolve
   * o id; a resposta da repetição é montada a partir dele (o recurso é a fonte da verdade).
   */
  async run(scope: string, key: string, body: unknown, execute: () => Promise<{ id: string }>, responseStatus = 201, now = new Date()): Promise<IdempotentResult> {
    const requestHash = requestHashOf(body);
    // Só repete quando uma requisição concorrente apagou ou assumiu a linha no meio.
    for (let attempt = 0; attempt < 3; attempt++) {
      const claim = await this.claim(scope, key, requestHash, now);
      if (claim.kind === 'retry') continue;
      if (claim.kind === 'replay') return { resourceId: claim.resourceId, responseStatus: claim.responseStatus, replayed: true };

      let resourceId: string;
      try {
        resourceId = (await execute()).id;
      } catch (error) {
        await this.prisma.idempotencyKey
          .deleteMany({ where: { id: claim.rowId, status: 'IN_PROGRESS' } })
          .catch((e: unknown) => this.logger.error(`release failed: ${(e as Error)?.name}`));
        throw error;
      }
      await this.prisma.idempotencyKey.updateMany({
        where: { id: claim.rowId, status: 'IN_PROGRESS' },
        data: { status: 'COMPLETED', resourceId, responseStatus },
      });
      return { resourceId, responseStatus, replayed: false };
    }
    throw new IdempotencyError('IDEMPOTENCY_IN_PROGRESS');
  }

  async purgeExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.idempotencyKey.deleteMany({ where: { createdAt: { lte: new Date(now.getTime() - IDEMPOTENCY_TTL_MS) } } });
    return count;
  }

  private async claim(scope: string, key: string, requestHash: string, now: Date): Promise<Claim> {
    const lockedUntil = new Date(now.getTime() + IDEMPOTENCY_LOCK_MS);
    try {
      const row = await this.prisma.idempotencyKey.create({ data: { scope, key, requestHash, lockedUntil }, select: { id: true } });
      return { kind: 'owned', rowId: row.id };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }

    const existing = await this.prisma.idempotencyKey.findUnique({ where: { scope_key: { scope, key } } });
    if (!existing) return { kind: 'retry' };
    if (existing.createdAt.getTime() <= now.getTime() - IDEMPOTENCY_TTL_MS) {
      // Esquecida (o purge ainda não passou): a chave é nova de novo.
      await this.prisma.idempotencyKey.deleteMany({ where: { id: existing.id, updatedAt: existing.updatedAt } });
      return { kind: 'retry' };
    }
    if (existing.requestHash !== requestHash) throw new IdempotencyError('IDEMPOTENCY_KEY_REUSED');
    if (existing.status === 'COMPLETED' && existing.resourceId) {
      return { kind: 'replay', resourceId: existing.resourceId, responseStatus: existing.responseStatus ?? 201 };
    }
    if (existing.lockedUntil > now) throw new IdempotencyError('IDEMPOTENCY_IN_PROGRESS');
    // Quem pegou morreu: assume, a não ser que outra requisição tenha acabado de assumir.
    const taken = await this.prisma.idempotencyKey.updateMany({
      where: { id: existing.id, status: 'IN_PROGRESS', lockedUntil: existing.lockedUntil },
      data: { lockedUntil },
    });
    return taken.count === 1 ? { kind: 'owned', rowId: existing.id } : { kind: 'retry' };
  }
}
