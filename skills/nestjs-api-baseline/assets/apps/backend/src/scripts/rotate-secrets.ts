/**
 * Recifra todo segredo guardado com a versão atual do anel (`SECRETS_ENCRYPTION_KEYS`, maior n).
 * Idempotente: linha já na versão atual é pulada. Rode quantas vezes quiser.
 *
 *   pnpm --filter backend secrets:rotate
 *
 * Fluxo de rotação:
 *   1. Gere a chave nova (openssl rand -base64 32) e acrescente `2=<b64>` mantendo `1=`.
 *   2. Deploy (a API passa a cifrar com 2 e ainda abre 1).
 *   3. Rode este script até "failed 0" e "resealed + unchanged = total".
 *   4. Só então remova `1=` e faça deploy de novo.
 *
 * Linha que não abre com nenhuma chave é listada pelo id e fica como está (o dono reconecta).
 * Nunca imprime segredo: só ids, versões e contagens.
 *
 * Troque `integrationCredential` / `secretEncrypted` pelo(s) model(s) do projeto. Um bloco por tabela.
 */
import { PrismaClient } from '@repo/database';
import { parseEnvelope, parseKeyRing, resealSecret } from '../common/crypto';

async function main(): Promise<void> {
  const keys = parseKeyRing(process.env.SECRETS_ENCRYPTION_KEYS ?? '');
  const prisma = new PrismaClient();
  const counts = { total: 0, resealed: 0, unchanged: 0, failed: 0 };
  try {
    const rows = await prisma.integrationCredential.findMany({
      select: { id: true, secretEncrypted: true },
      orderBy: { createdAt: 'asc' },
    });
    counts.total += rows.length;
    console.log(`secrets:rotate -> versão ${keys.current}, ${rows.length} linha(s)`);
    for (const row of rows) {
      let next: string | null;
      try {
        next = resealSecret(row.secretEncrypted, keys, row.id);
      } catch (err) {
        counts.failed += 1;
        console.error(`  x ${row.id}: ${err instanceof Error ? err.message : 'erro'}`);
        continue;
      }
      if (!next) {
        counts.unchanged += 1;
        continue;
      }
      // Guarda de corrida: só grava se o blob ainda é o que foi lido (ninguém reconectou no meio).
      const { count } = await prisma.integrationCredential.updateMany({
        where: { id: row.id, secretEncrypted: row.secretEncrypted },
        data: { secretEncrypted: next, secretKeyVersion: parseEnvelope(next).version },
      });
      if (count === 1) counts.resealed += 1;
      else counts.unchanged += 1;
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(`fim: ${counts.resealed} recifrada(s), ${counts.unchanged} sem mudança, ${counts.failed} falha(s) de ${counts.total}`);
  if (counts.failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
