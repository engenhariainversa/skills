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

  /** TRUNCATE em todas as tabelas do schema public, menos `_prisma_migrations`. */
  async truncateAll(): Promise<void> {
    const tables = await this.prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length === 0) return;
    await this.prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t: { tablename: string }) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
}

export const errorCode = (r: GqlResult<unknown>): string | undefined => r.errors?.[0]?.extensions?.code;
