import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

export type GqlResult<T> = { data?: T | null; errors?: { message: string; extensions?: { code?: string } }[] };

/**
 * Nest em memória, HTTP de verdade numa porta livre, Postgres real (banco `_test`). Sem supertest:
 * `fetch` nativo, como um cliente faria.
 *
 *   const t = await TestApp.create();               // beforeAll
 *   await t.truncateAll();                          // beforeEach
 *   const r = await t.graphql(`{ me { id } }`, {}, token);
 *   const s = await t.rest('GET', '/setup/status');   // REST: { status, body }
 *   await t.close();                                // afterAll
 *
 * `extraModules`: módulo só de teste (ex.: resolver-sonda para exercitar um guard).
 * `overrides`: troca providers (MAILER fake, IDENTITY_VERIFIER fake, fetch falso).
 */
export class TestApp {
  private constructor(
    readonly app: INestApplication,
    readonly prisma: PrismaService,
    readonly baseUrl: string,
  ) {}

  static async create(
    extraModules: NonNullable<ModuleMetadata['imports']> = [],
    overrides: { provide: unknown; useValue: unknown }[] = [],
  ): Promise<TestApp> {
    let builder = Test.createTestingModule({ imports: [AppModule, ...extraModules] });
    for (const o of overrides) builder = builder.overrideProvider(o.provide).useValue(o.useValue);
    const moduleRef = await builder.compile();
    const app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    return new TestApp(app, app.get(PrismaService), `http://127.0.0.1:${port}`);
  }

  close(): Promise<void> {
    return this.app.close();
  }

  async graphql<T = Record<string, unknown>>(query: string, variables: Record<string, unknown> = {}, token?: string): Promise<GqlResult<T>> {
    const res = await fetch(`${this.baseUrl}/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', connection: 'close', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query, variables }),
    });
    return (await res.json()) as GqlResult<T>;
  }

  /**
   * Chamada REST como um cliente. `ip` vai em `x-client-ip` com o segredo interno (o mesmo par que
   * o `proxyFetch` do Next manda): cada caso de teste ganha o próprio balde no rate limit.
   */
  async rest<T = Record<string, unknown>>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    opts: { token?: string; ip?: string } = {},
  ): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = { connection: 'close' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.ip && process.env.INTERNAL_PROXY_SECRET) {
      headers['x-client-ip'] = opts.ip;
      headers['x-internal-secret'] = process.env.INTERNAL_PROXY_SECRET;
    }
    const res = await fetch(`${this.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as T };
  }

  /** TRUNCATE em todas as tabelas do schema public, menos `_prisma_migrations`. */
  async truncateAll(): Promise<void> {
    const tables = await this.prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length === 0) return;
    await this.prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t: { tablename: string }) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
}

export const errorCode = (r: GqlResult<unknown>): string | undefined => r.errors?.[0]?.extensions?.code;
