import { describe, expect, it } from 'bun:test';
import type { ChannelAgent } from './api';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, ServerEvent, StepDTO } from './types';

const agents: ChannelAgent[] = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Bolt', handle: 'bolt', avatar: null },
  { id: 'a3', name: 'Rev', handle: 'revisor', avatar: null },
];
const person: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const run = (over: Partial<RunDTO>): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status: 'running',
  errorCode: null,
  ...over,
});
const step = (over: Partial<StepDTO>): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq: 1,
  kind: 'tool_call',
  toolUseId: 't1',
  name: 'Bash',
  summary: 'ls',
  ok: null,
  createdAt: '2026-01-01T10:00:01.000Z',
  ...over,
});
const apply = (...events: ServerEvent[]) =>
  events.reduce(
    (s, event) => channelReducer(s, { type: 'event', event }),
    emptyChannelState,
  );
const rows = (s: ReturnType<typeof apply>) => buildRows(s, agents, 'pt-BR');

describe('D4: silêncio invisível', () => {
  it('done só com passos de stay_silent não é exibido', () => {
    const s = apply(
      { type: 'message.created', message: person },
      { type: 'run.updated', run: run({ status: 'done' }) },
      { type: 'run.step', step: step({ name: 'mcp__yard__stay_silent' }) },
      {
        type: 'run.step',
        step: step({
          seq: 2,
          kind: 'tool_result',
          name: 'mcp__yard__stay_silent',
          ok: true,
        }),
      },
      { type: 'run.step', step: step({ seq: 3, kind: 'silent', name: null }) },
    );
    expect(rows(s).some((r) => r.runId === 'r1')).toBe(false);
  });
  it('passos stay_silent somem mas outros ficam', () => {
    const s = apply(
      { type: 'message.created', message: person },
      { type: 'run.updated', run: run({ status: 'running' }) },
      { type: 'run.step', step: step({ name: 'stay_silent', seq: 1 }) },
      { type: 'run.step', step: step({ seq: 2, toolUseId: 't2' }) },
    );
    const row = rows(s).find((r) => r.runId === 'r1');
    const all = row?.parts.flatMap((p) => (p.kind === 'steps' ? p.steps : []));
    expect(all?.map((x) => x.seq)).toEqual([2]);
  });
});

describe('D5: waiting_agents e delegação', () => {
  const base = [
    { type: 'message.created', message: person } as ServerEvent,
    {
      type: 'run.updated',
      run: run({ status: 'waiting_agents', reason: 'chief' }),
    } as ServerEvent,
    {
      type: 'run.updated',
      run: run({
        id: 'r2',
        agentId: 'a2',
        status: 'running',
        reason: 'handoff',
        parentRunId: 'r1',
        task: 'revise',
      }),
    } as ServerEvent,
    {
      type: 'run.updated',
      run: run({
        id: 'r3',
        agentId: 'a3',
        status: 'queued',
        reason: 'handoff',
        parentRunId: 'r1',
        task: 'teste',
      }),
    } as ServerEvent,
  ];
  it('avatar waiting e lista de filhas ativas', () => {
    const row = rows(apply(...base)).find((r) => r.runId === 'r1');
    expect(row?.avatarState).toBe('waiting');
    expect(row?.waitingFor).toEqual(['bolt', 'revisor']);
  });
  it('filha terminada sai da lista; sem filhas, some', () => {
    const s = apply(...base, {
      type: 'run.updated',
      run: run({ id: 'r2', agentId: 'a2', status: 'done', parentRunId: 'r1' }),
    });
    expect(rows(s).find((r) => r.runId === 'r1')?.waitingFor).toEqual([
      'revisor',
    ]);
    const r = rows(
      apply(...base, {
        type: 'run.updated',
        run: run({ status: 'running' }),
      }),
    ).find((x) => x.runId === 'r1');
    expect(r?.waitingFor).toBeUndefined();
  });
  it('selo "pedido por @mãe" com parentRunId', () => {
    const row = rows(apply(...base)).find((r) => r.runId === 'r2');
    expect(row?.badge).toEqual({ kind: 'requested', by: 'yardie' });
  });
  it('passo delegate vira linha "Delegou a @x: task"', () => {
    const s = apply(...base, {
      type: 'run.step',
      step: step({
        kind: 'delegate',
        name: null,
        toolUseId: null,
        agent: 'bolt',
        task: 'revise',
        summary: '',
      }),
    });
    const row = rows(s).find((r) => r.runId === 'r1');
    const st = row?.parts.flatMap((p) => (p.kind === 'steps' ? p.steps : []));
    expect(st?.[0]?.kind).toBe('delegate');
  });
});
