import { Controller, HttpCode, HttpException, HttpStatus, Inject, Logger, Param, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import type { IncomingMessage } from 'node:http';
import { PRISMA } from '../prisma/prisma.module'; // token do PrismaClient no seu backend
import { INBOUND_PROVIDERS, InboundWorker, type InboundProvider } from './inbound.worker';

/**
 * POST /webhooks/<provedor>: "aceita, grava, responde 200, depois pensa".
 *
 * 1. Assinatura sobre os BYTES recebidos (`req.rawBody`; app criado com `rawBody: true`).
 *    Inválida → 401 e nada é gravado.
 * 2. Grava o evento bruto (corpo exato + headers da allowlist) como RECEIVED.
 *    `@@unique([provider, deliveryId])` repetido (P2002) → 200 "duplicate": o provedor reenviou.
 * 3. Responde 200 já. O processamento (buscar o estado NO PROVEDOR e aplicar) é da fila
 *    `InboundWorker`, que também é o cron de retry.
 * 4. Só responde erro (503) quando a gravação falhou: aí o provedor precisa reenviar.
 *
 * Sem rate limit por IP aqui: IPs de saída de provedor são compartilhados e um limite derruba
 * reenvio legítimo. Teto contra abuso fica no proxy.
 */

/** Únicos headers guardados: assinatura, rastreio, agente. Nunca Authorization nem cookie. */
export const STORED_HEADERS = ['x-signature', 'x-webhook-signature', 'x-request-id', 'user-agent', 'content-type'] as const;

export function storedHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of STORED_HEADERS) {
    const v = headers[name];
    if (typeof v === 'string') out[name] = v;
    else if (Array.isArray(v)) out[name] = v.join(', ');
  }
  return out;
}

/** Classe + código Prisma; nunca a mensagem (erro de validação do Prisma imprime o corpo). */
function errorKind(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? `${err.name} ${code}` : err.name;
}

@Controller('webhooks')
export class InboundWebhooksController {
  private readonly logger = new Logger(InboundWebhooksController.name);
  private readonly providers: Map<string, InboundProvider>;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(INBOUND_PROVIDERS) providers: InboundProvider[],
    private readonly worker: InboundWorker,
  ) {
    this.providers = new Map(providers.map((p) => [p.name, p]));
  }

  @Post(':provider')
  @HttpCode(200)
  async receive(@Param('provider') name: string, @Req() req: RawBodyRequest<IncomingMessage>): Promise<{ ok: true; duplicate?: true }> {
    const provider = this.providers.get(name);
    if (!provider) throw new HttpException({ ok: false }, HttpStatus.NOT_FOUND);
    const raw = req.rawBody;
    if (!raw) throw new HttpException({ ok: false }, HttpStatus.BAD_REQUEST);
    if (!provider.verify(raw, req.headers)) throw new HttpException({ ok: false }, HttpStatus.UNAUTHORIZED);

    const body = raw.toString('utf8');
    let parsed: ReturnType<InboundProvider['parse']>;
    try {
      parsed = provider.parse(JSON.parse(body), req.headers);
    } catch {
      throw new HttpException({ ok: false }, HttpStatus.BAD_REQUEST);
    }

    try {
      await this.prisma.inboundEvent.create({
        data: {
          provider: provider.name,
          deliveryId: parsed.deliveryId,
          type: parsed.type,
          ref: parsed.ref,
          headers: storedHeaders(req.headers),
          rawBody: body,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return { ok: true, duplicate: true };
      this.logger.error(`inbound webhook not stored (${provider.name}): ${errorKind(err)}`);
      throw new HttpException({ ok: false }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    this.worker.kick();
    return { ok: true };
  }
}
