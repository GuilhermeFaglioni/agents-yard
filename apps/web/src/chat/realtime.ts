import type {
  ScreenConnection,
  ScreenFrame,
  ScreenHandlers,
  ScreenNavResult,
  ScreenTabs,
} from '../screen/types';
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
  /** Passo 10: canal `screen:<runId>` (frames e entrada); conexão própria, sem reconexão automática. */
  screen?(
    orgId: string,
    runId: string,
    handlers: ScreenHandlers,
  ): ScreenConnection;
}

/** Backoff exponencial com teto de 30 s. */
export function backoffDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt);
}

export const wsRealtime: Realtime = {
  screen(orgId, runId, handlers) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(
      `${proto}://${location.host}/api/ws?orgId=${encodeURIComponent(orgId)}`,
    );
    socket.onopen = () =>
      socket.send(JSON.stringify({ type: 'screen.subscribe', runId }));
    socket.onmessage = (e) => {
      let value: Record<string, unknown>;
      try {
        value = JSON.parse(String(e.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (value.runId !== runId) return;
      if (value.type === 'screen.subscribed')
        handlers.onSubscribed({
          ok: value.ok === true,
          ...(typeof value.code === 'string' ? { code: value.code } : {}),
        });
      else if (value.type === 'screen.frame')
        handlers.onFrame(value as unknown as ScreenFrame);
      else if (value.type === 'screen.tabs')
        handlers.onTabs?.(value as unknown as ScreenTabs);
      else if (value.type === 'screen.nav.result')
        handlers.onNavResult?.(value as unknown as ScreenNavResult);
      else if (value.type === 'screen.input.rejected')
        handlers.onInputRejected?.(String(value.code ?? ''));
    };
    socket.onclose = () => handlers.onClose();
    return {
      // O conteúdo da entrada nunca é registrado nem repassado a nada além do socket.
      sendInput: (sessionId, input) => {
        if (socket.readyState === 1)
          socket.send(
            JSON.stringify({ type: 'screen.input', runId, sessionId, input }),
          );
      },
      close: () => socket.close(),
    };
  },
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
