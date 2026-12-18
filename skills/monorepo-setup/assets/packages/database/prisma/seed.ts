// Seed de PRODUÇÃO (`db:seed`). Roda em todo deploy, no passo de migration, e em todo boot do dev.
//
// Só o que a produção também precisa: papéis, planos, configurações, catálogos. Idempotente
// (`upsert`), numa transação.
//
// NUNCA aqui:
//   - membro da equipe (staff/admin): o primeiro admin nasce do primeiro acesso (/setup no admin,
//     com o SETUP_TOKEN), e os outros por convite. Admin no seed = senha ou e-mail fixo em produção.
//   - usuário, conta de teste ou dado de demonstração: vão no `seed.dev.ts` (`db:seed:dev`).
// O e2e do /setup roda este seed e confere que a equipe continua vazia.
import { PrismaClient } from '@prisma/client';

async function seed(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Exemplo (troque pelos models do projeto):
    // await tx.setting.upsert({ where: { key: 'site.name' }, update: {}, create: { key: 'site.name', value: '<Nome>' } });
    void tx;
  });
}

const prisma = new PrismaClient();
seed(prisma)
  .then(() => console.log('seed: ok'))
  .catch((err: unknown) => {
    console.error(`seed falhou: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
