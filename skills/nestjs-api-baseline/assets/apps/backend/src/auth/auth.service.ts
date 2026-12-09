import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@repo/database';
import { AppError } from '../common/errors';
import { MAILER, type Mailer } from '../mail/mailer';
import { loginCodeEmail } from '../mail/templates';
import { PrismaService } from '../prisma/prisma.service';
import { RefreshTokensService } from './refresh-tokens.service';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CODE_MAX_ATTEMPTS,
  CODE_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  RESEND_COOLDOWN_SECONDS,
  addSeconds,
  generateCode,
  generateOpaqueToken,
  hashCode,
  hashToken,
  hashesMatch,
} from './tokens';

export type AccessTokenPayload = { sub: string; email: string; kind: 'session' };
export type SessionTokens = { accessToken: string; refreshToken: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_RE = /^\d{6}$/;

function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new AppError('INVALID_EMAIL');
  return email;
}

/**
 * Login sem senha por código de e-mail + sessão com refresh token opaco e rotativo.
 *
 * Código: 6 dígitos, guardado como sha256(código + pepper), TTL de 10 min, 5 tentativas e
 * bloqueio, reenvio só depois de 60 s, consumo atômico (updateMany com `consumedAt: null`).
 * Refresh: 32 bytes aleatórios, só o hash no banco, rotação a cada uso, família por login.
 * Token já rotacionado que aparece de novo = roubo: a família inteira cai.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refreshTokens: RefreshTokensService,
    private readonly jwt: JwtService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  async requestLoginCode(rawEmail: string): Promise<{ resendAvailableInSeconds: number }> {
    const email = normalizeEmail(rawEmail);
    const user = await this.prisma.user.upsert({ where: { email }, update: {}, create: { email } });
    const now = new Date();

    const latest = await this.prisma.loginCode.findFirst({
      where: { userId: user.id, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (latest) {
      const elapsed = (now.getTime() - latest.createdAt.getTime()) / 1000;
      if (elapsed < RESEND_COOLDOWN_SECONDS) {
        throw new AppError('CODE_COOLDOWN', { retryInSeconds: Math.ceil(RESEND_COOLDOWN_SECONDS - elapsed) });
      }
    }

    // Um código ativo por vez: o novo invalida os anteriores.
    await this.prisma.loginCode.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { consumedAt: now },
    });
    const code = generateCode();
    await this.prisma.loginCode.create({
      data: { userId: user.id, codeHash: hashCode(code), expiresAt: addSeconds(now, CODE_TTL_SECONDS) },
    });
    await this.mailer.send({ to: email, ...loginCodeEmail({ code, minutes: CODE_TTL_SECONDS / 60 }) });
    return { resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS };
  }

  async verifyLoginCode(rawEmail: string, rawCode: string, device: string | null = null): Promise<SessionTokens> {
    const email = normalizeEmail(rawEmail);
    const code = rawCode.trim();
    if (!CODE_RE.test(code)) throw new AppError('INVALID_CODE');

    const now = new Date();
    const user = await this.prisma.user.findUnique({ where: { email } });
    // E-mail desconhecido responde igual a "sem código ativo": nada vaza sobre quem tem conta.
    if (!user) throw new AppError('CODE_EXPIRED');

    const loginCode = await this.prisma.loginCode.findFirst({
      where: { userId: user.id, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!loginCode || loginCode.expiresAt.getTime() <= now.getTime()) throw new AppError('CODE_EXPIRED');
    if (loginCode.attempts >= CODE_MAX_ATTEMPTS) throw new AppError('CODE_LOCKED');

    if (!hashesMatch(loginCode.codeHash, hashCode(code))) {
      await this.prisma.loginCode.update({ where: { id: loginCode.id }, data: { attempts: { increment: 1 } } });
      throw new AppError('CODE_INVALID', { attemptsLeft: CODE_MAX_ATTEMPTS - loginCode.attempts - 1 });
    }

    // Consumo atômico: duas verificações em corrida com o mesmo código, só uma passa.
    const consumed = await this.prisma.loginCode.updateMany({
      where: { id: loginCode.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (consumed.count === 0) throw new AppError('CODE_EXPIRED');

    const verified = await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: user.emailVerifiedAt ?? now },
    });
    return this.issueSession(verified, device);
  }

  async refreshSession(rawToken: string, device: string | null = null): Promise<SessionTokens> {
    const stored = await this.refreshTokens.findByHash(hashToken(rawToken));
    if (!stored) throw new AppError('UNAUTHENTICATED');

    if (stored.revokedAt) {
      // Reuso de um token já rotacionado: assuma roubo e derrube a família.
      await this.refreshTokens.revokeFamily(stored.familyId);
      // Registre na auditoria aqui (ação REFRESH_TOKEN_REUSED, metadata { familyId }).
      throw new AppError('UNAUTHENTICATED');
    }
    if (stored.expiresAt.getTime() <= Date.now()) throw new AppError('UNAUTHENTICATED');

    // Duas renovações em corrida com o mesmo token: a segunda perde aqui e conta como reuso.
    if (!(await this.refreshTokens.revoke(stored.id))) {
      await this.refreshTokens.revokeFamily(stored.familyId);
      throw new AppError('UNAUTHENTICATED');
    }

    const user = await this.prisma.user.findUnique({ where: { id: stored.userId } });
    if (!user || !user.isActive) throw new AppError('UNAUTHENTICATED');
    return this.issueSession(user, device ?? stored.device, stored.familyId);
  }

  /** Logout derruba a família. Token desconhecido não é erro: a sessão já não existe. */
  async logout(rawToken: string): Promise<boolean> {
    const stored = await this.refreshTokens.findByHash(hashToken(rawToken));
    if (stored) await this.refreshTokens.revokeFamily(stored.familyId);
    return true;
  }

  /**
   * Valida um access token. O `kind` decide a porta: todo JWT da API divide o segredo, então
   * só `kind: 'session'` abre esta. Ticket de tempo real e outros tipos são recusados aqui.
   */
  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    let payload: Partial<AccessTokenPayload>;
    try {
      payload = await this.jwt.verifyAsync<Partial<AccessTokenPayload>>(token);
    } catch {
      throw new AppError('UNAUTHENTICATED');
    }
    if (payload.kind !== 'session' || !payload.sub) throw new AppError('UNAUTHENTICATED');
    return { sub: payload.sub, email: payload.email ?? '', kind: 'session' };
  }

  private async issueSession(user: User, device: string | null, familyId: string = randomUUID()): Promise<SessionTokens> {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, kind: 'session' };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: ACCESS_TOKEN_TTL_SECONDS });
    const refreshToken = generateOpaqueToken();
    await this.refreshTokens.create({
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      familyId,
      device,
      expiresAt: addSeconds(new Date(), REFRESH_TOKEN_TTL_SECONDS),
    });
    return { accessToken, refreshToken };
  }
}
