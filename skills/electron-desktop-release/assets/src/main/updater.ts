// apps/desktop/src/main/updater.ts: auto-update (electron-updater) com o estado exposto ao
// renderer (tela Sobre). Sem imports do Electron: o index.ts injeta o autoUpdater real;
// os testes, um EventEmitter falso.

export type UpdateStatus =
  | { state: "disabled" | "idle" | "checking" | "none" }
  | { state: "downloading"; version: string; progress: number }
  | { state: "ready"; version: string }
  | { state: "error"; error: string };

/** O pedaço do `autoUpdater` do electron-updater que usamos. */
export type UpdaterLike = {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: "checking-for-update", cb: () => void): unknown;
  on(event: "update-available" | "update-not-available" | "update-downloaded", cb: (info: { version: string }) => void): unknown;
  on(event: "download-progress", cb: (p: { percent: number }) => void): unknown;
  on(event: "error", cb: (err: Error) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
};

/** De 6 em 6 horas, além da checagem na abertura. */
export const UPDATE_INTERVAL_MS = 6 * 60 * 60_000;

export function createUpdater(deps: {
  updater: UpdaterLike | null;
  /** false fora do app empacotado ou com <APP>_DISABLE_UPDATES=1 (e2e) */
  enabled: boolean;
  onStatus(status: UpdateStatus): void;
  log?: (msg: string, err?: unknown) => void;
}) {
  const u = deps.enabled ? deps.updater : null;
  let status: UpdateStatus = u ? { state: "idle" } : { state: "disabled" };
  const set = (next: UpdateStatus) => {
    status = next;
    deps.onStatus(status);
  };

  if (u) {
    u.autoDownload = true;
    u.autoInstallOnAppQuit = true;
    u.on("checking-for-update", () => set({ state: "checking" }));
    u.on("update-available", (info) => set({ state: "downloading", version: info.version, progress: 0 }));
    u.on("download-progress", (p) => {
      const version = status.state === "downloading" ? status.version : "";
      set({ state: "downloading", version, progress: Math.max(0, Math.min(1, p.percent / 100)) });
    });
    u.on("update-not-available", () => set({ state: "none" }));
    u.on("update-downloaded", (info) => set({ state: "ready", version: info.version }));
    u.on("error", (err) => {
      deps.log?.("auto-update falhou", err);
      set({ state: "error", error: err.message.split("\n")[0] });
    });
  }

  return {
    status: () => status,

    async check(): Promise<UpdateStatus> {
      if (!u) return status;
      if (status.state === "checking" || status.state === "downloading" || status.state === "ready") return status;
      try {
        await u.checkForUpdates();
      } catch (err) {
        // O evento "error" já atualiza o estado; isto cobre rejeição sem evento.
        // Relido: os eventos mudam o estado durante o await.
        if ((status as UpdateStatus).state === "checking") set({ state: "error", error: err instanceof Error ? err.message : String(err) });
      }
      return status;
    },

    install(): boolean {
      if (!u || status.state !== "ready") return false;
      u.quitAndInstall(false, true);
      return true;
    },
  };
}

/*
No index.ts:
  import { autoUpdater } from "electron-updater";
  const enabled = app.isPackaged && process.env.<APP>_DISABLE_UPDATES !== "1";
  updater = createUpdater({ updater: enabled ? autoUpdater : null, enabled, onStatus: (s) => send("updates:status", s), log });
  if (enabled) {
    void updater.check();
    setInterval(() => void updater.check(), UPDATE_INTERVAL_MS).unref();
  }

Teste (vitest), com um EventEmitter no lugar do autoUpdater:
  const em = new EventEmitter();
  const u = Object.assign(em, { autoDownload: false, autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(async () => { em.emit("checking-for-update"); return null; }), quitAndInstall: vi.fn() });
  const up = createUpdater({ updater: u as never, enabled: true, onStatus: vi.fn() });
  await up.check(); u.emit("update-available", { version: "0.2.0" }); u.emit("download-progress", { percent: 50 });
  expect(up.status()).toEqual({ state: "downloading", version: "0.2.0", progress: 0.5 });
  u.emit("update-downloaded", { version: "0.2.0" }); expect(up.install()).toBe(true);
*/
