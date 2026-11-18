import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ChatApi } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime } from './realtime';
import type { MessageAuthor } from './types';

type Args = {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  channelId: string;
  author: MessageAuthor;
};

/** Estado vivo de um canal; um store novo (estado zerado) a cada (orgId, channelId). */
export function useChannel({ api, realtime, orgId, channelId, author }: Args) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: o autor não muda dentro de uma sessão
  const store = useMemo(
    () => createChannelStore({ api, realtime, orgId, channelId, author }),
    [api, realtime, orgId, channelId],
  );
  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const loadStatus = useSyncExternalStore(store.subscribe, store.getLoadStatus);
  return {
    state,
    loadStatus,
    refresh: store.refresh,
    send: store.send,
    retry: store.retry,
    loadOlder: store.loadOlder,
    decideApproval: store.decideApproval,
    answerQuestion: store.answerQuestion,
  };
}
