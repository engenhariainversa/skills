import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type ExecutionContext } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard, type ThrottlerLimitDetail, type ThrottlerRequest } from '@nestjs/throttler';
import { API_KEY_PREFIX } from '../api-keys/api-key';
import { env } from '../config/env';
import { AppError } from './errors';

export const CLIENT_IP_HEADER = 'x-client-ip';
export const INTERNAL_SECRET_HEADER = 'x-internal-secret';

/** Anônimo: por IP. Mutations de login apertam com `@Throttle({ [THROTTLER_ANON]: { limit: 5, ttl: 60_000 } })`. */
export const THROTTLER_ANON = 'default';
/** Logado: por usuário, só depois que a assinatura do JWT foi verificada. */
export const THROTTLER_USER = 'user';
/** Integração: por chave de API (sha256 do token, sem ir ao banco). */
export const THROTTLER_KEY = 'apiKey';
/**
 * Por IP do socket, para todo mundo, nunca pulado. Sozinho não segura nada (limite alto): existe
 * para ser apertado onde N contas atrás de um IP não podem valer N limites (oráculos, REST).
 */
export const THROTTLER_IP_STRICT = 'ipStrict';

export const THROTTLERS = [
  { name: THROTTLER_ANON, ttl: 60_000, limit: 60 },
  { name: THROTTLER_USER, ttl: 60_000, limit: 300 },
  { name: THROTTLER_KEY, ttl: 60_000, limit: 300 },
  { name: THROTTLER_IP_STRICT, ttl: 60_000, limit: 6_000, getTracker: (req: TrackableRequest) => ipTracker(req) },
];

/** Política única dos controllers REST. O teste `app.throttle.spec.ts` exige ela (ou @SkipThrottle) em todos. */
export const REST_IP_THROTTLE = { [THROTTLER_IP_STRICT]: { limit: 1200, ttl: 60_000 } };

export interface TrackableRequest {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  user?: { id?: string };
}

type CallerKind = 'anon' | 'user' | 'key';

function headerOf(req: TrackableRequest, name: string): string | undefined {
  const value = req.headers?.[name];
  return typeof value === 'string' ? value : undefined;
}

function bearerOf(req: TrackableRequest): string | null {
  const match = headerOf(req, 'authorization')?.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1]! : null;
}

function secretMatches(provided: string | undefined, expected: string): boolean {
  if (provided === undefined) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * IP do cliente final. O SSR/server action do Next fala com a API de um IP só (o do container),
 * então repassa o IP real em `x-client-ip` e prova que é servidor nosso com `x-internal-secret`.
 * Sem o segredo certo, vale o IP do socket. `x-forwarded-for` é ignorado: qualquer um forja.
 */
export function ipTracker(req: TrackableRequest, secret: string | undefined = env.INTERNAL_PROXY_SECRET): string {
  const fallback = req.ip ?? 'unknown';
  if (!secret || !secretMatches(headerOf(req, INTERNAL_SECRET_HEADER), secret)) return fallback;
  const clientIp = headerOf(req, CLIENT_IP_HEADER)?.trim().toLowerCase();
  return clientIp && clientIp.length <= 64 ? clientIp : fallback;
}

/** `key:<sha256>` quando o Bearer é uma chave de API. Sem banco: chave revogada ainda conta no próprio balde. */
export function apiKeyTracker(req: TrackableRequest): string | null {
  const token = bearerOf(req);
  if (!token?.startsWith(API_KEY_PREFIX)) return null;
  return `key:${createHash('sha256').update(token).digest('hex')}`;
}

/**
 * Throttler que entende HTTP e GraphQL, separa os públicos (anônimo, usuário, chave) e responde
 * com o código do catálogo. Registre como `APP_GUARD` junto de `ThrottlerModule.forRoot(THROTTLERS)`.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  // Injeção por propriedade: o construtor do ThrottlerGuard recebe tokens do framework.
  @Inject(JwtService) private readonly jwt?: JwtService;

  /** Subscription no WebSocket não tem request para contar; quem limita o socket é o ticket e o maxPayload. */
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType<string>() === 'graphql') {
      const info = GqlExecutionContext.create(context).getInfo<{ operation?: { operation?: string } } | undefined>();
      if (info?.operation?.operation === 'subscription') return true;
    }
    return super.canActivate(context);
  }

  protected override getRequestResponse(context: ExecutionContext) {
    if (context.getType<string>() === 'graphql') {
      const ctx = GqlExecutionContext.create(context).getContext<{ req: Record<string, any>; res: Record<string, any> }>();
      return { req: ctx.req, res: ctx.res };
    }
    const http = context.switchToHttp();
    return { req: http.getRequest(), res: http.getResponse() };
  }

  protected override async getTracker(req: TrackableRequest): Promise<string> {
    return apiKeyTracker(req) ?? (await this.userTracker(req)) ?? ipTracker(req);
  }

  /**
   * Cada balde serve um público: logado não divide o 60/min do IP do escritório inteiro, e chave
   * não come o balde do usuário. O `ipStrict` é a exceção, vale para todos.
   */
  protected override async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const name = props.throttler.name ?? '';
    if (name === THROTTLER_IP_STRICT) return super.handleRequest(props);
    const { req } = this.getRequestResponse(props.context);
    const kind = await this.callerKind(req);
    const audience: Record<string, CallerKind> = { [THROTTLER_ANON]: 'anon', [THROTTLER_USER]: 'user', [THROTTLER_KEY]: 'key' };
    if (audience[name] && audience[name] !== kind) return true;
    return super.handleRequest(props);
  }

  protected override async throwThrottlingException(context: ExecutionContext, detail: ThrottlerLimitDetail): Promise<void> {
    if (context.getType() === 'http') {
      const res = context.switchToHttp().getResponse<{ header(name: string, value: string): unknown }>();
      res.header('Retry-After', String(detail.timeToExpire));
      res.header('X-RateLimit-Limit', String(detail.limit));
      res.header('X-RateLimit-Remaining', '0');
    }
    throw new AppError('RATE_LIMITED', { retryInSeconds: detail.timeToExpire });
  }

  private async callerKind(req: TrackableRequest): Promise<CallerKind> {
    if (apiKeyTracker(req)) return 'key';
    return (await this.userTracker(req)) ? 'user' : 'anon';
  }

  /**
   * `user:<sub>` só com assinatura verificada: um `sub` sem verificação deixaria qualquer um
   * criar um balde novo por requisição. Sem ir ao banco.
   */
  private async userTracker(req: TrackableRequest): Promise<string | null> {
    if (req.user?.id) return `user:${req.user.id}`;
    const token = bearerOf(req);
    if (!token || token.startsWith(API_KEY_PREFIX) || !this.jwt) return null;
    try {
      const payload = await this.jwt.verifyAsync<{ sub?: string; kind?: string }>(token);
      return payload.sub && payload.kind === 'session' ? `user:${payload.sub}` : null;
    } catch {
      return null;
    }
  }
}
