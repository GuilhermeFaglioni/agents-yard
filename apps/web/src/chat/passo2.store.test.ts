import { describe, expect, it } from 'bun:test';
import { ApiError, type ChatApi, type MessagesPage } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime, RealtimeHandlers } from './realtime';
import type { ApprovalDTO, QuestionDTO } from './types';

const me = { kind: 'member', id: 'm1', name: 'Ana' } as const;
const approval = (
  status: ApprovalDTO['status'],
  channelId = 'c1',
): ApprovalDTO => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId,
  title: 'Publicar',
  detail: 'git push',
  status,
  decidedBy: status === 'pending' ? null : { id: 'm2', name: 'Bia' },
  expiresAt: '2026-01-02T10:00:00.000Z',
  createdAt: '2026-01-01T10:00:00.000Z',
});
const question = (status: QuestionDTO['status']): QuestionDTO => ({
  id: 'q1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  question: 'Qual?',
  options: [],
  status,
  answer: status === 'answered' ? 'dev' : null,
  answeredBy: status === 'answered' ? { id: 'm2', name: 'Bia' } : null,
  createdAt: '2026-01-01T10:00:00.000Z',
});
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(overrides: Partial<ChatApi> = {}) {
  const handlers: RealtimeHandlers[] = [];
  const realtime: Realtime = {
    connect(_o, h) {
      handlers.push(h);
      return () => {};
    },
  };
  let loads = 0;
  let page: MessagesPage = { messages: [], runs: [] };
  const api = {
    messages: async () => {
      loads++;
      return page;
    },
    ...overrides,
  } as unknown as ChatApi;
  const store = createChannelStore({
    api,
    realtime,
    orgId: 'o1',
    channelId: 'c1',
    author: me,
  });
  store.start();
  return {
    store,
    handlers,
    loads: () => loads,
    setPage: (p: MessagesPage) => {
      page = p;
    },
  };
}

describe('passo 2: ações dos cartões na store', () => {
  it('A7: aprovar com sucesso atualiza o cartão', async () => {
    const t = setup({ decideApproval: async () => approval('approved') });
    await t.store.decideApproval('ap1', 'approve');
    expect(t.store.getState().approvals.ap1?.status).toBe('approved');
  });

  it('A7: 403 vira mensagem "forbidden" no cartão', async () => {
    const t = setup({
      decideApproval: async () => {
        throw new ApiError(403);
      },
    });
    await t.store.decideApproval('ap1', 'approve');
    expect(t.store.getState().cardErrors.ap1).toBe('forbidden');
  });

  it('A7: 409 recarrega e o cartão assume o estado real', async () => {
    const t = setup({
      decideApproval: async () => {
        throw new ApiError(409);
      },
    });
    await tick();
    const before = t.loads();
    t.setPage({
      messages: [],
      runs: [],
      approvals: [approval('denied')],
    });
    await t.store.decideApproval('ap1', 'approve');
    await tick();
    expect(t.loads()).toBe(before + 1);
    expect(t.store.getState().approvals.ap1?.status).toBe('denied');
  });

  it('passo 9: 409 rule_limit ao negar com regra vira erro no cartão, sem recarregar', async () => {
    const t = setup({
      decideApproval: async () => {
        throw new ApiError(409, 'rule_limit');
      },
    });
    await tick();
    const before = t.loads();
    await t.store.decideApproval('ap1', 'deny', { rememberRule: 'Regra' });
    await tick();
    expect(t.loads()).toBe(before);
    expect(t.store.getState().cardErrors.ap1).toBe('ruleLimit');
  });

  it('A7: responder pergunta (200 e 409) segue a mesma regra', async () => {
    const ok = setup({ answerQuestion: async () => question('answered') });
    await ok.store.answerQuestion('q1', 'dev');
    expect(ok.store.getState().questions.q1?.answer).toBe('dev');
    const conflict = setup({
      answerQuestion: async () => {
        throw new ApiError(409);
      },
    });
    conflict.setPage({
      messages: [],
      runs: [],
      questions: [question('answered')],
    });
    await conflict.store.answerQuestion('q1', 'x');
    await tick();
    expect(conflict.store.getState().questions.q1?.status).toBe('answered');
  });

  it('A1: eventos do canal chegam; de outro canal são ignorados; loaded carrega steps', async () => {
    const t = setup();
    t.handlers[0]?.onEvent({
      type: 'approval.updated',
      approval: approval('pending', 'c9'),
    });
    expect(t.store.getState().approvals.ap1).toBeUndefined();
    t.handlers[0]?.onEvent({
      type: 'approval.updated',
      approval: approval('pending'),
    });
    expect(t.store.getState().approvals.ap1?.status).toBe('pending');
    t.setPage({
      messages: [],
      runs: [],
      steps: [
        {
          runId: 'r1',
          channelId: 'c1',
          seq: 1,
          kind: 'tool_call',
          toolUseId: null,
          name: 'Bash',
          summary: 'Bash: ls',
          ok: null,
          createdAt: '2026-01-01T10:00:00.000Z',
        },
      ],
    });
    t.handlers[0]?.onOpen?.(true);
    await tick();
    expect(t.store.getState().steps.r1).toHaveLength(1);
  });
});
