import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { z } from 'zod';
import { normalizeEmail } from '../auth/auth.service';
import { AppError } from '../common/errors';
import { RateLimiter } from '../common/rate-limiter';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { recordStaffAudit } from '../staff-auth/staff-audit';
import { STAFF_ROLES, staffCan } from '../staff-auth/staff-permissions';
import { SetupToken } from './setup-token';

/** Papel do primeiro admin: o mais forte de `STAFF_ROLES`. O spec confere que ele tem `staff.manage`. */
export const SETUP_ROLE = STAFF_ROLES[0];
/** Chave do `pg_advisory_xact_lock` do setup: dois POST simultâneos entram um de cada vez. */
export const SETUP_LOCK_KEY = 7_270_001;
/** Teto global de tentativas (todas as origens somadas), além do throttle por IP do controller. */
export const SETUP_LIMITER = Symbol('SETUP_LIMITER');
export const setupLimiterFactory = () => new RateLimiter(30, 15 * 60_000);

const setupInput = z.object({
  token: z.string().min(1).max(256),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(254).email(),
});
export type SetupInput = z.infer<typeof setupInput>;

/** Valida o corpo do POST. Erro sai como VALIDATION_FAILED com o campo, nunca com o valor. */
export function parseSetupInput(body: unknown): SetupInput {
  const result = setupInput.safeParse(body);
  if (!result.success) throw new AppError('VALIDATION_FAILED', { field: String(result.error.issues[0]?.path[0] ?? '') });
  return result.data;
}

/**
 * Primeiro acesso: num deploy novo, sem ninguém na equipe, `POST /setup` cria o primeiro admin.
 * Depois disso fecha para sempre e vale o login normal da equipe (Google + código por e-mail).
 *
 * - `required` só enquanto `StaffUser` está vazia e a marca `StaffSetup` não existe.
 * - Proteção: token de uso único (env ou gerado e impresso no log), comparação em tempo
 *   constante, allowlist opcional (`STAFF_BOOTSTRAP_EMAILS`), throttle por IP + teto global.
 * - Corrida: transação com `pg_advisory_xact_lock` que reconfere a tabela vazia, e a PK fixa da
 *   `StaffSetup` (id = 1) como guarda única. Dois POST simultâneos criam exatamente um admin.
 * - O admin nasce como convite (e-mail, sem `googleSub`): o primeiro Google verificado com esse
 *   e-mail adota a linha, como qualquer convite (`StaffAuthService.adopt`).
 */
@Injectable()
export class SetupService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Setup');
  private readonly token = new SetupToken(env.SETUP_TOKEN, (lines) => lines.forEach((line) => this.logger.warn(line)));

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SETUP_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  /** No boot, com setup pendente e sem env, gera e imprime o token (uma vez por processo). */
  async onApplicationBootstrap(): Promise<void> {
    try {
      if (await this.isRequired()) {
        this.token.current();
        if (this.token.source === 'env') this.logger.warn('Setup pendente: abra /setup no admin e use o SETUP_TOKEN do .env.');
      }
    } catch (err) {
      // Banco fora no boot não derruba a API; o token sai na primeira chamada que precisar dele.
      this.logger.error(`status do setup no boot falhou: ${err instanceof Error ? err.constructor.name : 'erro'}`);
    }
  }

  async isRequired(): Promise<boolean> {
    const [staff, marks] = await Promise.all([this.prisma.staffUser.count(), this.prisma.staffSetup.count()]);
    return staff === 0 && marks === 0;
  }

  async complete(input: SetupInput, ip: string): Promise<{ email: string }> {
    const gate = this.limiter.hit('setup');
    if (!gate.allowed) throw new AppError('RATE_LIMITED', { retryInSeconds: gate.resetSeconds });
    // Fechado vem antes do token: depois do primeiro admin, nem o token certo reabre.
    if (!(await this.isRequired())) throw new AppError('SETUP_CLOSED');
    if (!this.token.matches(input.token)) throw new AppError('SETUP_TOKEN_INVALID');

    const email = normalizeEmail(input.email);
    const allowed = env.STAFF_BOOTSTRAP_EMAILS.map(normalizeEmail);
    if (allowed.length > 0 && !allowed.includes(email)) throw new AppError('SETUP_EMAIL_NOT_ALLOWED');
    if (!staffCan(SETUP_ROLE, 'staff.manage')) throw new Error('SETUP_ROLE sem staff.manage: confira STAFF_ROLES');

    let adminId: string;
    try {
      adminId = await this.prisma.$transaction(async (tx) => {
        // $executeRaw, não $queryRaw: a função devolve `void`, que o $queryRaw não desserializa.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SETUP_LOCK_KEY})`;
        if ((await tx.staffUser.count()) > 0 || (await tx.staffSetup.count()) > 0) throw new AppError('SETUP_CLOSED');
        const admin = await tx.staffUser.create({ data: { email, name: input.name, role: SETUP_ROLE } });
        await tx.staffSetup.create({ data: { id: 1, staffUserId: admin.id, ip } });
        return admin.id;
      });
    } catch (err) {
      // Sem o lock (outro caminho gravou a marca): a PK da StaffSetup recusa o segundo.
      if ((err as { code?: string })?.code === 'P2002') throw new AppError('SETUP_CLOSED');
      throw err;
    }

    await recordStaffAudit(this.prisma, {
      action: 'STAFF_SETUP_COMPLETED',
      staffUserId: adminId,
      actorEmail: email,
      targetType: 'StaffUser',
      targetId: adminId,
      ip,
      metadata: { role: SETUP_ROLE, tokenSource: this.token.source },
    });
    this.logger.log('primeiro admin criado; /setup fechado');
    return { email };
  }
}
