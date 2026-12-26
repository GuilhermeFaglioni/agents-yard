import { createFakeFiles } from '../files/fakeFiles';
import { ApiError, type ChatApi } from './api';
import { createFakeCosts } from './fakeCosts';
import { createFakeMyDay } from './fakeMyDay';
import { createFakePasso7 } from './fakePasso7';
import { createFakePasso8 } from './fakePasso8';
import { createFakePasso9 } from './fakePasso9';
import { createFakePasso10 } from './fakePasso10';
import { createFakePasso11 } from './fakePasso11';
import { createFakeWorkspace } from './fakeWorkspace';
import type { Realtime, RealtimeHandlers } from './realtime';
import type {
  ApprovalDTO,
  ChannelDTO,
  MemberRef,
  MessageDTO,
  QuestionDTO,
  RunDTO,
  StepDTO,
} from './types';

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

const fakeChannel = (id: string, name: string): ChannelDTO => ({
  id,
  name,
  topic: '',
  chiefAgentId: null,
  agentsAlwaysReply: false,
  createdAt: new Date().toISOString(),
  kind: 'channel',
  dmWith: null,
  unread: 0,
});

const dmChannel = (id: string, dmWith: MemberRef, unread = 0): ChannelDTO => ({
  ...fakeChannel(id, `dm-${id}`),
  kind: 'dm',
  dmWith,
  unread,
});

