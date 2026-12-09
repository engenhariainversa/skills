import { Injectable } from '@nestjs/common';
import type { RefreshToken } from '@repo/database';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Persistência dos refresh tokens. Só o sha256 fica no banco. Cada login abre uma família
 * (`familyId`); cada rotação revoga o token apresentado e cria o próximo na mesma família.
 * A regra de reuso mora no AuthService.
 */
@Injectable()
export class RefreshTokensService {
  constructor(private readonly prisma: PrismaService) {}

  create(data: {
    userId: string;
    tokenHash: string;
    familyId: string;
    device: string | null;
    expiresAt: Date;
  }): Promise<RefreshToken> {
    return this.prisma.refreshToken.create({ data });
  }

  findByHash(tokenHash: string): Promise<RefreshToken | null> {
    return this.prisma.refreshToken.findUnique({ where: { tokenHash } });
  }

  /**
   * Revoga um token ainda ativo. `false` quando já estava revogado: reuso, ou duas rotações em
   * corrida. O `revokedAt: null` no filtro é o que decide a corrida no banco.
   */
  async revoke(id: string): Promise<boolean> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count === 1;
  }

  /** Revoga a cadeia inteira de um login (logout ou suspeita de roubo). */
  async revokeFamily(familyId: string): Promise<number> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }

  /** Revoga todas as sessões do usuário (troca de senha, conta desativada). */
  async revokeAllOfUser(userId: string): Promise<number> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }
}
