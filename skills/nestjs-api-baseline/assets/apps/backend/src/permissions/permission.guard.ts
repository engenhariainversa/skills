import { applyDecorators, Injectable, SetMetadata, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { AppError } from '../common/errors';
import { can, type Permission } from './permissions';

export const PERMISSION_KEY = 'permission';

/** Roda depois do GqlAuthGuard da classe: `req.user` já tem o papel no tenant ativo. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const permission = this.reflector.get<Permission | undefined>(PERMISSION_KEY, context.getHandler());
    if (!permission) return true;
    const user = GqlExecutionContext.create(context).getContext().req?.user as { role?: string } | undefined;
    if (!user || !can(user.role, permission)) throw new AppError('FORBIDDEN');
    return true;
  }
}

/** `@Can('items.delete')` no método do resolver. */
export const Can = (permission: Permission) => applyDecorators(SetMetadata(PERMISSION_KEY, permission), UseGuards(PermissionGuard));
