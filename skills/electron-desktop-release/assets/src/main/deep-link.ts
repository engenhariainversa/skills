// apps/desktop/src/main/deepLink.ts: deep links <app>://… (a volta do navegador do sistema).
// No macOS chegam pelo evento open-url; no Windows e no Linux, pela linha de comando (na
// primeira instância ou no second-instance). Sem imports do Electron: testável em Node.
export const DEEP_LINK_SCHEME = "<app>";

export type DeepLink =
  | { kind: "auth"; code: string; state: string }
  | { kind: "connected"; provider: string; error: string | null };

/** Primeiro argumento que é um deep link do app (Windows e Linux passam a URL no argv). */
export function findDeepLink(argv: readonly string[]): string | null {
  return argv.find((a) => a.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}://`)) ?? null;
}

/** Interpreta a URL; null para esquema errado, destino desconhecido ou parâmetro faltando. */
export function parseDeepLink(raw: string): DeepLink | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:`) return null;
  // <app>://auth?… → host "auth"; <app>:auth?… (sem //) → pathname "auth"
  const target = (url.host || url.pathname).replace(/^\/+|\/+$/g, "");
  const q = url.searchParams;
  switch (target) {
    case "auth": {
      const code = q.get("code");
      const state = q.get("state");
      return code && state ? { kind: "auth", code, state } : null;
    }
    case "connected": {
      const provider = q.get("provider");
      return provider ? { kind: "connected", provider, error: q.get("error") } : null;
    }
    default:
      return null;
  }
}

/*
No index.ts (fora do whenReady: o open-url do macOS pode chegar antes do ready):

  const pendingLinks: string[] = [];

  if (!app.requestSingleInstanceLock()) {
    app.quit();
  } else {
    // O instalador registra o esquema (protocols no electron-builder). Em dev, só com
    // <APP>_REGISTER_PROTOCOL=1: o registro mexe no sistema e aponta para o Electron de dev.
    if (app.isPackaged) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
    else if (process.env.<APP>_REGISTER_PROTOCOL === "1" && process.argv[1]) {
      app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
    }

    app.on("open-url", (e, url) => {          // macOS
      e.preventDefault();
      void onDeepLink(url);
    });
    const coldLink = findDeepLink(process.argv); // Windows/Linux, app fechado
    if (coldLink) pendingLinks.push(coldLink);
    app.on("second-instance", (_e, argv) => {  // Windows/Linux, app aberto
      focusWindow();
      const link = findDeepLink(argv);
      if (link) void onDeepLink(link);
    });
  }

  async function onDeepLink(url: string) {
    if (!auth || !win) return void pendingLinks.push(url); // drenado depois do setup
    focusWindow();
    const r = await auth.handleDeepLink(url);
    if (r.kind !== "ignored") win.webContents.send("deep-link", r);
  }
*/
