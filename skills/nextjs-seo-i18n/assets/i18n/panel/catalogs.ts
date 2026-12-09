/**
 * Catálogos por área: `messages/<area>/<locale>.json` ao lado do base `messages/<locale>.json`.
 * Feature nova põe as chaves no arquivo da própria área: PRs paralelos não editam o mesmo JSON
 * e não existe registro central de áreas.
 */
export type Catalog = { [key: string]: string | string[] | Catalog };

/** `./posts/en.json` → `{ area: "posts", locale: "en" }`; null para o base e o resto. */
export function parseAreaPath(path: string): { area: string; locale: string } | null {
  const match = /^\.\/([a-z0-9-]+)\/([A-Za-z-]+)\.json$/.exec(path);
  return match ? { area: match[1]!, locale: match[2]! } : null;
}

/** Merge profundo das áreas no base. Chave definida duas vezes lança, nomeando a área. */
export function mergeCatalogs(base: Catalog, areas: Record<string, Catalog>): Catalog {
  const out = structuredClone(base);
  for (const [area, catalog] of Object.entries(areas).sort(([a], [b]) => a.localeCompare(b))) {
    mergeInto(out, catalog, area, "");
  }
  return out;
}

function mergeInto(target: Catalog, source: Catalog, area: string, prefix: string): void {
  for (const [key, value] of Object.entries(source)) {
    const path = `${prefix}${key}`;
    const existing = target[key];
    if (existing === undefined) {
      target[key] = structuredClone(value);
    } else if (typeof existing === "object" && typeof value === "object" && !Array.isArray(existing) && !Array.isArray(value)) {
      mergeInto(existing, value, area, `${path}.`);
    } else {
      throw new Error(`catalog key "${path}" from area "${area}" is already defined`);
    }
  }
}
