import type { Realtime, RealtimeHandlers } from '../chat/realtime';
import type { ServerEvent } from '../chat/types';
import type {
  ScreenFrame,
  ScreenHandlers,
  ScreenInput,
  ScreenNavResult,
  ScreenSubscribeResult,
  ScreenTabs,
} from './types';

/** Conexão de tela falsa: guarda as entradas enviadas (só para o teste) e deixa o teste derrubar o WS. */
export type FakeScreenConn = {
  runId: string;
  handlers: ScreenHandlers;
  inputs: Array<{ sessionId: string; input: ScreenInput }>;
  closed: boolean;
  subscribed(result?: ScreenSubscribeResult): void;
  frame(
    frame: Partial<ScreenFrame> & { sessionKind: 'browser' | 'desktop' },
  ): void;
  tabs(value: ScreenTabs): void;
  navResult(value: ScreenNavResult): void;
  rejected(code: string): void;
  drop(): void;
};

/** Tempo real falso com o canal `screen:<runId>`; `emit` entrega eventos planos (`screen.event`). */
export function createFakeScreenRealtime() {
  const listeners = new Set<RealtimeHandlers>();
  const conns: FakeScreenConn[] = [];
  const realtime: Realtime = {
    connect(_org, h) {
      listeners.add(h);
      h.onOpen?.(false);
      return () => listeners.delete(h);
    },
    screen(_org, runId, handlers) {
      const conn: FakeScreenConn = {
        runId,
        handlers,
        inputs: [],
        closed: false,
        subscribed: (result = { ok: true }) => handlers.onSubscribed(result),
        frame: (f) =>
          handlers.onFrame({
            type: 'screen.frame',
            runId,
            seq: 1,
            ts: Date.now(),
            width: 1024,
            height: 640,
            mime: 'image/jpeg',
            data: 'AAAA',
            ...f,
          }),
        tabs: (value) => handlers.onTabs?.(value),
        navResult: (value) => handlers.onNavResult?.(value),
        rejected: (code) => handlers.onInputRejected?.(code),
        drop: () => {
          conn.closed = true;
          handlers.onClose();
        },
      };
      conns.push(conn);
      return {
        sendInput: (sessionId, input) => conn.inputs.push({ sessionId, input }),
        close: () => {
          conn.closed = true;
        },
      };
    },
  };
  return {
    realtime,
    conns,
    emit: (event: ServerEvent) => {
      for (const h of listeners) h.onEvent(event);
    },
  };
}
