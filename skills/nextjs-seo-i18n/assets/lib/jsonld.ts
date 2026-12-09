import { SITE_NAME, SITE_URL } from "./seo";

/**
 * JSON-LD: um único `<script type="application/ld+json">` por página, com todos os nós em
 * `@graph`, ligados por `@id`. O mesmo nó tem o mesmo `@id` em todas as páginas, então os
 * buscadores juntam os grafos (a Organization da home é a mesma publisher do post).
 */
export type JsonLd = Record<string, unknown>;
export type JsonLdGraph = { "@context": "https://schema.org"; "@graph": JsonLd[] };

/** `@id` estáveis. Nunca use índice, data ou id aleatório aqui. */
export const ids = {
  organization: `${SITE_URL}/#organization`,
  website: `${SITE_URL}/#website`,
  logo: `${SITE_URL}/#logo`,
  webPage: (url: string) => `${url}#webpage`,
  breadcrumb: (url: string) => `${url}#breadcrumb`,
  article: (url: string) => `${url}#article`,
  faq: (url: string) => `${url}#faq`,
};

const ref = (id: string) => ({ "@id": id });

export function graph(...nodes: JsonLd[]): JsonLdGraph {
  return { "@context": "https://schema.org", "@graph": nodes };
}

/** Mesmo nome e descrição em todo lugar (páginas, llms.txt): venha do catálogo, não de literal. */
export function organizationNode(description: string, sameAs: string[] = []): JsonLd {
  return {
    "@type": "Organization",
    "@id": ids.organization,
    name: SITE_NAME,
    description,
    url: `${SITE_URL}/`,
    logo: { "@type": "ImageObject", "@id": ids.logo, url: `${SITE_URL}/icon.png`, width: 512, height: 512 },
    ...(sameAs.length > 0 && { sameAs }),
  };
}

export function websiteNode(description: string, locales: readonly string[]): JsonLd {
  return {
    "@type": "WebSite",
    "@id": ids.website,
    name: SITE_NAME,
    description,
    url: `${SITE_URL}/`,
    inLanguage: [...locales],
    publisher: ref(ids.organization),
  };
}

export function webPageNode(url: string, name: string, description: string, locale: string, withBreadcrumb = false): JsonLd {
  return {
    "@type": "WebPage",
    "@id": ids.webPage(url),
    url,
    name,
    description,
    inLanguage: locale,
    isPartOf: ref(ids.website),
    ...(withBreadcrumb && { breadcrumb: ref(ids.breadcrumb(url)) }),
  };
}

export function breadcrumbNode(url: string, items: { name: string; url: string }[]): JsonLd {
  return {
    "@type": "BreadcrumbList",
    "@id": ids.breadcrumb(url),
    itemListElement: items.map((item, i) => ({ "@type": "ListItem", position: i + 1, name: item.name, item: item.url })),
  };
}

