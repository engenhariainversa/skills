import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';

/** Todo `*.module.ts` de feature em `src/`, menos o próprio AppModule. */
const moduleFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return moduleFiles(path);
    return e.name.endsWith('.module.ts') && path !== join(__dirname, 'app.module.ts') ? [path] : [];
  });

/**
 * Smoke do DI: compila o AppModule inteiro sem banco (Prisma trocado por stub; ele só conecta
 * na primeira query). Pega provider faltando (UnknownDependenciesException) e default de
 * construtor ignorado no CI, antes de o container cair no deploy.
 * Roda sem `DATABASE_URL_TEST` (config de testes unitários, sem globalSetup de banco).
 */
describe('AppModule', () => {
  let moduleRef: TestingModule;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
  });

  afterAll(() => moduleRef.close());

  it('resolve todos os providers', () => {
    expect(moduleRef).toBeDefined();
  });

  // Módulo que ninguém importa compila no spec dele e não existe em produção.
  it('todo módulo de feature está no grafo do AppModule', () => {
    const missing = moduleFiles(__dirname).flatMap((file) =>
      Object.entries(require(file) as Record<string, unknown>)
        .filter(([name]) => name.endsWith('Module'))
        .filter(([, cls]) => {
          try {
            moduleRef.select(cls as never);
            return false;
          } catch {
            return true;
          }
        })
        .map(([name]) => `${name} (${relative(__dirname, file)})`),
    );
    expect(missing).toEqual([]);
  });
});
