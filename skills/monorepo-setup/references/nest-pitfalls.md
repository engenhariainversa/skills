# Armadilhas do backend NestJS (+ Prisma)

Leia antes de criar provider, módulo, resolver com argumento opcional ou seed. Cada uma derrubou um deploy ou
quebrou um teste sem aviso no typecheck. Formato: sintoma → causa → regra.

- **Provider com parâmetro default no construtor recebe outra coisa (ou o boot falha com `Nest can't resolve
  dependencies`)** → o Nest injeta pelo `design:paramtypes`; o valor default do parâmetro nunca é usado, e um tipo
  primitivo (`number`, `string`) vira um token que ninguém provê → configuração não vai no construtor como default.
  Registre com `useFactory` e passe o valor ali:

  ```ts
  { provide: RateLimiter, useFactory: () => new RateLimiter({ windowMs: 60_000, max: 10 }) }
  ```

  Cubra com um smoke que compila o `AppModule` inteiro (`Test.createTestingModule({ imports: [AppModule] }).compile()`):
  é ele que pega o erro antes do deploy.
- **Spec de um submódulo falha com `can't resolve dependencies` num provider que funciona no app** → provider de
  módulo `@Global()` só entra pelo `AppModule`; o `Test.createTestingModule({ imports: [XModule] })` não o enxerga
  → quem injeta importa o módulo explicitamente. `@Global` só para infraestrutura de verdade (Prisma, PubSub,
  config), e o spec do submódulo importa esses módulos também.
- **Boot quebra com `UndefinedTypeError` / `Undefined type error. Make sure you are providing an explicit type` num
  argumento opcional** → `x?: string | null` grava `Object` no `design:paramtypes`, e o GraphQL code-first não sabe
  o tipo → todo `@Args`, `@Field` ou `@ResolveField` nullable declara o tipo: `@Args('x', { type: () => String,
  nullable: true })`. Um spec que gera o schema (`GraphQLSchemaFactory` ou o boot do `AppModule`) pega isso no CI.
- **Usuário de teste ou dado de exemplo aparece em produção** → o `db:seed` roda em todo ambiente: no boot do dev
  (`docker/dev-entrypoint.sh`) e no passo de migration do deploy (`migrations.md`) → o seed só cria o que a
  produção também precisa (papéis, planos, configuração), com `upsert` idempotente e numa transação
  (`assets/packages/database/prisma/seed.ts`). Dado de dev (usuário demo, fixtures) fica em `prisma/seed.dev.ts`
  (`db:seed:dev`), que o deploy nunca chama e que recusa `NODE_ENV=production`. Usuário de dev que entra por login
  falso se cria no primeiro login, não no seed.
- **Admin criado pelo seed** (e-mail ou senha fixos no repo, o mesmo admin em todo ambiente) → o seed era o único
  jeito de ter o primeiro membro da equipe → **nenhum seed cria staff/admin**, nem o de dev. O primeiro admin nasce
  do primeiro acesso: `/setup` no admin com o `SETUP_TOKEN` (skill `nestjs-api-baseline`, `references/auth.md`);
  os outros, por convite. O e2e do `/setup` roda o `db:seed` e confere que a equipe continua vazia.
