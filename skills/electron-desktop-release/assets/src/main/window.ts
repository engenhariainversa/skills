// apps/desktop/src/main/window.ts: janela principal travada e a regra de "remetente confiável"
// usada pelo wrapHandler do IPC e pelo will-navigate.
import { app, BrowserWindow, shell } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** URL do renderer: o dev server do electron-vite ou o index.html do build. */
export function rendererUrl(): string {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev) return dev;
  return pathToFileURL(path.join(__dirname, "../renderer/index.html")).href;
}

/** O renderer só pode vir do próprio app (file:// do build ou a origem do dev server). */
export function isTrustedUrl(url: string): boolean {
  const base = rendererUrl();
  if (url.startsWith("file://")) {
    if (!base.startsWith("file://")) return false;
    // Compara caminhos, não strings: no Windows o Chromium muda a caixa do drive e o encoding
    const norm = (u: string) => {
      const p = path.normalize(fileURLToPath(u.split(/[?#]/)[0]));
      return process.platform === "win32" ? p.toLowerCase() : p;
    };
    try {
      return norm(url) === norm(base);
    } catch {
      return false;
    }
  }
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    // No Mac e no Windows o ícone vem do bundle/.exe; no Linux a janela precisa dele
    ...(process.platform === "linux" && app.isPackaged ? { icon: path.join(process.resourcesPath, "icon.png") } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  win.once("ready-to-show", () => win.show());

  // Nada de navegar para fora do app nem abrir janelas: links externos vão para o navegador
  win.webContents.on("will-navigate", (e, url) => {
    if (!isTrustedUrl(url)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https:\/\/|mailto:)/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());

  void win.loadURL(rendererUrl());
  return win;
}
