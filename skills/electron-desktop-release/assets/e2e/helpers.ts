// apps/desktop/e2e/helpers.ts: abre o app contra a API falsa, troca o navegador do sistema
// por um stub e simula deep links pelo mesmo handler do open-url do macOS.
// Roda contra o build: `pnpm --filter desktop build && pnpm --filter desktop test:e2e`.
import { _electron as electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import path from "node:path";

export const appDir = path.join(__dirname, "..");

// Linux sem display: backend headless do Chromium, sem xvfb (safeStorage fica indisponível).
// Em container o sandbox do Chromium não sobe: a imagem do runner define APP_E2E_NO_SANDBOX=1.
const headless = [
  ...(process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? ["--ozone-platform=headless"] : []),
  ...(process.env.APP_E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
];

export async function launchApp(opts: { userData: string; apiUrl: string; env?: Record<string, string> }): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [...headless, appDir],
    cwd: appDir,
    env: {
      ...process.env,
      // O main lê estas variáveis (troque o prefixo pelo do app):
      APP_USER_DATA: opts.userData, // app.setPath("userData", …) antes do ready
      APP_API_URL: opts.apiUrl,
      APP_DISABLE_UPDATES: "1",
      ELECTRON_RENDERER_URL: "", // usa o build, não o dev server
      ...opts.env, // ex.: APP_AI_FAKE=1 para um serviço externo roteirizado
    } as Record<string, string>,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  // A janela headless nasce pequena; tamanho de notebook para o layout ser o real
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
  await stubSystem(app, page);
  return { app, page };
}

/**
 * Troca o que abriria algo fora do app: navegador (registra as URLs), Lixeira e diálogos nativos.
 * window.confirm derruba o Electron headless; page.on("dialog") não resolve.
 */
export async function stubSystem(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] };
    g.__opened = [];
    shell.openExternal = async (url: string) => void g.__opened.push(url);
    shell.trashItem = async () => {};
  });
  await page.evaluate(() => {
    window.confirm = () => true;
  });
}

export const openedUrls = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);

/** Simula a volta do navegador (<app>://…) pelo mesmo handler do open-url. */
export async function sendDeepLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app }, u) => app.emit("open-url", { preventDefault() {} }, u), url);
}

/** Diálogos de arquivo travariam o teste: respostas fixas no main. */
export async function stubDialogs(app: ElectronApplication, answers: { save?: string; open?: string[] }) {
  await app.evaluate(({ dialog }, a) => {
    dialog.showSaveDialog = (async () => ({ canceled: !a.save, filePath: a.save })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (async () => ({ canceled: !a.open, filePaths: a.open ?? [] })) as typeof dialog.showOpenDialog;
  }, answers);
}

/** Login completo: Entrar → navegador (stub) → deep link com o código → tela logada. */
export async function login(app: ElectronApplication, page: Page, code: string): Promise<void> {
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect.poll(async () => (await openedUrls(app)).length).toBeGreaterThan(0);
  const opened = new URL((await openedUrls(app)).at(-1)!);
  const state = opened.searchParams.get("state")!;
  await sendDeepLink(app, `<app>://auth?code=${code}&state=${state}`);
}
