# Env, cron e auditoria

Assets: `assets/apps/backend/src/config/env.ts`, `src/scripts/codegen-env.ts`, `src/audit/sanitize.ts`.

## Env validado por zod no boot

`config/env.ts` é importado por quem precisa de config (`import { env } from '../config/env'`), nunca `process.env.X` espalhado.

- `process.env.TZ ??= '<fuso>'` na **primeira linha**, antes de qualquer `Date`. O ambiente real (CI, Docker) vence.
- `process.loadEnvFile('.env')` (Node ≥ 20.12) em try/catch: sem arquivo, só o ambiente; variável já definida vence o arquivo.
- Helpers:
  - `optionalString`: vazio (`SMTP_URL=` no `.env`) conta como ausente.
  - `booleanish`: `true|1|yes|on` liga, o resto desliga.
  - `optionalUrl`: URL ou ausente.
  - Validador de chave usando o **mesmo parser** do runtime (`parseKeyRing`).
- Regras entre variáveis no `superRefine`: `STAFF_JWT_SECRET` diferente de `JWT_SECRET`, `AUTH_GOOGLE_FAKE` proibido em produção, Google obrigatório quando o fake está desligado.
- Erro lista `nome: motivo` de cada variável, **nunca o valor**.
- Toda variável também no `.env.example` comentada (skill `monorepo-setup`).

Por quê zod no import e não `ConfigModule` com `validate`: o env fica tipado em qualquer arquivo (scripts, specs, factories) sem DI, e falha antes do Nest montar qualquer coisa.

### Preload de codegen

`emit-schema` e o codegen do front importam os resolvers, que importam `env.ts`, que exige `DATABASE_URL`, `JWT_SECRET`... O preload `scripts/codegen-env.ts` preenche placeholders só para o que falta:

```json
"scripts": {
  "emit-schema": "node -r ts-node/register/transpile-only -r ./src/scripts/codegen-env.ts src/scripts/emit-schema.ts"
}
```

Codegen roda em clone novo e na CI sem `.env` nem banco. Valor real sempre vence.

## Cron com interruptor por env

```ts
@Injectable()
export class CleanupJob implements OnModuleInit {
  private readonly logger = new Logger(CleanupJob.name);
  constructor(private readonly registry: SchedulerRegistry, private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (!env.CLEANUP_CRON_ENABLED) return; // desligado: nem registra
    const job = new CronJob('0 3 * * *', () => void this.run());
    this.registry.addCronJob('cleanup', job);
    job.start();
  }

  async run(): Promise<void> {
    try {
      const { count } = await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      this.logger.log(`cleanup: ${count} token(s) vencido(s)`);
    } catch (err) {
      this.logger.error(`cleanup falhou: ${err instanceof Error ? err.constructor.name : 'erro'}`);
    }
  }
}
```

- `ScheduleModule.forRoot()` no AppModule; `cron` em `dependencies`.
- Um `X_CRON_ENABLED` por job, ausente = desligado. O `setup-env.ts` dos testes força todos para `false`: cron rodando no meio do e2e muda o estado e gera teste instável.
- `run()` público: o teste chama direto, sem esperar horário.
- **Idempotente** por construção (unique no banco, `updateMany` condicional): o mesmo tick duas vezes não duplica nada. Assim dá para rodar também no boot (`onApplicationBootstrap`, fora de `NODE_ENV=test`) quando perder um tick importa.
- Try/catch com log: exceção não tratada num cron derruba só o tick, mas some sem rastro.
- Com mais de uma réplica, cron roda em todas: use lock no banco (`pg_try_advisory_lock`) ou ligue o interruptor em uma só.

Limpezas que todo backend desta base precisa: `LoginCode`, `RefreshToken` e `OneTimeToken` vencidos há mais de N dias.

## Auditoria

Tabela `AuditLog { id, actorId?, actorEmail?, action, targetType, targetId, ip?, metadata Json, createdAt }`.

- `action` de um catálogo `AUDIT_ACTIONS` (`LOGIN_SUCCEEDED`, `LOGIN_FAILED`, `REFRESH_TOKEN_REUSED`, `API_KEY_CREATED`, `ROLE_CHANGED`...), nunca string livre.
- `actorEmail` gravado junto: o log continua legível depois que o usuário muda o e-mail ou é apagado.
- `metadata` passa **sempre** por `sanitizeMetadata`: remove em qualquer profundidade chaves sensíveis (`password`, `token`, `secret`, `authorization`, `cookie`, `hash`, `content`, `body`...) e valores com cara de JWT ou `Bearer`, corta string em 500 chars e profundidade em 4.
- Gravar auditoria nunca derruba a operação: try/catch com log.
- IP do autor: `req.ip` com `trust proxy` certo (`rate-limit.md`).
- Teste: metadata com `{ password, nested: { token }, note: 'Bearer abc...' }` sai sem os três.

### Auditoria da equipe

A equipe (staff) tem tabela própria, `StaffAuditLog` (`models/staff.prisma`), com o catálogo `STAFF_AUDIT_ACTIONS` e `recordStaffAudit()` em `src/staff-auth/staff-audit.ts` (mesmas regras: metadata sanitizada, falha não derruba a operação). Já gravam: `STAFF_SETUP_COMPLETED` (primeiro acesso: quem, quando, IP) e `STAFF_LOGIN`. Convite, troca de papel e desativação gravam as ações do mesmo catálogo.
