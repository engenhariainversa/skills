import { AppError } from '../common/errors';
import type { Mailer } from '../mail/mailer';
import { loginCodeEmail, mfaCodeEmail } from '../mail/templates';
import {
  CODE_MAX_ATTEMPTS,
  CODE_TTL_SECONDS,
  CODES_PER_HOUR,
  RESEND_COOLDOWN_SECONDS,
  addSeconds,
  generateCode,
  generateOpaqueToken,
  hashCode,
  hashToken,
  hashesMatch,
} from './tokens';

/**
 * Código de 6 dígitos por e-mail, com dois usos:
 *
 * - `LOGIN`: o código É o login (fluxo "entrar com e-mail"). Procurado pelo usuário.
 * - `MFA`: segundo fator depois do Google. Procurado pelo `challengeToken`, que só quem passou
 *   no primeiro fator recebeu. Sem o challenge, o código sozinho não abre nada.
 *
 * Serve às duas populações (app e staff): cada uma passa a sua tabela. As tabelas têm o mesmo
 * formato, mas são separadas (`LoginCode` e `StaffLoginCode`), como tudo entre as populações.
 */
export type CodePurpose = 'LOGIN' | 'MFA';

type CodeRow = {
  id: string;
  userId: string;
  purpose: CodePurpose;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
};

/** O pedaço do delegate do Prisma que este serviço usa (`prisma.loginCode` ou `prisma.staffLoginCode`). */
export type CodeStore = {
  findFirst(args: { where: Record<string, unknown>; orderBy?: Record<string, 'asc' | 'desc'> }): Promise<CodeRow | null>;
  count(args: { where: Record<string, unknown> }): Promise<number>;
  create(args: { data: Record<string, unknown> }): Promise<unknown>;
  update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
  updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
};

const CODE_RE = /^\d{6}$/;

export class CodeChallenges {
  constructor(
    private readonly store: CodeStore,
    private readonly mailer: Mailer,
  ) {}

  /**
   * Gera e manda um código. Para `MFA` devolve o `challengeToken` (32 bytes, só o hash no banco)
   * que o cliente apresenta junto do código.
   */
  async issue(user: { id: string; email: string }, purpose: CodePurpose): Promise<{ challengeToken: string | null }> {
    const now = new Date();

    const latest = await this.store.findFirst({
      where: { userId: user.id, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (latest) {
      const elapsed = (now.getTime() - latest.createdAt.getTime()) / 1000;
      if (elapsed < RESEND_COOLDOWN_SECONDS) {
        throw new AppError('CODE_COOLDOWN', { retryInSeconds: Math.ceil(RESEND_COOLDOWN_SECONDS - elapsed) });
      }
    }

    // Teto por conta: as 5 tentativas valem por código, e pedir código novo zeraria a conta.
    // Sem este teto, 60 s de cooldown ainda deixam 5 palpites por minuto, para sempre.
    const lastHour = await this.store.count({ where: { userId: user.id, createdAt: { gte: addSeconds(now, -3600) } } });
    if (lastHour >= CODES_PER_HOUR) throw new AppError('CODE_COOLDOWN', { retryInSeconds: 3600 });

    // Um código ativo por vez, por finalidade: o novo invalida os anteriores.
    await this.store.updateMany({ where: { userId: user.id, purpose, consumedAt: null }, data: { consumedAt: now } });

    const code = generateCode();
    const challengeToken = purpose === 'MFA' ? generateOpaqueToken() : null;
    await this.store.create({
      data: {
        userId: user.id,
        purpose,
        codeHash: hashCode(code),
        challengeHash: challengeToken ? hashToken(challengeToken) : null,
        expiresAt: addSeconds(now, CODE_TTL_SECONDS),
      },
    });
    const mail = purpose === 'MFA' ? mfaCodeEmail : loginCodeEmail;
    await this.mailer.send({ to: user.email, ...mail({ code, minutes: CODE_TTL_SECONDS / 60 }) });
    return { challengeToken };
  }

  /** Login por código: procura o código ativo do usuário. Devolve o id do usuário. */
  async verifyLogin(userId: string, rawCode: string): Promise<string> {
    const row = await this.store.findFirst({
      where: { userId, purpose: 'LOGIN', consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return this.check(row, rawCode);
  }

  /** Segundo fator: procura pelo challenge. Challenge desconhecido responde igual a vencido. */
  async verifyMfa(challengeToken: string, rawCode: string): Promise<string> {
    const row = await this.store.findFirst({
      where: { challengeHash: hashToken(challengeToken), purpose: 'MFA', consumedAt: null },
    });
    return this.check(row, rawCode);
  }

  /**
   * Reenvio do MFA: o challenge antigo (ainda não vencido) aponta o usuário. Devolve null quando
   * não serve mais; quem chama responde `CODE_EXPIRED` e a pessoa volta ao primeiro fator.
   */
  async userOfChallenge(challengeToken: string): Promise<string | null> {
    const row = await this.store.findFirst({
      where: { challengeHash: hashToken(challengeToken), purpose: 'MFA', expiresAt: { gt: new Date() } },
    });
    return row?.userId ?? null;
  }

  private async check(row: CodeRow | null, rawCode: string): Promise<string> {
    const code = rawCode.trim();
    if (!CODE_RE.test(code)) throw new AppError('INVALID_CODE');
    const now = new Date();
    if (!row || row.expiresAt.getTime() <= now.getTime()) throw new AppError('CODE_EXPIRED');
    if (row.attempts >= CODE_MAX_ATTEMPTS) throw new AppError('CODE_LOCKED');

    if (!hashesMatch(row.codeHash, hashCode(code))) {
      await this.store.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw new AppError('CODE_INVALID', { attemptsLeft: CODE_MAX_ATTEMPTS - row.attempts - 1 });
    }

    // Consumo atômico: duas verificações em corrida com o mesmo código, só uma passa.
    const consumed = await this.store.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: now } });
    if (consumed.count === 0) throw new AppError('CODE_EXPIRED');
    return row.userId;
  }
}
