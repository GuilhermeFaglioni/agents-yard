import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { ChatApi } from './api';
import type { Realtime } from './realtime';
import { channelReducer, emptyChannelState } from './reducer';
import { DONE_VISIBLE_MS } from './runState';
import type { MessageAuthor } from './types';

type Args = {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  channelId: string;
  author: MessageAuthor;
};

/** Estado vivo de um canal: página atual, tempo real, envio otimista e paginação para trás. */
export function useChannel({ api, realtime, orgId, channelId, author }: Args) {
  const [state, dispatch] = useReducer(channelReducer, emptyChannelState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const loadingOlder = useRef(false);
  const exhausted = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const reload = useCallback(async () => {
    const page = await api.messages(orgId, channelId);
    dispatch({ type: 'loaded', messages: page.messages, runs: page.runs });
  }, [api, orgId, channelId]);

  useEffect(() => {
    exhausted.current = false;
    void reload().catch(() => undefined);
    const stop = realtime.connect(orgId, {
      onEvent: (event) => {
        const evChannel =
          event.type === 'message.created'
            ? event.message.channelId
            : event.type === 'run.updated'
              ? event.run.channelId
              : event.channelId;
        if (evChannel !== channelId) return;
        dispatch({ type: 'event', event });
        if (event.type === 'run.updated' && event.run.status === 'done') {
          const runId = event.run.id;
          timers.current.push(
            setTimeout(
              () => dispatch({ type: 'expireRun', runId }),
              DONE_VISIBLE_MS,
            ),
          );
        }
      },
      onOpen: (reconnected) => {
        if (reconnected) void reload().catch(() => undefined);
      },
    });
    return () => {
      stop();
      for (const t of timers.current) clearTimeout(t);
      timers.current = [];
    };
  }, [realtime, orgId, channelId, reload]);

  const post = useCallback(
    async (clientId: string, body: string) => {
      try {
        const res = await api.post(orgId, channelId, { body, clientId });
        dispatch({ type: 'posted', message: res.message, runs: res.runs });
      } catch {
        dispatch({ type: 'sendFailed', clientId });
      }
    },
    [api, orgId, channelId],
  );

  const send = useCallback(
    (body: string) => {
      const clientId = crypto.randomUUID();
      dispatch({
        type: 'optimistic',
        clientId,
        body,
        author,
        createdAt: new Date().toISOString(),
      });
      void post(clientId, body);
    },
    [author, post],
  );

  const retry = useCallback(
    (clientId: string) => {
      const m = stateRef.current.messages.find((x) => x.clientId === clientId);
      if (!m) return;
      dispatch({ type: 'retry', clientId });
      void post(clientId, m.body);
    },
    [post],
  );

  const loadOlder = useCallback(async () => {
    if (loadingOlder.current || exhausted.current) return false;
    const first = stateRef.current.messages.find((m) => m.status === 'sent');
    if (!first) return false;
    loadingOlder.current = true;
    try {
      const page = await api.messages(orgId, channelId, { before: first.id });
      if (page.messages.length === 0) exhausted.current = true;
      dispatch({ type: 'older', messages: page.messages });
      return page.messages.length > 0;
    } finally {
      loadingOlder.current = false;
    }
  }, [api, orgId, channelId]);

  return { state, send, retry, loadOlder };
}