/** `demo`: só para `bun run dev` com VITE_FAKE_DEMO=1; mostra aprovação com contexto e agente offline. */
export function createFakeChat(
  opts: { presetSeeds?: boolean; demo?: boolean } = {},
) {
  const demoMode = opts.demo === true;
  const handlers = new Set<RealtimeHandlers>();
  const emit = (e: Parameters<RealtimeHandlers['onEvent']>[0]) => {
    for (const h of handlers) h.onEvent(e);
  };
  let counter = 100;
  let orgTimezone = 'America/Sao_Paulo';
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
  const steps: StepDTO[] = [];
  const approvals = new Map<string, ApprovalDTO>();
  const questions = new Map<string, QuestionDTO>();
  const agentMsg = (channelId: string, runId: string, body: string) => {
    const m = msg(++counter, 0, {
      author: agent,
      hop: 1,
      channelId,
      runId,
      body,
    });
    posted.push(m);
    emit({ type: 'message.created', message: m });
  };
  const addStep = (
    runId: string,
    channelId: string,
    kind: StepDTO['kind'],
    name: string | null,
    summary: string,
    ok: boolean | null,
  ) => {
    const step: StepDTO = {
      runId,
      channelId,
      seq: steps.filter((x) => x.runId === runId).length + 1,
      kind,
      toolUseId: null,
      name,
      summary,
      ok,
      createdAt: new Date().toISOString(),
    };
    steps.push(step);
    emit({ type: 'run.step', step });
  };
  const runs = new Map<string, RunDTO>();
  const status = (run: RunDTO, s: RunDTO['status']) => {
    const next = { ...run, status: s };
    runs.set(run.id, next);
    emit({ type: 'run.updated', run: next });
  };
  const doneRuns = new Set<string>();
  const later = (ms: number, fn: () => void) => setTimeout(fn, ms);

  /** Roteiro: passos → aprovação (pausa) → passos → pergunta (pausa) → resposta final. */
  const script = (run: RunDTO, channelId: string) => {
    runs.set(run.id, run);
    later(600, () => status(run, 'running'));
    later(1000, () =>
      addStep(run.id, channelId, 'tool_call', 'Read', 'Read auth.ts', null),
    );
    later(1500, () =>
      addStep(run.id, channelId, 'tool_result', null, 'export function…', true),
    );
    later(2000, () => {
      agentMsg(
        channelId,
        run.id,
        'Preciso da sua aprovação para publicar o ramo.',
      );
      const approval: ApprovalDTO = {
        id: `ap-${run.id}`,
        runId: run.id,
        agentId: run.agentId,
        channelId,
        title: 'Publicar o ramo fix/safari-cookie',
        detail: 'git push origin fix/safari-cookie',
        status: 'pending',
        decidedBy: null,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        createdAt: new Date().toISOString(),
      };
      approvals.set(approval.id, approval);
      emit({ type: 'approval.updated', approval });
      status(run, 'waiting_approval');
    });
  };
  const resume = (runId: string, then: () => void) => {
    const run = runs.get(runId);
    if (!run) return;
    status(run, 'queued');
    later(400, () => status(run, 'running'));
    later(900, then);
  };
  const afterApproval = (run: RunDTO) => {
    addStep(run.id, run.channelId, 'tool_call', 'Bash', 'Bash: git push', null);
    later(500, () =>
      addStep(run.id, run.channelId, 'tool_result', null, 'ok', true),
    );
    later(900, () => {
      agentMsg(run.channelId, run.id, 'Publicado. Uma dúvida:');
      const question: QuestionDTO = {
        id: `q-${run.id}`,
        runId: run.id,
        agentId: run.agentId,
        channelId: run.channelId,
        question: 'Abro o PR contra qual ramo?',
        options: ['main', 'develop'],
        status: 'pending',
        answer: null,
        answeredBy: null,
        createdAt: new Date().toISOString(),
      };
      questions.set(question.id, question);
      emit({ type: 'question.updated', question });
      status(run, 'waiting_input');
    });
  };
  const ws = createFakeWorkspace(emit);
  const chans: ChannelDTO[] = [
    fakeChannel('c1', 'geral'),
    fakeChannel('c2', 'dev-time'),
    dmChannel(
      'd1',
      {
        kind: 'agent',
        id: 'a1',
        handle: 'yardie',
        name: 'Yardie',
        role: 'workspace_bot',
      },
      2,
    ),
  ];
  const api: ChatApi = {
    retryRun: async (_orgId, runId) => ({
      run: { id: runId, status: 'queued' },
    }),
    runLog: async () => ({
      errorCode: null,
      errorMessage: null,
      steps: [],
      transcript: [],
    }),
    search: async () => ({ messages: [], tasks: [], agents: [] }),
    pendingApprovals: async () => [],
    ...ws.api,
    ...createFakePasso7(ws).api,
    ...createFakePasso8(ws, emit, opts).api,
    ...createFakePasso9().api,
    ...createFakePasso10().api,
    ...createFakePasso11().api,
    ...createFakeMyDay().api,
    ...createFakeFiles().api,
    // Custos só na demonstração: os testes de tela contam com o painel ausente
    ...(demoMode ? createFakeCosts().api : {}),
    createChannel: async (_o, input) => {
      const c = {
        ...fakeChannel(`c${++counter}`, input.name),
        topic: input.topic ?? '',
      };
      chans.push(c);
      return c;
    },
    openDm: async (_o, target) => {
      const known = chans.find(
        (c) => c.kind === 'dm' && c.dmWith?.id === target.id,
      );
      if (known) return known;
      const agent = (await ws.api.agents('o1')).find((a) => a.id === target.id);
      const ref: MemberRef =
        target.kind === 'agent' && agent
          ? {
              kind: 'agent',
              id: agent.id,
              handle: agent.handle,
              name: agent.name,
              role: agent.role,
            }
          : { kind: 'member', id: target.id, name: target.id };
      const c = dmChannel(`d${++counter}`, ref);
      chans.push(c);
      emit({ type: 'channel.created', channel: c });
      return c;
    },
    markRead: async (_o, id) => {
      const i = chans.findIndex((c) => c.id === id);
      const prev = chans[i];
      if (prev) chans[i] = { ...prev, unread: 0 };
    },
    agentDms: async () => [],
    deleteChannel: async (_o, id) => {
      const i = chans.findIndex((c) => c.id === id);
      if (i < 0) throw new ApiError(404);
      chans.splice(i, 1);
    },
    updateChannel: async (_o, id, patch) => {
      const i = chans.findIndex((c) => c.id === id);
      const prev = chans[i];
      if (!prev) throw new ApiError(404);
      const next = { ...prev, ...patch } as ChannelDTO;
      chans[i] = next;
      return next;
    },
    orgMembers: async () => [{ id: 'm1', name: 'Ana' }],
    orgSettings: async () => ({ timezone: orgTimezone }),
    updateOrgSettings: async (_o, patch) => {
      orgTimezone = patch.timezone;
      return { timezone: orgTimezone };
    },
    addMember: async () => {},
    removeMember: async () => {},
    me: async () => ({
      user: { id: 'm1', name: 'Ana', email: 'ana@example.com' },
      orgs: [
        {
          id: 'o1',
          name: 'Agents Yard',
          slug: 'agents-yard',
          role: 'owner',
          memberId: 'm1',
        },
      ],
    }),
    channels: async () => [...chans],
    members: async () => ({
      members: [{ id: 'm1', name: 'Ana' }],
      agents: [
        { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
        { id: 'a2', name: 'Revisor', handle: 'revisor', avatar: null },
      ],
    }),
    messages: async (_o, channelId, opts) =>
      opts?.before
        ? { messages: [], runs: [] }
        : {
            messages: [...seed, ...posted].map((m) => ({ ...m, channelId })),
            runs: [
              ...[...runs.values()].filter(
                (r) => r.channelId === channelId && !doneRuns.has(r.id),
              ),
              ...(demoMode
                ? [
                    {
                      id: 'run-demo',
                      agentId: 'a1',
                      channelId,
                      triggerMessageId: 'msg-002',
                      status: 'waiting_approval' as const,
                      errorCode: null,
                    },
                    {
                      id: 'run-demo-offline',
                      agentId: 'a2',
                      channelId,
                      triggerMessageId: 'msg-001',
                      status: 'failed' as const,
                      errorCode: 'machine_offline' as const,
                    },
                  ]
                : []),
            ],
            steps,
            approvals: [
              ...approvals.values(),
              ...(demoMode
                ? [
                    {
                      id: 'ap-demo',
                      runId: 'run-demo',
                      agentId: 'a1',
                      channelId,
                      title: 'Publicar o ramo fix/safari-cookie',
                      detail: 'git push origin fix/safari-cookie',
                      directory: '~/projetos/agents-yard/apps/web',
                      reason:
                        'O ajuste do cookie está pronto e testado; falta publicar o ramo para abrir a revisão.',
                      risk: 'medium' as const,
                      status: 'pending' as const,
                      decidedBy: null,
                      expiresAt: new Date(
                        Date.now() + 86_400_000,
                      ).toISOString(),
                      createdAt: new Date().toISOString(),
                    },
                  ]
                : []),
            ],
            questions: [...questions.values()],
          },
    decideApproval: async (_o, id, decision) => {
      const prev = approvals.get(id);
      if (!prev) throw new ApiError(404);
      if (prev.status !== 'pending') throw new ApiError(409);
      const approval: ApprovalDTO = {
        ...prev,
        status: decision === 'approve' ? 'approved' : 'denied',
        decidedBy: { id: 'm1', name: 'Ana' },
      };
      approvals.set(id, approval);
      emit({ type: 'approval.updated', approval });
      const run = runs.get(prev.runId);
      if (run) resume(run.id, () => afterApproval(run));
      return approval;
    },
    answerQuestion: async (_o, id, answer) => {
      const prev = questions.get(id);
      if (!prev) throw new ApiError(404);
      if (prev.status !== 'pending') throw new ApiError(409);
      const question: QuestionDTO = {
        ...prev,
        status: 'answered',
        answer,
        answeredBy: { id: 'm1', name: 'Ana' },
      };
      questions.set(id, question);
      emit({ type: 'question.updated', question });
      const run = runs.get(prev.runId);
      if (run)
        resume(run.id, () => {
          agentMsg(run.channelId, run.id, `Abri o PR contra ${answer}.`);
          doneRuns.add(run.id);
          status(run, 'done');
        });
      return question;
    },
    post: async (_o, channelId, { body, clientId, files }) => {
      const message = msg(++counter, 0, {
        body,
        clientId,
        channelId,
        ...(files?.length
          ? {
              attachments: files.map((file, i) => ({
                id: `att-${counter}-${i}`,
                name: file.name,
                mediaType: file.type,
                size: file.size,
                width: null,
                height: null,
                url: URL.createObjectURL(file),
              })),
            }
          : {}),
      });
      posted.push(message);
      const run: RunDTO = {
        id: `r${counter}`,
        agentId: 'a1',
        channelId,
        triggerMessageId: message.id,
        status: 'queued',
        errorCode: null,
      };
      script(run, channelId);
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
