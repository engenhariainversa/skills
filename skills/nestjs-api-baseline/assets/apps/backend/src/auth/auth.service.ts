import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { User } from '@repo/database';
import { AppError } from '../common/errors';
import { env } from '../config/env';
import { MAILER, type Mailer } from '../mail/mailer';
import { PrismaService } from '../prisma/prisma.service';
import { CodeChallenges, type CodeStore } from './code-challenges';
import { GOOGLE_OIDC, type GoogleOidc } from './google-oidc';
import type { VerifiedIdentity } from './identity-verifier';
import { REALMS, RealmTokens, type RealmJwtPayload } from './realm';
import { RefreshTokensService } from './refresh-tokens.service';
import { RESEND_COOLDOWN_SECONDS, TRUSTED_DEVICE_TTL_SECONDS, addSeconds, generateOpaqueToken, hashToken } from './tokens';

export type SessionTokens = { accessToken: string; refreshToken: string; trustedDeviceToken?: string | null };

export type MfaChallenge = { challengeToken: string; emailHint: string; resendAvailableInSeconds: number };

/** Resultado do primeiro fator: sessão pronta, ou um segundo fator a cumprir. */
export type LoginResult = { session: SessionTokens; mfa: null } | { session: null; mfa: MfaChallenge };

export type GoogleWebLogin = { code: string; codeVerifier: string; redirectUri: string; nonce: string };
export type LoginContext = { device: string | null; deviceToken: string | null };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new AppError('INVALID_EMAIL');
  return email;
}

