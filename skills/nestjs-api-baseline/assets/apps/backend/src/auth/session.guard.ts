import { createParamDecorator, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AppError } from '../common/errors';
import { AuthService } from './auth.service';

export type SessionUser = { id: string; email: string; role?: string };

function requestOf(context: ExecutionContext): { headers: Record<string, string | undefined>; user?: SessionUser } {
  if (context.getType<string>() === 'graphql') return GqlExecutionContext.create(context).getContext().req;
  return context.switchToHttp().getRequest();
}

/**
 * Guard do app (população `app`) para REST e GraphQL. Confere o Bearer pelo
 * `AuthService.verifyAccessToken`: segredo do app, `aud: app` e `kind: 'session'`. Token de staff,
 * desafio de MFA e ticket de tempo real não abrem esta porta. O de staff é o `StaffGuard`.
 * Substitui o `AuthGuard('jwt')` do passport quando o JWT ganha `kind` e `aud`.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = requestOf(context);
    const match = req?.headers?.authorization?.match(/^Bearer\s+(\S+)$/i);
    if (!match) throw new AppError('UNAUTHENTICATED');
    const payload = await this.auth.verifyAccessToken(match[1]!);
    // Papel no tenant ativo: carregue aqui (banco ou claim) se a API usa `@Can`.
    req.user = { id: payload.sub, email: payload.email };
    return true;
  }
}

/** `@CurrentUser() user` em controller ou resolver. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): SessionUser => {
  const user = requestOf(context).user;
  if (!user) throw new AppError('UNAUTHENTICATED');
  return user;
});
