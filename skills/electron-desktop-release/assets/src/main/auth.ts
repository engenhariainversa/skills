// apps/desktop/src/main/auth.ts: login do desktop pelo navegador do sistema.
//   1. abre <API>/api/auth/<provedor>?client=desktop&state=<nonce> no navegador;
//   2. a página final do servidor abre <app>://auth?code=…&state=… (uma vez, com botão de reserva);
//   3. o app confere o state, troca o código em POST /api/v1/auth/token e guarda o bearer.
// Sem imports do Electron: o index.ts injeta openExternal, fetch (net.fetch) e o store.
import { randomBytes } from "node:crypto";
import { parseDeepLink, type DeepLink } from "./deep-link";
import type { StoredSession, TokenStore } from "./token-store";

/** Quanto tempo o navegador tem para voltar (cobre a tela de consentimento do provedor). */
export const LOGIN_NONCE_TTL_MS = 10 * 60_000;

type User = StoredSession["user"];
export type AuthState = { user: User | null };
export type DeepLinkResult =
  | { kind: "auth"; ok: true; user: User }
  | { kind: "auth"; ok: false; error: string }
  | Exclude<DeepLink, { kind: "auth" }>
  | { kind: "ignored" };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>;

export type AuthDeps = {
  baseUrl: string;
  store: TokenStore;
  openExternal(url: string): Promise<void>;
  fetch: FetchLike;
  onChange(state: AuthState): void;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
};

export function createAuth(deps: AuthDeps) {
  const now = deps.now ?? Date.now;
  const base = deps.baseUrl.replace(/\/$/, "");
  const pending = new Map<string, number>(); // nonce → expira em
  let session: StoredSession | null = null;

  const valid = (s: StoredSession | null) => {
    if (!s) return null;
    const exp = Date.parse(s.expiresAt);
    return Number.isFinite(exp) && exp <= now() ? null : s;
  };
  const token = () => valid(session)?.token ?? null;
  const state = (): AuthState => ({ user: valid(session)?.user ?? null });

  async function set(next: StoredSession | null) {
    session = next;
    if (next) await deps.store.save(next);
    else await deps.store.clear();
    deps.onChange(state());
  }

  async function exchange(code: string, st: string): Promise<StoredSession> {
    const res = await deps.fetch(`${base}/api/v1/auth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, state: st }),
    });
    const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | StoredSession | null;
    if (!res.ok || !json || "error" in json) throw new Error((json as { error?: { message?: string } })?.error?.message ?? `HTTP ${res.status}`);
    return json as StoredSession;
  }

  return {
    /** Lê a sessão salva (uma vez, antes de abrir a janela). Sessão vencida é apagada. */
    async init(): Promise<AuthState> {
      const saved = await deps.store.load();
      session = valid(saved);
      if (saved && !session) await deps.store.clear();
      return state();
    },
    state,
    token,

    async login(): Promise<void> {
      for (const [n, exp] of pending) if (exp <= now()) pending.delete(n);
      const nonce = randomBytes(32).toString("base64url");
      pending.set(nonce, now() + LOGIN_NONCE_TTL_MS);
      await deps.openExternal(`${base}/api/auth/google?${new URLSearchParams({ client: "desktop", state: nonce })}`);
    },

    async handleDeepLink(raw: string): Promise<DeepLinkResult> {
      const link = parseDeepLink(raw);
      if (!link) return { kind: "ignored" };
      if (link.kind !== "auth") return link;

      // Uso único: o nonce sai do mapa antes de qualquer await
      const exp = pending.get(link.state);
      pending.delete(link.state);
      // Já logado e sem pedido pendente: é o botão da página final repetindo o link.
      // Aceita em silêncio, sem erro na tela.
      if (exp === undefined && token()) return { kind: "ignored" };
      if (exp === undefined || exp <= now()) {
        return { kind: "auth", ok: false, error: "Esse link de login não foi pedido por este app ou expirou. Entre de novo." };
      }
      try {
        const out = await exchange(link.code, link.state);
        await set(out);
        return { kind: "auth", ok: true, user: out.user };
      } catch (err) {
        deps.log?.("troca do código de login falhou", err);
        return { kind: "auth", ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },

    async logout(): Promise<void> {
      const t = token();
      if (t) {
        // Melhor esforço: sem rede, o bearer expira sozinho no servidor
        await deps
          .fetch(`${base}/api/v1/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${t}` } })
          .catch((err: unknown) => deps.log?.("logout no servidor falhou", err));
      }
      await set(null);
    },

    /** A API respondeu 401: o bearer não vale mais. (Falha de token de terceiro é 409, não 401.) */
    async expire(): Promise<void> {
      if (session) await set(null);
    },
  };
}
