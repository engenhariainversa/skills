// Seed de DEV (`db:seed:dev`): dados de demonstração para trabalhar local e no e2e que precisar.
// O deploy nunca chama este script, e ele recusa NODE_ENV=production por garantia.
//
// Equipe (staff/admin) fica de fora também aqui: no dev, o primeiro admin passa pelo mesmo /setup
// da produção (token no log da API ou SETUP_TOKEN no .env), e o login usa o Google falso
// (AUTH_GOOGLE_FAKE=1). Assim o fluxo de primeiro acesso é exercitado a cada banco novo.
import { PrismaClient } from '@prisma/client';

if (process.env.NODE_ENV === 'production') {
  console.error('db:seed:dev recusado: NODE_ENV=production');
  process.exit(1);
}

const prisma = new PrismaClient();

async function seedDev(): Promise<void> {
  // Usuários do produto para demo (troque pelos dados do projeto). Upsert: rodar de novo não duplica.
  for (const email of ['demo@example.com', 'demo2@example.com']) {
    await prisma.user.upsert({ where: { email }, update: {}, create: { email } });
  }
}

seedDev()
  .then(() => console.log('seed dev: ok'))
  .catch((err: unknown) => {
    console.error(`seed dev falhou: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
