import { MMKV } from 'react-native-mmkv';
import type { StateStorage } from 'zustand/middleware';

// Estado não sensível persistido (preferências, cache de listas). Segredos vão no vault (SecureStore).
export const mmkv = new MMKV({ id: '<app>' });

/**
 * Preferências do APARELHO (tema): instância separada porque sobrevivem ao logout. Quem sai e entra
 * de novo não deve ver o app voltar ao tema padrão. Dado da conta não mora aqui.
 */
export const deviceMmkv = new MMKV({ id: '<app>.device' });

function stateStorageFor(store: MMKV): StateStorage {
  return {
    getItem: (name) => store.getString(name) ?? null,
    setItem: (name, value) => {
      store.set(name, value);
    },
    removeItem: (name) => {
      store.delete(name);
    },
  };
}

/** Storage do `persist` do zustand: `persist(..., { name, storage: createJSONStorage(() => mmkvStateStorage) })`. */
export const mmkvStateStorage: StateStorage = stateStorageFor(mmkv);

/** Igual, para preferências do aparelho (`deviceMmkv`): o logout não apaga. */
export const deviceStateStorage: StateStorage = stateStorageFor(deviceMmkv);

/** Zera toda store persistida da conta (logout). Preferências do aparelho ficam. */
export function resetPersistedStores(): void {
  mmkv.clearAll();
}
