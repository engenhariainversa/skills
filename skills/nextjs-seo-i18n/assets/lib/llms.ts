import { routing } from "@/i18n/routing";
import { allPosts, postPath } from "./posts";
import { type Locale, PAGES, type PageKey, SITE_NAME, SITE_URL, absoluteUrl } from "./seo";

/**
 * /llms.txt e /llms-full.txt (llmstxt.org). Os dois saem da MESMA fonte das páginas: os
 * catálogos (título e descrição de cada página), o registro PAGES e a API de conteúdo. Texto
 * escrito à mão em outro lugar desatualiza na primeira mudança.
 *
 * Formato do llms.txt: `# Nome`, `> resumo de uma linha`, seções `##` com listas
 * `- [título](url): uma frase`, e uma seção `## Optional` com o que pode ser pulado.
 */
type Catalog = { org: { description: string }; languages: Record<string, string>; meta: Record<PageKey, { title: string; description: string }> };

async function catalog(locale: Locale): Promise<Catalog> {
  return (await import(`../messages/${locale}.json`)).default as Catalog;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const label = (s: string) => oneLine(s).replace(/([[\]\\])/g, "\\$1");
const firstSentence = (s: string) => /^.+?[.!?…](?=\s|$)/u.exec(oneLine(s))?.[0] ?? oneLine(s);

export async function llmsIndex(): Promise<string> {
  const base = await catalog(routing.defaultLocale);
  const lines = [`# ${SITE_NAME}`, "", `> ${oneLine(base.org.description)}`, ""];
  lines.push("## Guia completo", "", `- [Tudo num arquivo](${SITE_URL}/llms-full.txt): o que o produto faz, páginas e conteúdo, num só Markdown.`, "");
  for (const locale of routing.locales) {
    const c = await catalog(locale);
    lines.push(`## ${c.languages[locale] ?? locale} (${locale})`, "");
    for (const key of Object.keys(PAGES) as PageKey[]) {
      lines.push(`- [${label(c.meta[key].title)}](${absoluteUrl(locale, PAGES[key].path)}): ${oneLine(c.meta[key].description)}`);
    }
    for (const p of await allPosts(locale)) {
      lines.push(`- [${label(p.title)}](${absoluteUrl(locale, postPath(p.slug))})${p.excerpt ? `: ${firstSentence(p.excerpt)}` : ""}`);
    }
    lines.push("");
  }
  lines.push("## Optional", "", `- [Sitemap](${SITE_URL}/sitemap.xml)`, "");
  return lines.join("\n");
}

/**
 * Guia completo. Para produto com API pública, abra com "Regras para o agente" (use só o que
 * está aqui, não invente rotas ou campos, programe contra o `code` do erro, segredo vem de env,
 * na dúvida pergunte) e siga com autenticação, idempotência, webhooks, erros, limites e
 * referência de rotas, tudo gerado da mesma fonte estruturada da página /docs.
 */
export async function llmsFull(): Promise<string> {
  const base = await catalog(routing.defaultLocale);
  const out = [`# ${SITE_NAME}: guia para agentes de IA`, "", `> ${oneLine(base.org.description)}`, ""];
  out.push(
    "## Regras para o agente",
    "",
    "- Use só o que está neste arquivo. O que não está aqui não existe: não invente.",
    "- Na dúvida, pergunte ao desenvolvedor em vez de supor.",
    "",
  );
  for (const key of Object.keys(PAGES) as PageKey[]) {
    out.push(`## ${base.meta[key].title}`, "", `URL: ${absoluteUrl(routing.defaultLocale, PAGES[key].path)}`, "", oneLine(base.meta[key].description), "");
  }
  const posts = await allPosts(routing.defaultLocale);
  if (posts.length > 0) {
    out.push("## Conteúdo publicado", "");
    for (const p of posts) out.push(`### ${p.title}`, "", absoluteUrl(routing.defaultLocale, postPath(p.slug)), "", oneLine(p.excerpt), "");
  }
  return out.join("\n");
}
