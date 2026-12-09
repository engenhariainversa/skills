// apps/desktop/e2e/fake-api.ts: API falsa da /api/v1 para o e2e. Servidor HTTP local que
// responde com fixtures (tipadas pelo @repo/api-contract, então quebram junto com o contrato),
// registra os pedidos para as asserções e tem alavancas para os cenários (revoke, newUser…).
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const FAKE_TOKEN = "e2e-bearer";
export const GOOD_CODE = "e2e-code";

export type RecordedRequest = { method: string; path: string; headers: IncomingMessage["headers"]; body: unknown };

export type FakeApi = {
  url: string;
  requests: RecordedRequest[];
  /** Faz o servidor responder 401 a tudo (sessão revogada → o app volta ao login). */
  revoke(): void;
  close(): Promise<void>;
};

const user = { id: "u_1", name: "Pessoa Teste", email: "pessoa@example.com" };

export async function startFakeApi(): Promise<FakeApi> {
  const requests: RecordedRequest[] = [];
  let revoked = false;

  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = new URL(req.url ?? "/", "http://fake");
    const raw = Buffer.concat(chunks).toString("utf8");
    const body: unknown = raw ? JSON.parse(raw) : undefined;
    requests.push({ method: req.method ?? "GET", path: url.pathname + url.search, headers: req.headers, body });

    const send = (status: number, json: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(json));
    };
    const error = (status: number, code: string, message: string) => send(status, { error: { code, message } });

    if (req.method === "POST" && url.pathname === "/api/v1/auth/token") {
      const b = body as { code?: string; state?: string };
      if (b.code !== GOOD_CODE) return error(400, "invalid_code", "Código de login inválido ou expirado. Entre de novo.");
      revoked = false;
      return send(200, { token: FAKE_TOKEN, expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(), user });
    }
    if (!url.pathname.startsWith("/api/v1/")) return error(404, "not_found", "Rota não encontrada.");
    if (revoked || req.headers.authorization !== `Bearer ${FAKE_TOKEN}`) return error(401, "unauthorized", "Sessão expirada.");

    const key = `${req.method} ${url.pathname.replace(/^\/api\/v1/, "")}`;
    switch (key) {
      case "POST /auth/logout":
        return send(200, { ok: true });
      case "GET /me":
        return send(200, { user });
      default:
        // Rota sem fixture falha alto: o teste mostra o que faltou
        return error(404, "not_found", `Sem fixture para ${key}`);
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    revoke: () => void (revoked = true),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/*
e2e/auth.spec.ts:

  let api: FakeApi; let app: ElectronApplication; let page: Page;
  test.beforeAll(async () => {
    api = await startFakeApi();
    ({ app, page } = await launchApp({ userData: await mkdtemp(path.join(os.tmpdir(), "e2e-")), apiUrl: api.url }));
  });
  test.afterAll(async () => { await app?.close(); await api?.close(); });

  test("login pelo navegador e logout por 401", async () => {
    await login(app, page, GOOD_CODE);
    await expect(page.getByText("Pessoa Teste")).toBeVisible();
    expect(api.requests.some((r) => r.path === "/api/v1/auth/token")).toBe(true);
    api.revoke();
    await page.reload();
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  });

playwright.config.ts:
  export default defineConfig({ testDir: "e2e", timeout: 180_000, expect: { timeout: 20_000 }, workers: 1,
    retries: process.env.CI ? 1 : 0, use: { trace: "retain-on-failure" } });
*/
