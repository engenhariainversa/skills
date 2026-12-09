import { randomUUID } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';

export const REQUEST_ID_HEADER = 'x-request-id';
const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Reaproveita um id bem formado; qualquer outra coisa ganha um novo. Nunca reflete entrada arbitrária. */
export function requestIdOf(incoming: string | string[] | undefined): string {
  const value = Array.isArray(incoming) ? incoming[0] : incoming;
  return value !== undefined && SAFE_ID.test(value) ? value : randomUUID();
}

/** `consumer.apply(RequestIdMiddleware).forRoutes('*')` no AppModule. Vai no log e no problem+json. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(
    req: { headers: Record<string, string | string[] | undefined>; requestId?: string },
    res: { setHeader(name: string, value: string): unknown },
    next: () => void,
  ): void {
    const id = requestIdOf(req.headers[REQUEST_ID_HEADER]);
    req.requestId = id;
    res.setHeader('X-Request-Id', id);
    next();
  }
}
