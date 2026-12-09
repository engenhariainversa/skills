// apps/desktop/src/main/ipc/handle.ts + schemas.ts (juntos aqui; separe no app).
// Todo canal de IPC passa por wrapHandler: confere o remetente, valida o payload com zod e
// devolve { ok, value } | { ok: false, error } em vez de lançar (o erro chega legível no
// renderer). Sem imports do Electron: o index.ts registra com ipcMain.handle.
import { z } from "zod";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

// ---- schemas.ts: um schema por canal, validado no main antes de qualquer handler ----
const none = z.undefined();
const id = z.string().min(1).max(200);

export const CHANNELS = {
  appInfo: "app:info",
  authState: "auth:state",
  authLogin: "auth:login",
  authLogout: "auth:logout",
  externalOpen: "external:open",
  updatesStatus: "updates:status",
  updatesCheck: "updates:check",
  updatesInstall: "updates:install",
  itemRename: "item:rename",
} as const;

export const ipcSchemas = {
  [CHANNELS.appInfo]: none,
  [CHANNELS.authState]: none,
  [CHANNELS.authLogin]: none,
  [CHANNELS.authLogout]: none,
  // Só https: o renderer não abre file://, javascript: nem esquema próprio pelo main
  [CHANNELS.externalOpen]: z.strictObject({ url: z.url({ protocol: /^https$/ }).max(4096) }),
  [CHANNELS.updatesStatus]: none,
  [CHANNELS.updatesCheck]: none,
  [CHANNELS.updatesInstall]: none,
  // strictObject: campo a mais é erro, não é ignorado
  [CHANNELS.itemRename]: z.strictObject({ itemId: id, name: z.string().trim().min(1).max(120) }),
} as const;

export type IpcChannel = keyof typeof ipcSchemas;
export type IpcInput<C extends IpcChannel> = z.infer<(typeof ipcSchemas)[C]>;

// ---- handle.ts ----
export type Sender = { url: string };
export type IpcHandler<C extends IpcChannel, T> = (input: IpcInput<C>) => Promise<T>;

export function wrapHandler<C extends IpcChannel, T>(
  channel: C,
  handler: IpcHandler<C, T>,
  isTrustedSender: (sender: Sender) => boolean,
): (event: { senderFrame: Sender | null }, payload: unknown) => Promise<Result<T>> {
  return async (event, payload) => {
    // senderFrame some se o frame navegou ou foi destruído: sem remetente, sem resposta
    if (!event.senderFrame || !isTrustedSender(event.senderFrame)) return { ok: false, error: "remetente não autorizado" };
    const parsed = ipcSchemas[channel].safeParse(payload);
    if (!parsed.success) return { ok: false, error: `payload inválido em ${channel}` };
    try {
      return { ok: true, value: await handler(parsed.data as IpcInput<C>) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
}

// No index.ts:
//   function handle<C extends IpcChannel, T>(channel: C, handler: IpcHandler<C, T>) {
//     ipcMain.handle(channel, wrapHandler(channel, handler, (s) => isTrustedUrl(s.url)));
//   }
//   handle(CHANNELS.externalOpen, async ({ url }) => shell.openExternal(url));
//
// No preload (sandbox: true, só contextBridge e ipcRenderer):
//   contextBridge.exposeInMainWorld("<app>", {
//     external: { open: (url: string) => ipcRenderer.invoke(CHANNELS.externalOpen, { url }) },
//   });
// O renderer recebe Result<T> e decide o que mostrar; nada de try/catch em volta do invoke.
