import { describe, expect, it } from 'bun:test';
import {
  type ChannelState,
  channelReducer,
  emptyChannelState,
} from './reducer';
import { agentStateFor } from './runState';
import type {
  ApprovalDTO,
  MessageDTO,
  QuestionDTO,
  RunDTO,
  ServerEvent,
  StepDTO,
} from './types';

const run = (status: RunDTO['status']): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status,
  errorCode: null,
});
const step = (seq: number, over: Partial<StepDTO> = {}): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq,
  kind: 'tool_call',
  toolUseId: null,
  name: 'Bash',
  summary: `Bash: ls ${seq}`,
  ok: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});
const approval = (status: ApprovalDTO['status']): ApprovalDTO => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  title: 'Publicar ramo',
  detail: 'git push',
  status,
  decidedBy: null,
  expiresAt: '2026-01-02T10:00:00.000Z',
  createdAt: '2026-01-01T10:00:00.000Z',
});
const question = (status: QuestionDTO['status']): QuestionDTO => ({
  id: 'q1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  question: 'Qual ramo?',
  options: ['main', 'dev'],
  status,
  answer: null,
  answeredBy: null,
  createdAt: '2026-01-01T10:00:00.000Z',
});
const msg = (over: Partial<MessageDTO> = {}): MessageDTO => ({
  id: 'm2',
  channelId: 'c1',
  body: 'texto',
  hop: 1,
  createdAt: '2026-01-01T10:00:05.000Z',
  clientId: null,
  author: { kind: 'agent', id: 'a1', name: 'Y', handle: 'y', avatar: null },
  runId: 'r1',
  ...over,
});
const apply = (s: ChannelState, ...events: ServerEvent[]) =>
  events.reduce(
    (acc, event) => channelReducer(acc, { type: 'event', event }),
    s,
  );

describe('passo 2: redutor', () => {
  it('A1: run.step em sequência acumula sem duplicar (runId+seq)', () => {
    const s = apply(
      emptyChannelState,
      { type: 'run.step', step: step(2) },
      { type: 'run.step', step: step(1) },
      { type: 'run.step', step: step(2, { summary: 'dup' }) },
    );
    expect(s.steps.r1?.map((x) => x.seq)).toEqual([1, 2]);
  });

  it('A1: loaded mescla steps com os ao vivo', () => {
    let s = apply(emptyChannelState, { type: 'run.step', step: step(3) });
    s = channelReducer(s, {
      type: 'loaded',
      messages: [],
      runs: [],
      steps: [step(1), step(2), step(3)],
      approvals: [],
      questions: [],
    });
    expect(s.steps.r1?.map((x) => x.seq)).toEqual([1, 2, 3]);
  });

  it('A2: approval.updated é monotônico (pending < resolvido)', () => {
    let s = apply(emptyChannelState, {
      type: 'approval.updated',
      approval: approval('approved'),
    });
    s = apply(s, { type: 'approval.updated', approval: approval('pending') });
    expect(s.approvals.ap1?.status).toBe('approved');
    s = apply(s, { type: 'approval.updated', approval: approval('denied') });
    expect(s.approvals.ap1?.status).toBe('approved');
    const p = apply(emptyChannelState, {
      type: 'approval.updated',
      approval: approval('pending'),
    });
    expect(
      apply(p, { type: 'approval.updated', approval: approval('expired') })
        .approvals.ap1?.status,
    ).toBe('expired');
  });

  it('A2: question.updated é monotônico', () => {
    let s = apply(emptyChannelState, {
      type: 'question.updated',
      question: question('answered'),
    });
    s = apply(s, { type: 'question.updated', question: question('pending') });
    expect(s.questions.q1?.status).toBe('answered');
  });

  it('A3: running → waiting_approval → queued → running → done é aceito', () => {
    const statuses: RunDTO['status'][] = [
      'running',
      'waiting_approval',
      'queued',
      'running',
      'done',
    ];
    let s = emptyChannelState;
    for (const st of statuses) {
      s = apply(s, { type: 'run.updated', run: run(st) });
      expect(s.runs.r1?.status).toBe(st);
    }
  });

  it('A3: waiting_approval → waiting_input (rebaixa) é aceito', () => {
    const s = apply(
      emptyChannelState,
      { type: 'run.updated', run: run('waiting_approval') },
      { type: 'run.updated', run: run('waiting_input') },
    );
    expect(s.runs.r1?.status).toBe('waiting_input');
  });

  it('A3: loaded com mensagem do runId e status waiting_input mantém waiting_input', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [msg()],
      runs: [run('waiting_input')],
    });
    expect(s.runs.r1?.status).toBe('waiting_input');
  });

  it('A3: mensagem do agente com runId limpa o delta da execução ativa', () => {
    const s = apply(
      emptyChannelState,
      { type: 'run.updated', run: run('running') },
      { type: 'run.delta', runId: 'r1', channelId: 'c1', text: 'texto' },
      { type: 'message.created', message: msg() },
    );
    expect(s.runs.r1?.delta).toBe('');
  });

  it('A5: waiting_approval/waiting_input → waiting', () => {
    expect(agentStateFor('waiting_approval', false).state).toBe('waiting');
    expect(agentStateFor('waiting_input', true).state).toBe('waiting');
  });
});
