import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { StaffUser } from '@repo/database';
import { maskEmail, normalizeEmail, type MfaChallenge, type SessionTokens } from '../auth/auth.service';
import { CodeChallenges, type CodeStore } from '../auth/code-challenges';
import { GOOGLE_OIDC, type GoogleOidc } from '../auth/google-oidc';
import type { VerifiedIdentity } from '../auth/identity-verifier';
import { REALMS, RealmTokens, type RealmJwtPayload } from '../auth/realm';
import { RESEND_COOLDOWN_SECONDS, addSeconds, generateOpaqueToken, hashToken } from '../auth/tokens';
import { AppError } from '../common/errors';
import { env } from '../config/env';
import { MAILER, type Mailer } from '../mail/mailer';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Autenticação da equipe (população `staff`: CMS e admin). Nada aqui toca `User`, `LoginCode`
 * ou `RefreshToken`: as tabelas são `StaffUser`, `StaffLoginCode` e `StaffRefreshToken`.
 *
 * - Entrada só por Google + código por e-mail, SEMPRE (sem "confiar neste aparelho", sem
 *   "entrar só com e-mail"). Quem opera o produto vê dados de todos os clientes.
 * - Ninguém se cadastra: o membro é convidado (linha com e-mail e sem `googleSub`) e o primeiro
 *   Google verificado com aquele e-mail adota a linha. O primeiro admin vem de
 *   `STAFF_BOOTSTRAP_EMAILS` enquanto a tabela estiver vazia.
 * - Sessão curta (`REALMS.staff`), segredo próprio (`STAFF_JWT_SECRET`), `aud: staff`.
 */
@Injectable()
export class StaffAuthService {
  private readonly codes: CodeChallenges;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: RealmTokens,
    @Inject(MAILER) mailer: Mailer,
    @Inject(GOOGLE_OIDC) private readonly google: GoogleOidc,
  ) {
    this.codes = new CodeChallenges(prisma.staffLoginCode as unknown as CodeStore, mailer);
  }

  async signInWithGoogle(input: { code: string; codeVerifier: string; redirectUri: string; nonce: string }): Promise<MfaChallenge> {
    const staff = await this.adopt(await this.google.exchangeCode(input));
    const { challengeToken } = await this.codes.issue(staff, 'MFA');
    return { challengeToken: challengeToken!, emailHint: maskEmail(staff.email), resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS };
  }

  async resendMfaCode(challengeToken: string): Promise<MfaChallenge> {
    const staffId = await this.codes.userOfChallenge(challengeToken);
    const staff = staffId ? await this.prisma.staffUser.findUnique({ where: { id: staffId } }) : null;
    if (!staff || !staff.isActive) throw new AppError('CODE_EXPIRED');
    const issued = await this.codes.issue(staff, 'MFA');
    return { challengeToken: issued.challengeToken!, emailHint: maskEmail(staff.email), resendAvailableInSeconds: RESEND_COOLDOWN_SECONDS };
  }

  async verifyMfaCode(challengeToken: string, code: string, device: string | null): Promise<SessionTokens> {
    const staffId = await this.codes.verifyMfa(challengeToken, code);
    const staff = await this.prisma.staffUser.findUnique({ where: { id: staffId } });
    if (!staff || !staff.isActive) throw new AppError('UNAUTHENTICATED');
    await this.prisma.staffUser.update({ where: { id: staff.id }, data: { lastLoginAt: new Date() } });
    // Registre na auditoria de staff aqui (STAFF_LOGIN, metadata { device }).
    return this.issueSession(staff, device);
  }

  /** Mesma regra do app: rotação a cada uso, reuso derruba a família. Tabela própria. */
  async refreshSession(rawToken: string): Promise<SessionTokens> {
    const stored = await this.prisma.staffRefreshToken.findUnique({ where: { tokenHash: hashToken(rawToken) } });
    if (!stored) throw new AppError('UNAUTHENTICATED');
    const revoke = (where: Record<string, unknown>) =>
      this.prisma.staffRefreshToken.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date() } });

    if (stored.revokedAt || stored.expiresAt.getTime() <= Date.now()) {
      if (stored.revokedAt) await revoke({ familyId: stored.familyId });
      throw new AppError('UNAUTHENTICATED');
    }
    if ((await revoke({ id: stored.id })).count !== 1) {
      await revoke({ familyId: stored.familyId });
      throw new AppError('UNAUTHENTICATED');
    }
    const staff = await this.prisma.staffUser.findUnique({ where: { id: stored.staffUserId } });
    if (!staff || !staff.isActive) throw new AppError('UNAUTHENTICATED');
    // A família herda o prazo do login: staff não estica a sessão renovando para sempre.
    return this.issueSession(staff, stored.device, stored.familyId, stored.familyExpiresAt);
  }

  async logout(rawToken: string): Promise<boolean> {
    const stored = await this.prisma.staffRefreshToken.findUnique({ where: { tokenHash: hashToken(rawToken) } });
    if (stored) {
      await this.prisma.staffRefreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return true;
  }

  /** Só aceita access token de staff (segredo de staff, `aud: staff`, `kind: session`). */
  verifyAccessToken(token: string): Promise<RealmJwtPayload> {
    return this.tokens.verify('staff', 'session', token);
  }

  /**
   * Convite adotado pelo primeiro Google verificado com o e-mail. Depois disso vale o `googleSub`:
   * outro Google com o mesmo e-mail é conflito. Sem convite e fora do bootstrap: sem acesso.
   */
  private async adopt(identity: VerifiedIdentity): Promise<StaffUser> {
    const bySub = await this.prisma.staffUser.findUnique({ where: { googleSub: identity.subject } });
    if (bySub) {
      if (!bySub.isActive) throw new AppError('STAFF_NOT_INVITED');
      return bySub;
    }
    if (!identity.email || !identity.emailVerified) throw new AppError('OAUTH_EMAIL_UNVERIFIED');
    const email = normalizeEmail(identity.email);

    const invited = await this.prisma.staffUser.findUnique({ where: { email } });
    if (invited) {
      if (invited.googleSub) throw new AppError('OAUTH_ACCOUNT_CONFLICT');
      if (!invited.isActive) throw new AppError('STAFF_NOT_INVITED');
      return this.prisma.staffUser.update({ where: { id: invited.id }, data: { googleSub: identity.subject, name: invited.name ?? identity.name } });
    }

    if (env.STAFF_BOOTSTRAP_EMAILS.includes(email) && (await this.prisma.staffUser.count()) === 0) {
      return this.prisma.staffUser.create({ data: { email, googleSub: identity.subject, name: identity.name, role: 'admin' } });
    }
    throw new AppError('STAFF_NOT_INVITED');
  }

  private async issueSession(
    staff: StaffUser,
    device: string | null,
    familyId: string = randomUUID(),
    familyExpiresAt: Date = addSeconds(new Date(), REALMS.staff.refreshTtlSeconds),
  ): Promise<SessionTokens> {
    const accessToken = await this.tokens.sign('staff', 'session', staff);
    const refreshToken = generateOpaqueToken();
    await this.prisma.staffRefreshToken.create({
      data: {
        staffUserId: staff.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        familyExpiresAt,
        device,
        expiresAt: familyExpiresAt,
      },
    });
    return { accessToken, refreshToken };
  }
}
