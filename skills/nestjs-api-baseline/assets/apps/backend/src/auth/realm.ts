import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppError } from '../common/errors';
import { env } from '../config/env';

/**
 * Duas populações de usuário, nunca misturadas:
 *
 * - `app`: quem usa o produto (web, m., mobile). Tabela `User`, cookies `<app>_*`.
 * - `staff`: quem opera o produto (CMS, admin). Tabela `StaffUser`, cookies `<app>_staff_*`.
 *
 * Cada uma tem segredo, audiência e `kind` próprios. Um token do app nunca abre a API de staff
 * e vice-versa, mesmo que a mesma pessoa (mesmo e-mail) exista nas duas tabelas: são contas
 * diferentes, com sessões, permissões e MFA diferentes.
 *
 * Por que segredo separado e não só `kind`: com um segredo só, um bug num guard (esqueceu de
 * conferir o `kind`) abre o admin para qualquer usuário do app. Com dois segredos, o token do
 * app nem passa na assinatura do lado do staff.
 */
export type Realm = 'app' | 'staff';

export type RealmConfig = {
  audience: string;
  secret: () => string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
};

export const REALMS: Record<Realm, RealmConfig> = {
  app: {
    audience: 'app',
    secret: () => env.JWT_SECRET,
    accessTtlSeconds: 15 * 60,
    refreshTtlSeconds: 30 * 24 * 60 * 60,
  },
  staff: {
    audience: 'staff',
    secret: () => env.STAFF_JWT_SECRET,
    // Staff: access curto e sessão que vence no fim do expediente (sem "lembrar por 30 dias").
    accessTtlSeconds: 10 * 60,
    refreshTtlSeconds: 12 * 60 * 60,
  },
};

/** Tipos de JWT. Cada guard aceita exatamente um. (O desafio do MFA é opaco, não JWT.) */
export type TokenKind = 'session' | 'realtime';

export type RealmJwtPayload = { sub: string; email: string; kind: TokenKind; aud: Realm };

/**
 * Assina e confere JWT por população. Toda verificação exige os três: assinatura do segredo
 * da população, `aud` da população e o `kind` pedido.
 */
@Injectable()
export class RealmTokens {
  constructor(private readonly jwt: JwtService) {}

  sign(realm: Realm, kind: TokenKind, user: { id: string; email: string }, ttlSeconds?: number): Promise<string> {
    const cfg = REALMS[realm];
    return this.jwt.signAsync(
      { sub: user.id, email: user.email, kind },
      { secret: cfg.secret(), audience: cfg.audience, expiresIn: ttlSeconds ?? cfg.accessTtlSeconds },
    );
  }

  async verify(realm: Realm, kind: TokenKind, token: string): Promise<RealmJwtPayload> {
    const cfg = REALMS[realm];
    let payload: Partial<RealmJwtPayload>;
    try {
      payload = await this.jwt.verifyAsync<Partial<RealmJwtPayload>>(token, {
        secret: cfg.secret(),
        audience: cfg.audience,
      });
    } catch {
      throw new AppError('UNAUTHENTICATED');
    }
    if (payload.kind !== kind || !payload.sub) throw new AppError('UNAUTHENTICATED');
    return { sub: payload.sub, email: payload.email ?? '', kind, aud: realm };
  }
}
