import type { ServerEvent } from './types';

export type RealtimeHandlers = {
  onEvent: (event: ServerEvent) => void;
  /** `reconnected` é true a partir da segunda conexão (R8: recarregar a página atual). */
  onOpen?: (reconnected: boolean) => void;
  onClose?: () => void;
};

/** Camada de tempo real (contrato §8). Devolve a função que encerra a conexão. */
export interface Realtime {
  connect(orgId: string, handlers: RealtimeHandlers): () => void;
}

/** Backoff exponencial com teto de 30 s. */
export function backoffDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt);
}

export const wsRealtime: Realtime = {
  connect(orgId, handlers) {
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let opened = false;
    let stopped = false;
    const open = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(
        `${proto}://${location.host}/api/ws?orgId=${encodeURIComponent(orgId)}`,
      );
      socket.onopen = () => {
        handlers.onOpen?.(opened);
        opened = true;
        attempt = 0;
      };
      socket.onmessage = (e) => {
        let event: ServerEvent;
        try {
          event = JSON.parse(String(e.data)) as ServerEvent;
        } catch {
          return; /* frame inválido: ignora */
        }
        try {
          handlers.onEvent(event);
        } catch (error) {
          // Erro ao aplicar um evento não pode sumir em silêncio (foi assim que o `done` travou).
          console.error(
            'Falha ao aplicar evento de tempo real',
            event.type,
            error,
          );
        }
      };
      socket.onclose = () => {
        handlers.onClose?.();
        if (stopped) return;
        timer = setTimeout(open, backoffDelay(attempt++));
      };
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  },
};
