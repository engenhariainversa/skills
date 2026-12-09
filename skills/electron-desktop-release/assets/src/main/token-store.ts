// apps/desktop/src/main/tokenStore.ts: sessão do desktop (bearer + usuário) cifrada com o
// safeStorage do Electron (Keychain no macOS, DPAPI no Windows, libsecret no Linux).
// Sem imports do Electron: o index.ts injeta o safeStorage; os testes, um falso.
// Sem criptografia disponível (Linux sem chaveiro, Electron headless), a sessão fica só em
// memória: o bearer nunca vai para o disco em claro.
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { z } from "zod";

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

// Troque o user pelo schema do @repo/api-contract
export const StoredSession = z.object({
  token: z.string().min(1),
  expiresAt: z.string(),
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }).passthrough(),
});
export type StoredSession = z.infer<typeof StoredSession>;

export type TokenStore = {
  load(): Promise<StoredSession | null>;
  save(session: StoredSession): Promise<void>;
  clear(): Promise<void>;
};

export function createTokenStore(file: string, crypto: SafeStorageLike, log?: (msg: string, err?: unknown) => void): TokenStore {
  // undefined: ainda não leu o disco
  let current: StoredSession | null | undefined;

  return {
    async load() {
      if (current !== undefined) return current;
      current = null;
      if (!crypto.isEncryptionAvailable()) return current;
      const raw = await readFile(file).catch(() => null);
      if (!raw) return current;
      try {
        const parsed = StoredSession.safeParse(JSON.parse(crypto.decryptString(raw)));
        if (parsed.success) current = parsed.data;
        else log?.("sessão salva fora do formato; ignorada");
      } catch (err) {
        // chave do chaveiro trocada (app renomeado, outro usuário): trata como deslogado
        log?.("não foi possível decifrar a sessão salva", err);
      }
      return current;
    },

    async save(session) {
      current = session;
      if (!crypto.isEncryptionAvailable()) {
        log?.("safeStorage indisponível: a sessão fica só em memória até fechar o app");
        return;
      }
      // Grava num temporário e renomeia: uma queda no meio não deixa arquivo cortado
      const tmp = `${file}.${randomUUID()}.tmp`;
      await writeFile(tmp, crypto.encryptString(JSON.stringify(session)), { mode: 0o600 });
      await rename(tmp, file);
    },

    async clear() {
      current = null;
      await rm(file, { force: true });
    },
  };
}

// No index.ts, depois do app.whenReady():
//   const store = createTokenStore(path.join(app.getPath("userData"), "session.bin"), safeStorage, log);
