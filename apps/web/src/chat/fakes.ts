import type { ChatApi } from './api';
import type { Realtime, RealtimeHandlers } from './realtime';
import type { MessageDTO, RunDTO } from './types';

/** Dados falsos para `bun run dev` sem servidor (VITE_FAKE=1) e para os testes. */
const agent = {
  kind: 'agent',
  id: 'a1',
  name: 'Yardie',
  handle: 'yardie',
  avatar: null,
} as const;
const ana = { kind: 'member', id: 'm1', name: 'Ana' } as const;

const msg = (
  n: number,
  mins: number,
  over: Partial<MessageDTO>,
): MessageDTO => ({
  id: `msg-${String(n).padStart(3, '0')}`,
  channelId: 'c1',
  body: '',
  hop: 0,
  createdAt: new Date(Date.now() - mins * 60_000).toISOString(),
  clientId: null,
  author: ana,
  runId: null,
  ...over,
});

export function createFakeChat() {
  const handlers = new Set<RealtimeHandlers>();
  const emit = (e: Parameters<RealtimeHandlers['onEvent']>[0]) => {
    for (const h of handlers) h.onEvent(e);
  };
  let counter = 100;
  const seed: MessageDTO[] = [
    msg(1, 30, {
      body: 'Bom dia! O login quebra no Safari com SameSite=None.',
    }),
    msg(2, 29, { body: 'Alguém consegue olhar hoje?' }),
    msg(3, 28, {
      author: agent,
      hop: 1,
      body: 'Vi aqui: o cookie precisa de Secure. Já abro a correção.',
    }),
  ];
  const posted: MessageDTO[] = [];
  const api: ChatApi = {
    me: async () => ({
      user: { id: 'm1', name: 'Ana', email: 'ana@example.com' },
      orgs: [{ id: 'o1', name: 'Agents Yard', slug: 'agents-yard' }],
    }),
    channels: async () => [
      { id: 'c1', name: 'geral' },
      { id: 'c2', name: 'dev-time' },
    ],
    members: async () => ({
      members: [{ id: 'm1', name: 'Ana' }],
      agents: [
        { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
        { id: 'a2', name: 'Bolt', handle: 'bolt', avatar: null },
      ],
    }),
    messages: async (_o, channelId, opts) =>
      opts?.before
        ? { messages: [], runs: [] }
        : {
            messages: [...seed, ...posted].map((m) => ({ ...m, channelId })),
            runs: [],
          },
    post: async (_o, channelId, { body, clientId }) => {
      const message = msg(++counter, 0, { body, clientId, channelId });
      posted.push(message);
      const run: RunDTO = {
        id: `r${counter}`,
        agentId: 'a1',
        channelId,
        triggerMessageId: message.id,
        status: 'queued',
        errorCode: null,
      };
      setTimeout(
        () => emit({ type: 'run.updated', run: { ...run, status: 'running' } }),
        600,
      );
      for (const [i, text] of [
        'Certo, ',
        'estou ',
        'vendo ',
        'isso agora.',
      ].entries())
        setTimeout(
          () => emit({ type: 'run.delta', runId: run.id, channelId, text }),
          1200 + i * 400,
        );
      setTimeout(() => {
        const reply = msg(++counter, 0, {
          author: agent,
          hop: 1,
          channelId,
          runId: run.id,
          body: 'Certo, estou vendo isso agora.',
        });
        posted.push(reply);
        emit({ type: 'message.created', message: reply });
        emit({ type: 'run.updated', run: { ...run, status: 'done' } });
      }, 3200);
      return { message, runs: [run] };
    },
  };
  const realtime: Realtime = {
    connect(_org, h) {
      handlers.add(h);
      h.onOpen?.(false);
      return () => handlers.delete(h);
    },
  };
  return { api, realtime, emit };
}
