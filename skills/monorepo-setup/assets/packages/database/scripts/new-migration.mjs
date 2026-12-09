#!/usr/bin/env node
// Cria uma migration quando não dá para rodar `prisma migrate dev` (sessão sem Postgres/Docker).
//   pnpm --filter @repo/database db:migrate:new --name <descritivo> [--from <git-ref>]
//
// Nome igual ao do `migrate dev`: horário UTC do relógio + snake_case, nunca escolhido à mão.
// O SQL sai de `prisma migrate diff`: com SHADOW_DATABASE_URL, das migrations commitadas até o schema
// atual (o mesmo que o `migrate dev` faz); sem banco, do schema em <git-ref> (padrão HEAD) até o atual.
// Depois, scripts/check-migrations.mjs (CI) confere ordem e nome, e o pr-check confere o schema.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { name: { type: 'string' }, from: { type: 'string', default: 'HEAD' } } });
const slug = (values.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
if (!slug) {
  console.error('Uso: pnpm --filter @repo/database db:migrate:new --name <descritivo> [--from <git-ref>]');
  process.exit(1);
}

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const schemaDir = join(pkgDir, 'prisma');
const migrationsDir = join(schemaDir, 'migrations');
const git = (...args) => execFileSync('git', args, { cwd: pkgDir, encoding: 'utf8' });

mkdirSync(migrationsDir, { recursive: true });
const timestamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const last = readdirSync(migrationsDir).filter((n) => /^\d{14}_/.test(n)).sort().at(-1) ?? '';
if (timestamp <= last.slice(0, 14)) {
  console.error(`❌ O relógio (${timestamp}) não está depois da última migration (${last}). Confira a hora da máquina.`);
  process.exit(1);
}

let from;
let tmp;
const shadow = process.env.SHADOW_DATABASE_URL;
if (shadow) {
  from = ['--from-migrations', migrationsDir, '--shadow-database-url', shadow];
} else {
  // Copia os .prisma do ref (schema.prisma + models/*.prisma), preservando as subpastas.
  const repoSchema = relative(git('rev-parse', '--show-toplevel').trim(), schemaDir);
  const files = git('ls-tree', '-r', '--name-only', '--full-tree', values.from, '--', `${repoSchema}/`)
    .split('\n')
    .filter((f) => f.endsWith('.prisma'));
  if (!files.length) {
    console.error(`❌ Não achei arquivos .prisma em ${values.from}:${repoSchema}.`);
    process.exit(1);
  }
  tmp = mkdtempSync(join(tmpdir(), 'prisma-schema-'));
  for (const f of files) {
    const dest = join(tmp, relative(repoSchema, f));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, git('show', `${values.from}:${f}`));
  }
  from = ['--from-schema-datamodel', tmp];
}

const r = spawnSync('pnpm', ['exec', 'prisma', 'migrate', 'diff', ...from, '--to-schema-datamodel', schemaDir, '--script'], {
  cwd: pkgDir,
  encoding: 'utf8',
  // O CLI exige DATABASE_URL mesmo sem conectar; uma URL que não aponta para nada basta.
  env: { DATABASE_URL: 'postgresql://unused:unused@localhost:1/unused', ...process.env },
});
if (tmp) rmSync(tmp, { recursive: true, force: true });
if (r.error) throw r.error;
if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  process.exit(r.status ?? 1);
}
if (!r.stdout.split('\n').some((l) => l.trim() && !l.startsWith('--'))) {
  console.error('Nada a migrar: o schema não mudou desde a origem do diff (use --from <ref> se mudou em commits anteriores).');
  process.exit(1);
}

const dir = join(migrationsDir, `${timestamp}_${slug}`);
mkdirSync(dir);
writeFileSync(join(dir, 'migration.sql'), r.stdout);
console.log(`✅ ${relative(pkgDir, dir)}/migration.sql`);
