import { ApiError, type ChatApi } from './api';
import type { Realtime, RealtimeHandlers } from './realtime';
import type {
  AgentDTO,
  ApprovalDTO,
  ChannelDTO,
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

const fakeAgent = (
  id: string,
  handle: string,
  name: string,
  role: AgentDTO['role'],
): AgentDTO => ({
  id,
  handle,
  name,
  description: role === 'workspace_bot' ? 'Bot do workspace' : '',
  instructions: '',
  model: null,
  effort: null,
  role,
  avatar: null,
  machineId: null,
  createdAt: new Date().toISOString(),
});
const fakeChannel = (id: string, name: string): ChannelDTO => ({
  id,
  name,
  topic: '',
  chiefAgentId: null,
  agentsAlwaysReply: false,
  createdAt: new Date().toISOString(),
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
  const team: AgentDTO[] = [
    fakeAgent('a1', 'yardie', 'Yardie', 'workspace_bot'),
    fakeAgent('a2', 'bolt', 'Bolt', 'agent'),
  ];
  const chans: ChannelDTO[] = [
    fakeChannel('c1', 'geral'),
    fakeChannel('c2', 'dev-time'),
  ];
  const api: ChatApi = {
    agents: async () => [...team],
    createAgent: async (_o, input) => {
      if (team.some((a) => a.handle === input.handle)) throw new ApiError(409);
      const a = {
        ...fakeAgent(`a${++counter}`, input.handle, input.name, 'agent'),
        ...input,
      };
      team.push(a as AgentDTO);
      return a as AgentDTO;
    },
    updateAgent: async (_o, id, input) => {
      const i = team.findIndex((a) => a.id === id);
      const prev = team[i];
      if (!prev) throw new ApiError(404);
      const next = { ...prev, ...input } as AgentDTO;
      team[i] = next;
      return next;
    },
    deleteAgent: async (_o, id) => {
      const a = team.find((x) => x.id === id);
      if (a?.role === 'workspace_bot') throw new ApiError(409, 'workspace_bot');
      team.splice(
        team.findIndex((x) => x.id === id),
        1,
      );
    },
    createChannel: async (_o, input) => {
      const c = {
        ...fakeChannel(`c${++counter}`, input.name),
        topic: input.topic ?? '',
      };
      chans.push(c);
      return c;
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
        { id: 'a2', name: 'Bolt', handle: 'bolt', avatar: null },
      ],
    }),
    messages: async (_o, channelId, opts) =>
      opts?.before
        ? { messages: [], runs: [] }
        : {
            messages: [...seed, ...posted].map((m) => ({ ...m, channelId })),
            runs: [...runs.values()].filter(
              (r) => r.channelId === channelId && !doneRuns.has(r.id),
            ),
            steps,
            approvals: [...approvals.values()],
            questions: [...questions.values()],
          },
    tasks: async () => [],
    task: async () => {
      throw new ApiError(404);
    },
    createTask: async () => {
      throw new ApiError(400, 'invalid_body');
    },
    commentTask: async () => {
      throw new ApiError(409, 'task_closed');
    },
    cancelTask: async () => {
      throw new ApiError(409, 'task_closed');
    },
    updateTask: async () => {
      throw new ApiError(409, 'task_closed');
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
