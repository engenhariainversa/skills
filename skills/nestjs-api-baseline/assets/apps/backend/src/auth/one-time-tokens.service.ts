import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { generateOpaqueToken, hashToken } from './tokens';

export type OneTimeTokenKind = 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';

/** Validade de cada tipo, em ms. Reset é curto: quem pede está esperando o e-mail. */
export const ONE_TIME_TOKEN_TTL_MS: Record<OneTimeTokenKind, number> = {
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000,
  PASSWORD_RESET: 60 * 60 * 1000,
};

/**
 * Tokens de uso único que vão num link de e-mail. O token cru (32 bytes) só existe no link;
 * no banco fica o sha256. Consumir marca `usedAt` num updateMany com `usedAt: null`: duas
 * requisições com o mesmo link, só uma passa.
 */
@Injectable()
export class OneTimeTokensService {
  constructor(private readonly prisma: PrismaService) {}

  /** Cria e devolve o token cru, para montar o link. */
  async issue(kind: OneTimeTokenKind, userId: string, now = new Date()): Promise<string> {
    const token = generateOpaqueToken();
    await this.prisma.oneTimeToken.create({
      data: {
        kind,
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + ONE_TIME_TOKEN_TTL_MS[kind]),
      },
    });
    return token;
  }

  /**
   * Valida e consome. Devolve o `userId`, ou `null` quando o token não existe, é de outro tipo,
   * já foi usado ou expirou. Nunca diz qual dos quatro: a mensagem para a pessoa é a mesma.
   */
  async consume(kind: OneTimeTokenKind, token: string, now = new Date()): Promise<string | null> {
    const row = await this.prisma.oneTimeToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row || row.kind !== kind || row.usedAt || row.expiresAt.getTime() < now.getTime()) return null;
    const { count } = await this.prisma.oneTimeToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    return count === 1 ? row.userId : null;
  }
}
