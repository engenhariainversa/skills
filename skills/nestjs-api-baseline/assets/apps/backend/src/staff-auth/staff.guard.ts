import {
  applyDecorators,
  createParamDecorator,
  Injectable,
  SetMetadata,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { StaffAuthService } from './staff-auth.service';
import { staffCan, type StaffPermission } from './staff-permissions';

export type CurrentStaffUser = { id: string; email: string; role: string };

type Req = { headers: Record<string, string | undefined>; staff?: CurrentStaffUser };

function requestOf(context: ExecutionContext): Req {
  if (context.getType<string>() === 'graphql') return GqlExecutionContext.create(context).getContext().req;
  return context.switchToHttp().getRequest();
}

const STAFF_PERMISSION_KEY = 'staffPermission';

/**
 * Guard de staff. Confere o Bearer com o segredo de staff (`aud: staff`) e RELÊ o membro no banco
 * a cada requisição: desativar alguém ou trocar o papel vale na hora, não quando o token vencer.
 * Grava em `req.staff`, nunca em `req.user` (o do app): um resolver não confunde as duas pessoas.
 */
@Injectable()
export class StaffGuard implements CanActivate {
  constructor(
    private readonly auth: StaffAuthService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = requestOf(context);
    const match = req?.headers?.authorization?.match(/^Bearer\s+(\S+)$/i);
    if (!match) throw new AppError('UNAUTHENTICATED');
    const payload = await this.auth.verifyAccessToken(match[1]!);
    const staff = await this.prisma.staffUser.findUnique({ where: { id: payload.sub } });
    if (!staff || !staff.isActive) throw new AppError('UNAUTHENTICATED');
    req.staff = { id: staff.id, email: staff.email, role: staff.role };

    const permission = this.reflector.get<StaffPermission | undefined>(STAFF_PERMISSION_KEY, context.getHandler());
    if (permission && !staffCan(staff.role, permission)) throw new AppError('FORBIDDEN');
    return true;
  }
}

/** `@StaffCan('content.publish')` no método: autentica como staff E confere a permissão. */
export const StaffCan = (permission: StaffPermission) =>
  applyDecorators(SetMetadata(STAFF_PERMISSION_KEY, permission), UseGuards(StaffGuard));

/** `@CurrentStaff() staff` em resolver ou controller de staff. */
export const CurrentStaff = createParamDecorator((_data: unknown, context: ExecutionContext): CurrentStaffUser => {
  const staff = requestOf(context).staff;
  if (!staff) throw new AppError('UNAUTHENTICATED');
  return staff;
});
