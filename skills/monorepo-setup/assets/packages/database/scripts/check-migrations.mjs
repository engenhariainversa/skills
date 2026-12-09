#!/usr/bin/env node
// Confere as migrations do Prisma antes do merge. Roda no CI (pr-check.yml) e localmente:
//   pnpm --filter @repo/database db:migrate:lint
//   MIGRATIONS_BASE_REF=origin/main node packages/database/scripts/check-migrations.mjs
//
// Falha quando:
//   1. uma migration da base (main) sumiu, mudou de nome ou teve o SQL editado;
//   2. uma migration nova tem nome fora do formato do `prisma migrate dev` (<AAAAMMDDHHMMSS>_<snake_case>),
//      timestamp inválido, no futuro ou "redondo" (HH0000, cara de escolhido à mão);
//   3. dois diretórios dividem o mesmo timestamp;
//   4. uma migration nova ordena antes (ou empata) com a última da base;
//   5. falta migration.sql;
//   6. com SHADOW_DATABASE_URL: o SQL das migrations não reproduz o schema (`prisma migrate diff` não vazio).
// O Prisma aplica por ordem de nome: qualquer um desses casos faz um banco rodar as migrations
// numa ordem diferente da main, ou pular uma, e o erro só aparece em produção.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NAME = /^(\d{14})_[a-z0-9]+(?:_[a-z0-9]+)*$/;
const CLOCK_SKEW_MS = 10 * 60 * 1000;

/**
 * Regras puras (testáveis sem git): `local` são as pastas presentes, `base` as da main,
 * `edited` as da main cujo conteúdo mudou, `hasSql(name)` diz se a pasta tem migration.sql.
 */
export function checkMigrations({ local, base, edited = [], hasSql = () => true, now = Date.now() }) {
  const errors = [];
  const localSet = new Set(local);
  const baseSet = new Set(base);
  const lastBase = [...base].filter((n) => NAME.test(n)).sort().at(-1) ?? '';

  for (const n of base) {
    if (!localSet.has(n)) errors.push(`${n} está na base e sumiu (migration aplicada não se renomeia nem se apaga)`);
  }
  for (const n of edited) {
    if (baseSet.has(n)) errors.push(`${n} está na base e foi editada (crie uma migration nova em vez de mudar a antiga)`);
  }

  const byStamp = new Map();
  for (const n of local) {
    const stamp = n.slice(0, 14);
    byStamp.set(stamp, [...(byStamp.get(stamp) ?? []), n]);
  }
  for (const [stamp, names] of byStamp) {
    if (/^\d{14}$/.test(stamp) && names.length > 1) errors.push(`timestamp ${stamp} repetido em ${names.join(', ')}`);
  }

  for (const n of local.filter((x) => !baseSet.has(x)).sort()) {
    const m = NAME.exec(n);
    if (!m) {
      errors.push(`${n}: nome fora do formato do Prisma (<AAAAMMDDHHMMSS>_<snake_case>)`);
      continue;
    }
    const ts = m[1];
    const at = Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8), +ts.slice(8, 10), +ts.slice(10, 12), +ts.slice(12, 14));
    if (Number.isNaN(at) || new Date(at).toISOString().replace(/\D/g, '').slice(0, 14) !== ts) {
      errors.push(`${n}: timestamp inválido`);
    } else if (at > now + CLOCK_SKEW_MS) {
      errors.push(`${n}: timestamp no futuro (horário escolhido à mão?)`);
    }
    if (ts.endsWith('0000')) errors.push(`${n}: horário redondo (${ts.slice(8, 10)}:00:00) tem cara de escolhido à mão`);
    if (lastBase && n <= lastBase) errors.push(`${n}: ordena antes da última migration da base (${lastBase})`);
    if (!hasSql(n)) errors.push(`${n}: falta migration.sql`);
  }
  return errors;
}

function main() {
  const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const migrationsDir = join(pkgDir, 'prisma', 'migrations');
  const schemaDir = join(pkgDir, 'prisma');
  const baseRef = process.env.MIGRATIONS_BASE_REF || 'origin/main';
  const git = (...args) => execFileSync('git', args, { cwd: pkgDir, encoding: 'utf8' }).trim();

  const local = existsSync(migrationsDir)
    ? readdirSync(migrationsDir).filter((n) => statSync(join(migrationsDir, n)).isDirectory())
    : [];

  let base;
  let edited;
  try {
    const repoPath = relative(git('rev-parse', '--show-toplevel'), migrationsDir);
    const listed = spawnSync('git', ['ls-tree', '--full-tree', '--name-only', `${baseRef}:${repoPath}`], { cwd: pkgDir, encoding: 'utf8' });
    // Base sem a pasta de migrations ainda (repo novo): nada a comparar.
    base = listed.status === 0 ? listed.stdout.split('\n').filter((n) => n && n !== 'migration_lock.toml') : [];
    git('rev-parse', '--verify', `${baseRef}^{commit}`);
    edited = git('diff', '--name-only', baseRef, '--', migrationsDir)
      .split('\n')
      .filter(Boolean)
      .map((p) => p.slice(repoPath.length + 1).split('/')[0])
      .filter((n) => n && n !== 'migration_lock.toml');
  } catch {
    console.error(`❌ Não achei ${baseRef}. Rode antes: git fetch origin main (no CI: checkout com fetch-depth: 0)`);
    process.exit(1);
  }

  const errors = checkMigrations({
    local,
    base,
    edited: [...new Set(edited)],
    hasSql: (n) => existsSync(join(migrationsDir, n, 'migration.sql')),
  });

  const shadow = process.env.SHADOW_DATABASE_URL;
  if (shadow) {
    const r = spawnSync(
      'pnpm',
      ['exec', 'prisma', 'migrate', 'diff', '--from-migrations', migrationsDir, '--to-schema-datamodel', schemaDir,
        '--shadow-database-url', shadow, '--exit-code', '--script'],
      { cwd: pkgDir, encoding: 'utf8', env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || shadow } },
    );
    if (r.error) throw r.error;
    if (r.status === 2) errors.push(`as migrations não reproduzem o schema; falta migration para:\n${r.stdout}`);
    else if (r.status !== 0) errors.push(`prisma migrate diff falhou:\n${r.stderr || r.stdout}`);
  } else {
    console.warn('⚠️  SHADOW_DATABASE_URL ausente: pulei o diff entre migrations e schema (o pr-check confere com db:migrate:check).');
  }

  if (errors.length) {
    for (const e of errors) console.error(process.env.GITHUB_ACTIONS ? `::error::${e}` : `  - ${e}`);
    console.error('\n   Migration só sai do Prisma, nunca com nome ou horário digitado:');
    console.error('     pnpm --filter @repo/database db:migrate:dev --name <descritivo>   (com banco)');
    console.error('     pnpm --filter @repo/database db:migrate:new --name <descritivo>   (sem banco)');
    console.error('   A main ganhou migration depois da sua? Apague a SUA pasta e gere de novo.');
    process.exit(1);
  }
  const added = local.filter((n) => !base.includes(n)).length;
  console.log(`✅ ${local.length} migrations ok (${added} nova(s), base ${baseRef}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
