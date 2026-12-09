#!/usr/bin/env node
// Quais pacotes do workspace uma mudança afeta: os que têm arquivo alterado na pasta deles mais
// todos que dependem deles (dependencies/devDependencies, transitivo). Mudança fora de qualquer
// pacote (lockfile, package.json da raiz, Dockerfile, workflows, scripts) afeta todos; docs/ e
// Markdown da raiz não afetam nenhum. A CI usa para buildar só os apps que o PR pode quebrar.
//
//   node scripts/affected.mjs --base <ref> api web
//
// Imprime `<nome>=true|false` por pacote pedido (acrescente ao $GITHUB_OUTPUT).
// Copie para scripts/affected.mjs.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PACKAGE_ROOTS = ["apps", "packages"];

export function affectedPackages(changedFiles, packages) {
  const all = new Set(packages.map((p) => p.name));
  const touched = new Set();
  for (const file of changedFiles) {
    const owner = packages.find((p) => file.startsWith(`${p.dir}/`));
    if (owner) touched.add(owner.name);
    else if (!ignorable(file)) return all;
  }
  const affected = new Set(touched);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of packages) {
      if (!affected.has(p.name) && p.deps.some((d) => affected.has(d))) {
        affected.add(p.name);
        grew = true;
      }
    }
  }
  return affected;
}

function ignorable(file) {
  return file.startsWith("docs/") || (!file.includes("/") && file.endsWith(".md"));
}

function readPackages(root) {
  const packages = [];
  for (const parent of PACKAGE_ROOTS) {
    if (!existsSync(join(root, parent))) continue;
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      const manifest = join(root, parent, entry.name, "package.json");
      if (!entry.isDirectory() || !existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, "utf8"));
      packages.push({
        dir: `${parent}/${entry.name}`,
        name: pkg.name,
        deps: Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }),
      });
    }
  }
  return packages;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--base");
  if (at === -1 || !args[at + 1]) {
    console.error("uso: affected.mjs --base <ref> <pacote>...");
    process.exit(2);
  }
  const base = args[at + 1];
  const asked = args.filter((_, i) => i !== at && i !== at + 1);
  const changed = execFileSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const affected = affectedPackages(changed, readPackages(process.cwd()));
  for (const name of asked) console.log(`${name}=${affected.has(name)}`);
}
