/**
 * Abrir sem rede (spec passo-12/16, R5). Respostas de autenticação nunca são guardadas: a web lembra só
 * `{ id, name, email }` do último usuário para mostrar os dados recentes que o SW guardou para ele.
 */
import { QueryClient } from '@tanstack/react-query';
import { API_CACHE } from '../sw/cache';

export const OFFLINE_USER_KEY = 'ay-offline-user';

export type OfflineUser = { id: string; name: string; email: string };
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type SessionResult = {
  data: { user: OfflineUser & Record<string, unknown> } | null;
  error?: { status?: number } | null;
};
export type OfflineDeps = {
  online: () => boolean;
  storage: StorageLike;
  clearApiCache: () => Promise<void>;
};

function remembered(storage: StorageLike): OfflineUser | null {
  try {
    const v = JSON.parse(storage.getItem(OFFLINE_USER_KEY) ?? 'null');
    return v && typeof v.id === 'string' && typeof v.name === 'string'
      ? { id: v.id, name: v.name, email: String(v.email ?? '') }
      : null;
  } catch {
    return null;
  }
}

/** Sessão para o roteador: a do servidor; em falha de rede, o último usuário lembrado. */
export async function loadSession(
  fetchSession: () => Promise<SessionResult>,
  deps: OfflineDeps,
): Promise<{ user: OfflineUser } | null> {
  let result: SessionResult;
  try {
    result = await fetchSession();
  } catch {
    result = { data: null, error: { status: 0 } };
  }
  const user = result.data?.user;
  if (user) {
    const next = { id: user.id, name: user.name, email: user.email };
    if (remembered(deps.storage)?.id !== next.id) await deps.clearApiCache();
    deps.storage.setItem(OFFLINE_USER_KEY, JSON.stringify(next));
    return { user: next };
  }
  const status = result.error?.status;
  const networkFailure = !!result.error && (!deps.online() || !status);
  if (networkFailure) {
    const last = remembered(deps.storage);
    return last ? { user: last } : null;
  }
  await forgetOfflineData(deps);
  return null;
}

/** Sessão encerrada (ou outra conta): some com os dados guardados e com o usuário lembrado. */
export async function forgetOfflineData(
  deps: Pick<OfflineDeps, 'storage' | 'clearApiCache'>,
) {
  deps.storage.removeItem(OFFLINE_USER_KEY);
  await deps.clearApiCache();
}

/** Apaga o cache de dados do SW (a página também enxerga o CacheStorage). */
export async function clearApiCache() {
  try {
    if (typeof caches !== 'undefined') await caches.delete(API_CACHE);
  } catch {
    /* sem CacheStorage (aba privada, contexto inseguro): nada guardado */
  }
}

export function createAppQueryClient() {
  // `offlineFirst`: a primeira busca sai mesmo offline e o SW responde com os dados guardados.
  return new QueryClient({
    defaultOptions: { queries: { networkMode: 'offlineFirst' } },
  });
}

type MessageTarget = {
  addEventListener(type: 'message', fn: (e: { data: unknown }) => void): void;
  removeEventListener(
    type: 'message',
    fn: (e: { data: unknown }) => void,
  ): void;
};

/** O SW pede navegação ao tocar numa notificação (spec R12): só caminhos internos. */
export function listenSwNavigation(
  target: MessageTarget,
  navigate: (url: string) => void,
) {
  const onMessage = (e: { data: unknown }) => {
    const d = e.data as { type?: unknown; url?: unknown } | null;
    if (
      d?.type === 'ay-navigate' &&
      typeof d.url === 'string' &&
      d.url.startsWith('/') &&
      !d.url.startsWith('//')
    )
      navigate(d.url);
  };
  target.addEventListener('message', onMessage);
  return () => target.removeEventListener('message', onMessage);
}
