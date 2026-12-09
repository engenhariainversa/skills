// apps/desktop/scripts/verify-binaries.mjs: confere os binários em resources/bin/<plataforma>
// contra o manifesto do repositório (SHA-256).
// No postinstall a falta só gera aviso (máquina nova, Docker do web, worktree novo); com
// --strict (CI e build do app) a falta também é erro. Hash errado é sempre erro.
// --platform=<chave> confere outra plataforma (ex.: win32-x64 montado num runner Linux).
//
// package.json do desktop:
//   "postinstall": "node scripts/verify-binaries.mjs",
//   "bin:verify": "node scripts/verify-binaries.mjs --strict"
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const strict = process.argv.includes("--strict");
const here = path.dirname(fileURLToPath(import.meta.url));
const key = process.argv.find((a) => a.startsWith("--platform="))?.slice("--platform=".length) ?? `${process.platform}-${process.arch}`;
const dir = path.join(here, "..", "resources", "bin", key);
const repoManifestPath = path.join(here, "..", "..", "..", "scripts", "bin", "manifest.json");
const hint = `bash scripts/bin/fetch.sh ${key}`;

function fail(msg) {
  console.error(`[verify-binaries] ${msg}`);
  process.exit(1);
}

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (d) => hash.update(d)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
  });

const localManifestPath = path.join(dir, "manifest.json");
if (!existsSync(localManifestPath)) {
  const msg = `binários ausentes em ${path.relative(process.cwd(), dir)} (gere com ${hint})`;
  if (strict) fail(msg);
  console.warn(`[verify-binaries] aviso: ${msg}`);
  process.exit(0);
}

const local = JSON.parse(readFileSync(localManifestPath, "utf8"));
const repo = existsSync(repoManifestPath) ? JSON.parse(readFileSync(repoManifestPath, "utf8"))[key] : undefined;

if (repo) {
  if (repo.version !== local.version) fail(`build ${local.version}, o manifesto pede ${repo.version}; rode ${hint}`);
  for (const [name, expected] of Object.entries(repo.binaries ?? {})) {
    if (local.binaries?.[name] !== expected) fail(`${name} não é o binário fixado no manifesto; rode ${hint}`);
  }
}

for (const [name, expected] of Object.entries(local.binaries ?? {})) {
  const file = path.join(dir, name);
  if (!existsSync(file)) fail(`${name} ausente em ${dir}`);
  const actual = await sha256(file);
  if (actual !== expected) fail(`SHA-256 de ${name} não confere (${actual} ≠ ${expected})`);
}

console.log(`[verify-binaries] ok: ${local.version} (${key}), ${Object.keys(local.binaries ?? {}).join(", ")}`);
