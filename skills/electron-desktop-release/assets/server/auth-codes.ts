// Código de uso único do login do desktop (e de qualquer fluxo "navegador → app").
// O valor em claro só existe na página final (deep link); o banco guarda o sha256.
// Consumo numa única UPDATE … RETURNING: dois pedidos com o mesmo código não passam os dois.
//
// Prisma (packages/database/prisma/schema.prisma):
//
//   model AuthCode {
//     codeHash  String    @id @map("code_hash")
//     userId    String    @map("user_id")
//     kind      String                         // login | connect
//     state     String    @default("")
//     expiresAt DateTime  @map("expires_at")
//     usedAt    DateTime? @map("used_at")
//     createdAt DateTime  @default(now()) @map("created_at")
//     user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
//     @@index([expiresAt])
//     @@map("auth_codes")
//   }
//
// Vale igual com Drizzle: db.update(authCodes).set({ usedAt: new Date() }).where(and(...)).returning().
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@repo/database";

export const AUTH_CODE_TTL_MS = 60_000;
export const DESKTOP_SCHEME = "<app>";
// O state do OAuth marca o desktop: mesmo sem cookie, o callback sabe que termina na
// página final (desktop-return.ts) e não no app web.
export const DESKTOP_OAUTH_STATE_PREFIX = "d_";
export const isDesktopOAuthState = (state: string | null) => state?.startsWith(DESKTOP_OAUTH_STATE_PREFIX) ?? false;

export type AuthCodeKind = "login" | "connect";

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export async function createAuthCode(input: { userId: string; kind: AuthCodeKind; state?: string; ttlMs?: number }): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await prisma.authCode.create({
    data: {
      codeHash: sha256(code),
      userId: input.userId,
      kind: input.kind,
      state: input.state ?? "",
      expiresAt: new Date(Date.now() + (input.ttlMs ?? AUTH_CODE_TTL_MS)),
    },
  });
  return code;
}

/** null = usado, expirado, de outro tipo ou com state diferente. */
export async function consumeAuthCode(code: string, kind: AuthCodeKind, state = ""): Promise<{ userId: string } | null> {
  const rows = await prisma.$queryRaw<{ user_id: string }[]>`
    UPDATE auth_codes SET used_at = now()
    WHERE code_hash = ${sha256(code)} AND kind = ${kind} AND state = ${state}
      AND used_at IS NULL AND expires_at > now()
    RETURNING user_id`;
  return rows[0] ? { userId: rows[0].user_id } : null;
}

export class InvalidCodeError extends Error {
  readonly code = "invalid_code";
}

/**
 * POST /api/v1/auth/token { code, state } → { token, expiresAt, user }.
 * createSession vem da sua camada de sessões (bearer opaco com hash no banco, tipo "desktop").
 */
export async function exchangeLoginCode(
  code: string,
  state: string,
  deps: { createSession(userId: string, kind: "desktop"): Promise<{ token: string; expiresAt: Date; user: unknown }> },
) {
  const row = await consumeAuthCode(code, "login", state);
  if (!row) throw new InvalidCodeError("Código de login inválido ou expirado. Entre de novo.");
  const s = await deps.createSession(row.userId, "desktop");
  return { token: s.token, expiresAt: s.expiresAt.toISOString(), user: s.user };
}

export const desktopAuthLink = (code: string, state: string) => `${DESKTOP_SCHEME}://auth?${new URLSearchParams({ code, state })}`;
/** Sem parâmetros o app ignora o link, mas vem para a frente. */
export const DESKTOP_DEEP_LINK_HOME = `${DESKTOP_SCHEME}://auth`;

// Limpeza: um job diário apaga o que venceu há mais de um dia.
//   DELETE FROM auth_codes WHERE expires_at < now() - interval '1 day';

/*
Callback do OAuth (route handler do Next ou controller do Nest), no ramo do desktop:

  if (isDesktopOAuthState(state)) {
    const user = await upsertUserFromProvider(profile);
    const appState = state.slice(DESKTOP_OAUTH_STATE_PREFIX.length); // o nonce que o app gerou
    const code = await createAuthCode({ userId: user.id, kind: "login", state: appState });
    return desktopReturnPage({ title: "Login concluído", message: "Volte para o app.", deepLink: desktopAuthLink(code, appState) });
  }

Rota de troca no Next (apps/web/src/app/api/v1/auth/token/route.ts):

  export async function POST(req: Request) {
    const body = z.object({ code: z.string().min(1).max(200), state: z.string().min(1).max(200) }).safeParse(await req.json().catch(() => null));
    if (!body.success) return Response.json({ error: { code: "invalid_input", message: "Corpo inválido." } }, { status: 400 });
    try {
      return Response.json(await exchangeLoginCode(body.data.code, body.data.state, { createSession }));
    } catch (e) {
      if (e instanceof InvalidCodeError) return Response.json({ error: { code: e.code, message: e.message } }, { status: 400 });
      throw e;
    }
  }
*/
