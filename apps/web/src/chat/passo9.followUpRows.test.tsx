import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { MessageList } from '../components/MessageList';
import { Harness, T } from '../testShell';
import { taskFixture } from '../tasks/fixtures';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type {
  ApprovalDTO,
  FollowUpMode,
  MessageDTO,
  QuestionDTO,
  RunDTO,
  StepDTO,
} from './types';

const agents = [{ id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null }];
const at = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const base: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'faça a tarefa',
  hop: 0,
  createdAt: at(0),
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const agentMsg = (id: string, s: number): MessageDTO => ({
  ...base,
  id,
  body: id,
  createdAt: at(s),
  runId: 'r1',
  taskId: 't1',
  author: {
    kind: 'agent',
    id: 'a1',
    name: 'Yardie',
    handle: 'yardie',
    avatar: null,
  },
});
const run = (status: RunDTO['status'] = 'done'): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status,
  errorCode: null,
  reason: 'task',
  taskId: 't1',
});
const step = (seq: number): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq,
  kind: 'tool_call',
  toolUseId: `tu${seq}`,
  name: 'Read',
  summary: `leu ${seq}`,
  ok: null,
  createdAt: at(seq),
});
const approval: ApprovalDTO = {
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  title: 'Executar',
  detail: 'ls',
  status: 'pending',
  decidedBy: null,
  expiresAt: at(59),
  createdAt: at(4),
};
const question: QuestionDTO = {
  id: 'q1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  question: 'Qual?',
  options: [],
  status: 'pending',
  answer: null,
  answeredBy: null,
  createdAt: at(5),
};
const checkup: MessageDTO = {
  ...base,
  id: 'ck1',
  body: 'Check-up: 3 ferramentas',
  createdAt: at(7),
  author: { kind: 'system' },
  metadata: { checkup: true },
  taskId: 't1',
};
const state = (
  mode: FollowUpMode | undefined,
  status: RunDTO['status'] = 'done',
) => {
  let s = channelReducer(emptyChannelState, {
    type: 'tasksLoaded',
    tasks: [taskFixture(mode ? { followUp: mode } : {})],
  });
  s = channelReducer(s, {
    type: 'loaded',
    messages: [base, agentMsg('parcial', 3), agentMsg('final', 8), checkup],
    runs: [run(status)],
    steps: [step(1), step(2)],
    approvals: [approval],
    questions: [question],
  });
  return s;
};
const runRow = (mode: FollowUpMode | undefined, status?: RunDTO['status']) =>
  buildRows(state(mode, status), agents, 'pt-BR').find((r) => r.runId === 'r1');
const kinds = (r: ReturnType<typeof runRow>) => r?.parts.map((p) => p.kind);
const texts = (r: ReturnType<typeof runRow>) =>
  r?.parts.flatMap((p) => (p.kind === 'text' ? [p.id] : []));

describe('passo 9 fix-web H1 · acompanhamento no canal (buildRows)', () => {
  it('ao vivo (ou sem campo): passos e mensagens do agente inteiros', () => {
    for (const mode of ['live', undefined] as const) {
      const r = runRow(mode);
      expect(kinds(r)).toContain('steps');
      expect(texts(r)).toEqual(['parcial', 'final']);
      expect(r?.silent).toBeFalsy();
    }
  });

  it('só resultado: sem passos nem mensagens intermediárias; resultado final, aprovação e pergunta ficam', () => {
    const r = runRow('result_only');
    expect(kinds(r)).not.toContain('steps');
    expect(texts(r)).toEqual(['final']);
    expect(kinds(r)).toContain('approval');
    expect(kinds(r)).toContain('question');
    expect(r?.silent).toBe(true);
  });

  it('check-ups: mesmo filtro nos passos e mensagens do agente da execução', () => {
    const r = runRow('checkups');
    expect(kinds(r)).not.toContain('steps');
    expect(texts(r)).toEqual(['final']);
    expect(kinds(r)).toContain('approval');
    expect(kinds(r)).toContain('question');
    expect(r?.silent).toBe(true);
  });

  it('execução ainda ativa: nenhuma mensagem do agente aparece (nada é final)', () => {
    for (const mode of ['checkups', 'result_only'] as const) {
      const r = runRow(mode, 'running');
      expect(texts(r)).toEqual([]);
      expect(kinds(r)).not.toContain('steps');
      expect(kinds(r)).toContain('approval');
    }
  });

  it('execução que falhou mantém o erro visível', () => {
    const r = runRow('result_only', 'failed');
    expect(r?.errorText).toBeTruthy();
  });

  it('check-up (sistema + metadata.checkup) só aparece no modo check-ups', () => {
    const ids = (mode: FollowUpMode) =>
      buildRows(state(mode), agents, 'pt-BR').map((r) => r.message.id);
    expect(ids('checkups')).toContain('ck1');
    expect(ids('result_only')).not.toContain('ck1');
  });

  it('execução fora de tarefa não é filtrada', () => {
    let s = channelReducer(emptyChannelState, {
      type: 'tasksLoaded',
      tasks: [taskFixture({ followUp: 'result_only' })],
    });
    s = channelReducer(s, {
      type: 'loaded',
      messages: [base, { ...agentMsg('livre', 3), taskId: null }],
      runs: [{ ...run(), taskId: null, reason: 'mention' }],
      steps: [step(1)],
    });
    const r = buildRows(s, agents, 'pt-BR').find((x) => x.runId === 'r1');
    expect(kinds(r)).toContain('steps');
    expect(r?.silent).toBeFalsy();
  });
});

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

describe('passo 9 fix-web M3 · linha de acompanhamento silencioso no canal', () => {
  const mount = (mode: FollowUpMode, status?: RunDTO['status']) =>
    render(
      <Harness shell={false}>
        <MessageList
          state={state(mode, status)}
          agents={agents}
          lang="pt-BR"
          onRetry={() => {}}
          onNearTop={async () => false}
          onDecide={() => {}}
          onAnswer={() => {}}
        />
      </Harness>,
    );

  it('aparece nas execuções de tarefa filtradas (check-ups e só resultado)', () => {
    for (const mode of ['checkups', 'result_only'] as const) {
      mount(mode);
      expect(screen.getAllByText(T('followUpSilentLine'))).toHaveLength(1);
      cleanup();
    }
  });

  it('não aparece ao vivo', () => {
    mount('live');
    expect(screen.queryByText(T('followUpSilentLine'))).toBeNull();
  });

  it('aparece também enquanto a execução filtrada ainda trabalha', () => {
    mount('result_only', 'running');
    expect(screen.getAllByText(T('followUpSilentLine'))).toHaveLength(1);
  });
});
