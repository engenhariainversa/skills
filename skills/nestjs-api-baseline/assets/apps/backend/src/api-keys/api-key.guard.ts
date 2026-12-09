import { Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { apiKeyFromHeader, hashApiKey, kindOfKey } from './api-key';
import { isOriginAllowed, requestOrigin } from './origin-policy';

export const SCOPES_KEY = 'api-key:scopes';
/** Escopos que a rota aceita; a chave precisa de pelo menos um. `@RequireScopes('posts:read')`. */
export const RequireScopes = (...scopes: string[]) => SetMetadata(SCOPES_KEY, scopes);

export interface ApiKeyRequest {
  headers: Record<string, string | undefined>;
  apiKey?: { id: string; ownerId: string; scopes: string[]; kind: 'secret' | 'publishable' };
}

/**
 * Autentica rota REST por chave de API e confere escopo. Chave publicável só passa com Origin
 * (ou Referer) de um domínio cadastrado; chave secreta vinda do navegador é recusada.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ApiKeyRequest>();
    const key = apiKeyFromHeader(req.headers.authorization);
    if (!key) throw new AppError('API_KEY_INVALID');

    const row = await this.prisma.apiKey.findUnique({ where: { hash: hashApiKey(key) } });
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt.getTime() <= Date.now())) {
      throw new AppError('API_KEY_INVALID');
    }

    const kind = kindOfKey(key);
    const origin = requestOrigin(req.headers);
    if (kind === 'publishable') {
      if (!origin || !isOriginAllowed(origin, row.allowedDomains, process.env.NODE_ENV !== 'production')) {
        throw new AppError('ORIGIN_NOT_ALLOWED');
      }
    } else if (origin && req.headers['sec-fetch-mode'] === 'cors') {
      // Chave secreta usada de uma página: avise o dono e recuse (ela já vazou).
      throw new AppError('FORBIDDEN', { reason: 'SECRET_KEY_IN_BROWSER' });
    }

    const required = this.reflector.getAllAndOverride<string[] | undefined>(SCOPES_KEY, [context.getHandler(), context.getClass()]) ?? [];
    if (required.length > 0 && !required.some((s) => row.scopes.includes(s))) {
      throw new AppError('INSUFFICIENT_SCOPE', { required });
    }

    req.apiKey = { id: row.id, ownerId: row.ownerId, scopes: row.scopes, kind };
    // Atualize `lastUsedAt` fora do caminho crítico (fire-and-forget, no máximo 1x por minuto).
    return true;
  }
}
