import { unstable_cache } from "next/cache";
import { cookies, draftMode } from "next/headers";
import { cache } from "react";
import { DEFAULT_SITE_CONTENT, parseSiteContent, type SiteContent } from "@repo/content";
import { landingKey } from "./secret";

/**
 * Conteúdo da landing editado no CMS. O schema (zod) mora num pacote compartilhado
 * (`@repo/content`): o CMS valida ao salvar, a landing valida ao ler, e `DEFAULT_SITE_CONTENT`
 * é o texto que a landing mostra antes da primeira publicação.
 */
export const SITE_CONTENT_TAG = "site-content";
export const PREVIEW_COOKIE = "<app>_preview";
/** Vida do token de prévia (segundos). O backend emite com a mesma validade. */
export const PREVIEW_MAX_AGE = 600;
/** Teto sem revalidação; na prática o backend revalida a tag ao publicar. */
const CACHE_SECONDS = 300;
const TIMEOUT_MS = 5000;

const API_URL = process.env.API_INTERNAL_URL ?? "http://localhost:4000/graphql";
const PUBLISHED_QUERY = "query PublishedSiteContent { publishedSiteContent }";
const DRAFT_QUERY = "query DraftSiteContent($token: String!) { draftSiteContent(previewToken: $token) }";

export type PreviewState = "off" | "on" | "expired";
export type LoadedContent = { content: SiteContent; preview: PreviewState };

/** Resolve só com conteúdo válido pelo schema; qualquer falha (rede, timeout, HTTP, GraphQL, inválido) rejeita. */
async function request(query: string, variables: Record<string, string>): Promise<SiteContent> {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-landing-key": landingKey() },
    body: JSON.stringify({ query, variables }),
    cache: "no-store", // quem cacheia é o unstable_cache abaixo
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown>; errors?: unknown } | null;
  const data = json?.data ? Object.values(json.data)[0] : null;
  if (!res.ok || json?.errors || data == null) throw new Error(`conteúdo indisponível (${res.status})`);
  const parsed = parseSiteContent(data);
  if (!parsed.ok) throw new Error(`conteúdo inválido: ${JSON.stringify(parsed.errors)}`);
  return parsed.data;
}

const cachedPublished = unstable_cache(() => request(PUBLISHED_QUERY, {}), ["site-content-published"], {
  tags: [SITE_CONTENT_TAG],
  revalidate: CACHE_SECONDS,
});

/** Último conteúdo bom deste processo: cobre a recarga que falha logo depois do revalidateTag. */
let lastGood: SiteContent | null = null;

/** Falha dentro do cache lança e não é guardada; aqui cai na última boa, senão no padrão. */
export async function loadPublished(): Promise<SiteContent> {
  try {
    lastGood = await cachedPublished();
    return lastGood;
  } catch (error) {
    console.error("conteúdo publicado indisponível", error);
    return lastGood ?? DEFAULT_SITE_CONTENT;
  }
}

/** Rascunho: nunca cacheado; o backend valida o token (curto, só quem edita). */
async function loadDraft(token: string): Promise<SiteContent | null> {
  if (!token) return null;
  try {
    return await request(DRAFT_QUERY, { token });
  } catch (error) {
    console.error("prévia indisponível", error);
    return null;
  }
}

/** Uma chamada por requisição: a página e o generateMetadata compartilham. */
export const getSiteContent = cache(async (): Promise<LoadedContent> => {
  if (!(await draftMode()).isEnabled) return { content: await loadPublished(), preview: "off" };
  const draft = await loadDraft((await cookies()).get(PREVIEW_COOKIE)?.value ?? "");
  if (draft) return { content: draft, preview: "on" };
  // Token venceu: mostra o publicado e avisa no banner da prévia.
  return { content: await loadPublished(), preview: "expired" };
});
