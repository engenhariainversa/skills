#!/usr/bin/env node
// Barra o tarball do npm com qualquer arquivo fora da allowlist, sem um arquivo obrigatório, ou com
// dependência interna do monorepo (`workspace:`, `@repo/`) no manifesto publicado.
// Roda de dentro do pacote: `"pack:check": "node scripts/check-pack.mjs"`. Ajuste as duas listas.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ALLOWED_FILES = ['README.md', 'LICENSE', 'package.json'];
const REQUIRED = ['dist/index.mjs', 'dist/index.cjs', 'dist/index.d.ts', 'README.md', 'LICENSE'];

const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { encoding: 'utf8' }));
const files = pack.files.map((f) => f.path);
const allowed = (path) => path.startsWith('dist/') || ALLOWED_FILES.includes(path);

const problems = files.filter((p) => !allowed(p)).map((p) => `arquivo inesperado no tarball: ${p}`);
for (const entry of REQUIRED) {
  if (!files.includes(entry)) problems.push(`faltando no tarball: ${entry}`);
}

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
  for (const [name, range] of Object.entries(manifest[field] ?? {})) {
    if (String(range).startsWith('workspace:') || name.startsWith('@repo/')) {
      problems.push(`${field} tem pacote interno: ${name}@${range}`);
    }
  }
}

console.log(files.join('\n'));
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${pack.name}@${pack.version}: ${files.length} arquivos, tarball limpo`);