/** As respostas também têm que estar no HTML visível (`<details>`), com o mesmo texto. */
export function faqNode(url: string, items: { q: string; a: string }[]): JsonLd {
  return {
    "@type": "FAQPage",
    "@id": ids.faq(url),
    isPartOf: ref(ids.webPage(url)),
    mainEntity: items.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
}

export function articleNode(
  url: string,
  a: { headline: string; description: string; locale: string; publishedAt: string; updatedAt: string; image?: { url: string; width: number; height: number } },
): JsonLd {
  return {
    "@type": "BlogPosting",
    "@id": ids.article(url),
    headline: a.headline,
    description: a.description,
    url,
    inLanguage: a.locale,
    datePublished: a.publishedAt,
    // A última mudança real, nunca antes da publicação.
    dateModified: a.updatedAt > a.publishedAt ? a.updatedAt : a.publishedAt,
    mainEntityOfPage: ref(ids.webPage(url)),
    isPartOf: ref(ids.website),
    author: ref(ids.organization),
    publisher: ref(ids.organization),
    ...(a.image && { image: { "@type": "ImageObject", url: a.image.url, width: a.image.width, height: a.image.height } }),
  };
}

/** Para `dangerouslySetInnerHTML`: `<`, `>` e `&` escapados, nenhum texto fecha a tag script. */
export function serializeJsonLd(data: JsonLdGraph): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

// ---------------------------------------------------------------------------------------------
// Validador para os testes: `expect(validateJsonLdGraph(data)).toEqual([])`.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/;
const ABSOLUTE = /^https?:\/\//;

type Rule = (node: JsonLd, byId: Map<string, JsonLd>) => string[];

/**
 * Problemas do grafo; vazio quando está bom. Confere: `@context`, todo nó com `@type` e `@id`
 * único, toda referência `{ "@id" }` resolvendo dentro do grafo e os campos obrigatórios por tipo.
 */
export function validateJsonLdGraph(data: JsonLdGraph): string[] {
  const problems: string[] = [];
  if (data["@context"] !== "https://schema.org") problems.push("@context precisa ser https://schema.org");
  const nodes = data["@graph"];
  if (!Array.isArray(nodes) || nodes.length === 0) return [...problems, "@graph vazio"];

  for (const node of nodes) {
    if (typeof node["@type"] !== "string") problems.push(`nó sem @type: ${JSON.stringify(node).slice(0, 80)}`);
    if (typeof node["@id"] !== "string") problems.push(`${String(node["@type"])} sem @id`);
  }
  const byId = new Map<string, JsonLd>();
  const refs: string[] = [];
  walk(nodes, (id, node) => {
    if (!node) refs.push(id);
    else if (byId.has(id)) problems.push(`@id repetido: ${id}`);
    else byId.set(id, node);
  });
  for (const id of refs) if (!byId.has(id)) problems.push(`referência para @id inexistente: ${id}`);
  for (const node of nodes) {
    const rule = RULES[String(node["@type"])];
    if (rule) problems.push(...rule(node, byId).map((p) => `${String(node["@type"])} ${String(node["@id"])}: ${p}`));
  }
  return problems;
}

const RULES: Record<string, Rule> = {
  Organization: (n) => required(n, "name", "description", "url"),
  WebSite: (n, byId) => [...required(n, "url", "name"), ...points(n.publisher, "publisher", byId, "Organization")],
  WebPage: (n, byId) => [...required(n, "url", "name", "inLanguage"), ...points(n.isPartOf, "isPartOf", byId, "WebSite")],
  BreadcrumbList: (n) => {
    const items = n.itemListElement;
    if (!Array.isArray(items) || items.length === 0) return ["itemListElement vazio"];
    return items.flatMap((item: JsonLd, i) => [
      ...(item.position === i + 1 ? [] : [`item ${i + 1} com position ${String(item.position)}`]),
      ...(typeof item.name === "string" && item.name ? [] : [`item ${i + 1} sem name`]),
      ...(typeof item.item === "string" && ABSOLUTE.test(item.item) ? [] : [`item ${i + 1} sem URL absoluta`]),
    ]);
  },
  BlogPosting: (n, byId) => {
    const problems = required(n, "headline", "description", "url", "inLanguage", "datePublished", "dateModified");
    if (typeof n.headline === "string" && [...n.headline].length > 110) problems.push("headline com mais de 110 caracteres");
    for (const key of ["datePublished", "dateModified"] as const) {
      if (typeof n[key] === "string" && !ISO_DATE.test(n[key] as string)) problems.push(`${key} não é data ISO 8601`);
    }
    return [
      ...problems,
      ...points(n.author, "author", byId, "Person", "Organization"),
      ...points(n.publisher, "publisher", byId, "Organization"),
      ...points(n.mainEntityOfPage, "mainEntityOfPage", byId, "WebPage"),
    ];
  },
  FAQPage: (n) => {
    const qs = n.mainEntity;
    if (!Array.isArray(qs) || qs.length === 0) return ["mainEntity vazio"];
    return qs.flatMap((q: JsonLd, i) => {
      const answer = q.acceptedAnswer as JsonLd | undefined;
      return q["@type"] === "Question" && q.name && answer?.["@type"] === "Answer" && answer.text ? [] : [`pergunta ${i + 1} sem name ou acceptedAnswer.text`];
    });
  },
};

function required(node: JsonLd, ...keys: string[]): string[] {
  return keys.filter((k) => typeof node[k] !== "string" || node[k] === "").map((k) => `falta ${k}`);
}

/** `value` é uma referência `{ "@id" }` para um nó de um dos `types`. */
function points(value: unknown, key: string, byId: Map<string, JsonLd>, ...types: string[]): string[] {
  const id = (value as JsonLd | undefined)?.["@id"];
  if (typeof id !== "string") return [`${key} precisa referenciar um nó por @id`];
  const target = byId.get(id);
  return target && !types.includes(String(target["@type"])) ? [`${key} aponta para ${String(target["@type"])}, não ${types.join(" ou ")}`] : [];
}

/** Todo `@id`, no topo ou aninhado. Objeto só com `@id` é referência (`node` indefinido). */
function walk(value: unknown, visit: (id: string, node: JsonLd | undefined) => void): void {
  if (Array.isArray(value)) for (const v of value) walk(v, visit);
  else if (value && typeof value === "object") {
    const node = value as JsonLd;
    const keys = Object.keys(node);
    if (typeof node["@id"] === "string") visit(node["@id"], keys.length === 1 ? undefined : node);
    for (const k of keys) if (k !== "@id") walk(node[k], visit);
  }
}