/** `ana@example.com` → `a••@example.com`: a tela do código mostra para onde foi, sem expor o e-mail. */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}••@${domain}`;
}

/**
 * Autenticação da população `app` (web, m., mobile). A de staff mora em `staff-auth/` e não
 * divide tabela, segredo nem cookie com esta.
 *
 * Fatores:
 * - Google (OIDC verificado no servidor) é o login principal. Depois dele vem o código por e-mail
 *   (MFA) conforme `APP_MFA`: `new-device` (padrão: aparelho sem `trustedDevice` válido), `always`
 *   ou `off`.
 * - "Entrar com e-mail" (só o código) existe para quem não tem Google, enquanto `APP_EMAIL_LOGIN`
 *   estiver ligado. O código prova a posse do e-mail; é um fator só. Produto que exige dois
 *   fatores para todo mundo desliga `APP_EMAIL_LOGIN`.
 *
 * Sessão: access JWT curto (`aud: app`, `kind: session`) + refresh opaco rotativo por família.
 */
@Injectable()
export class AuthService {
  private readonly codes: CodeChallenges;

  constructor(
    private readonly prisma: PrismaService,
    private readonly refreshTokens: RefreshTokensService,
    private readonly tokens: RealmTokens,
    @Inject(MAILER) mailer: Mailer,
    @Inject(GOOGLE_OIDC) private readonly google: GoogleOidc,
  ) {
    this.codes = new CodeChallenges(prisma.loginCode as unknown as CodeStore, mailer);
  }

  // ── Google ────────────────────────────────────────────────────────────────

  async signInWithGoogle(input: GoogleWebLogin, ctx: LoginContext): Promise<LoginResult> {
    return this.afterGoogle(await this.google.exchangeCode(input), ctx);
  }

  /** Mobile nativo: o SDK do Google entregou o id_token ao app. */
  async signInWithGoogleIdToken(idToken: string, nonce: string | null, ctx: LoginContext): Promise<LoginResult> {
    return this.afterGoogle(await this.google.verifyIdToken({ idToken, nonce }), ctx);
  }

  private async afterGoogle(identity: VerifiedIdentity, ctx: LoginContext): Promise<LoginResult> {
    const user = await this.linkGoogle(identity);
    if (!user.isActive) throw new AppError('UNAUTHENTICATED');
    if (await this.mfaRequired(user, ctx.deviceToken)) {
      const { challengeToken } = await this.codes.issue(user, 'MFA');
      return {
        session: null,
        mfa: { challengeToken: challengeToken!, emailHint: maskEmail(user.email), resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS },
      };
    }
    return { session: await this.issueSession(user, ctx.device), mfa: null };
  }

  /**
   * Vínculo por `googleSub` (id estável). Na falta dele, por e-mail, só com `email_verified`.
   * E-mail já vinculado a OUTRO `googleSub` é conflito, nunca troca silenciosa de dono.
   */
  private async linkGoogle(identity: VerifiedIdentity): Promise<User> {
    const bySub = await this.prisma.user.findUnique({ where: { googleSub: identity.subject } });
    if (bySub) return bySub;

    if (!identity.email || !identity.emailVerified) throw new AppError('OAUTH_EMAIL_UNVERIFIED');
    const email = normalizeEmail(identity.email);
    const byEmail = await this.prisma.user.findUnique({ where: { email } });
    if (byEmail) {
      if (byEmail.googleSub && byEmail.googleSub !== identity.subject) throw new AppError('OAUTH_ACCOUNT_CONFLICT');
      return this.prisma.user.update({
        where: { id: byEmail.id },
        data: { googleSub: identity.subject, emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date() },
      });
    }
    return this.prisma.user.create({
      data: { email, googleSub: identity.subject, name: identity.name, emailVerifiedAt: new Date() },
    });
  }

  private async mfaRequired(user: User, deviceToken: string | null): Promise<boolean> {
    if (env.APP_MFA === 'off') return false;
    if (env.APP_MFA === 'always' || !deviceToken) return true;
    const device = await this.prisma.trustedDevice.findUnique({ where: { tokenHash: hashToken(deviceToken) } });
    const valid = !!device && device.userId === user.id && !device.revokedAt && device.expiresAt.getTime() > Date.now();
    if (valid) await this.prisma.trustedDevice.update({ where: { id: device.id }, data: { lastUsedAt: new Date() } });
    return !valid;
  }

  // ── Segundo fator ─────────────────────────────────────────────────────────

  async verifyMfaCode(challengeToken: string, code: string, trustDevice: boolean, device: string | null): Promise<SessionTokens> {
    const userId = await this.codes.verifyMfa(challengeToken, code);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) throw new AppError('UNAUTHENTICATED');
    const session = await this.issueSession(user, device);
    if (!trustDevice || env.APP_MFA !== 'new-device') return session;

    const trustedDeviceToken = generateOpaqueToken();
    await this.prisma.trustedDevice.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(trustedDeviceToken),
        label: device,
        expiresAt: addSeconds(new Date(), TRUSTED_DEVICE_TTL_SECONDS),
      },
    });
    return { ...session, trustedDeviceToken };
  }

  async resendMfaCode(challengeToken: string): Promise<MfaChallenge> {
    const userId = await this.codes.userOfChallenge(challengeToken);
    const user = userId ? await this.prisma.user.findUnique({ where: { id: userId } }) : null;
    if (!user || !user.isActive) throw new AppError('CODE_EXPIRED');
    const issued = await this.codes.issue(user, 'MFA');
    return { challengeToken: issued.challengeToken!, emailHint: maskEmail(user.email), resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS };
  }

  /** "Esquecer este aparelho" e troca de e-mail: o próximo Google pede o código de novo. */
  async revokeTrustedDevices(userId: string): Promise<number> {
    const { count } = await this.prisma.trustedDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }

  // ── Entrar com e-mail (só código) ─────────────────────────────────────────

  async requestLoginCode(rawEmail: string): Promise<{ resendAvailableInSeconds: number }> {
    if (!env.APP_EMAIL_LOGIN) throw new AppError('FORBIDDEN');
    const email = normalizeEmail(rawEmail);
    // Login e cadastro são o mesmo fluxo: o código prova o e-mail.
    const user = await this.prisma.user.upsert({ where: { email }, update: {}, create: { email } });
    // Conta suspensa: nada sai e a resposta é a mesma.
    if (user.isActive) await this.codes.issue(user, 'LOGIN');
    return { resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS };
  }

  async verifyLoginCode(rawEmail: string, code: string, device: string | null = null): Promise<SessionTokens> {
    if (!env.APP_EMAIL_LOGIN) throw new AppError('FORBIDDEN');
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(rawEmail) } });
    // E-mail desconhecido responde igual a "sem código ativo": nada vaza sobre quem tem conta.
    if (!user || !user.isActive) throw new AppError('CODE_EXPIRED');
    await this.codes.verifyLogin(user.id, code);
    const verified = await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
    });
    return this.issueSession(verified, device);
  }

  // ── Sessão ────────────────────────────────────────────────────────────────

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

  /** Só aceita access token do app (`aud: app`, `kind: session`, segredo do app). */
  verifyAccessToken(token: string): Promise<RealmJwtPayload> {
    return this.tokens.verify('app', 'session', token);
  }

  private async issueSession(user: User, device: string | null, familyId: string = randomUUID()): Promise<SessionTokens> {
    const accessToken = await this.tokens.sign('app', 'session', user);
    const refreshToken = generateOpaqueToken();
    await this.refreshTokens.create({
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      familyId,
      device,
      expiresAt: addSeconds(new Date(), REALMS.app.refreshTtlSeconds),
    });
    return { accessToken, refreshToken };
  }
}
