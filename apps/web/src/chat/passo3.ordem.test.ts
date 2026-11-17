import { describe, expect, it } from 'bun:test';
import type { ChannelAgent } from './api';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, ServerEvent, StepDTO } from './types';

const agents: ChannelAgent[] = [
  { id: 'a1', name: 'Chefe', handle: 'chefe', avatar: null },
  { id: 'a2', name: 'Rev', handle: 'revisor', avatar: null },
  { id: 'a3', name: 'Bolt', handle: 'bolt', avatar: null },
];
const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const agentAuthor = (id: string, handle: string) =>
  ({ kind: 'agent', id, name: handle, handle, avatar: null }) as const;
const msg = (
  id: string,
  at: number,
  runId: string | null,
  body: string,
  agent: [string, string] = ['a1', 'chefe'],
): MessageDTO => ({
  id,
  channelId: 'c1',
  body,
  hop: 0,
  createdAt: t(at),
  clientId: null,
  author: runId
    ? agentAuthor(...agent)
    : { kind: 'member', id: 'u1', name: 'Gui' },
  runId,
});
const run = (over: Partial<RunDTO>): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status: 'running',
  errorCode: null,
  reason: 'chief',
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
  createdAt: t(1),
  ...over,
});
const apply = (...events: ServerEvent[]) =>
  events.reduce(
    (s, event) => channelReducer(s, { type: 'event', event }),
    emptyChannelState,
  );
const keys = (s: ReturnType<typeof apply>) =>
  buildRows(s, agents, 'pt-BR').map((r) => r.key);

const child = (id: string, agentId: string): RunDTO =>
  run({ id, agentId, parentRunId: 'r1', reason: 'mention' });

const sequence = (opts: { withChildren: boolean }): ServerEvent[] => {
  const ev: ServerEvent[] = [
    { type: 'message.created', message: msg('m1', 0, null, 'revisem') },
    { type: 'run.updated', run: run({}) },
    {
      type: 'run.step',
      step: step({
        seq: 1,
        kind: 'delegate',
        toolUseId: null,
        name: null,
        agent: 'revisor',
        childRunId: 'c-a',
        createdAt: t(2),
      }),
    },
    {
      type: 'message.created',
      message: msg('m2', 3, 'r1', 'Pedi ao @revisor'),
    },
    { type: 'run.updated', run: run({ status: 'waiting_agents' }) },
  ];
  if (opts.withChildren)
    ev.push(
      { type: 'run.updated', run: child('c-a', 'a2') },
      { type: 'run.updated', run: child('c-b', 'a3') },
      {
        type: 'message.created',
        message: msg('m3', 5, 'c-a', 'ok A', ['a2', 'revisor']),
      },
      { type: 'run.updated', run: { ...child('c-a', 'a2'), status: 'done' } },
      {
        type: 'message.created',
        message: msg('m4', 6, 'c-b', 'ok B', ['a3', 'bolt']),
      },
      { type: 'run.updated', run: { ...child('c-b', 'a3'), status: 'done' } },
    );
  ev.push(
    { type: 'run.updated', run: run({ status: 'running' }) },
    {
      type: 'run.step',
      step: step({ seq: 2, toolUseId: 't9', createdAt: t(8) }),
    },
  );
  return ev;
};

describe('ordem: continuação da mãe depois das filhas', () => {
  it('ao vivo, com 2 filhas: mãe(turno 1) → filhas → continuação', () => {
    const s = apply(...sequence({ withChildren: true }), {
      type: 'run.delta',
      runId: 'r1',
      channelId: 'c1',
      text: 'consolidando',
    });
    expect(keys(s)).toEqual([
      'm1',
      'run:r1',
      'run:c-a',
      'run:c-b',
      'run:r1:cont',
    ]);
    const rows = buildRows(s, agents, 'pt-BR');
    const [, head, , , cont] = rows;
    expect(
      head?.parts.some(
        (p) => p.kind === 'steps' && p.steps.some((x) => x.seq === 2),
      ),
    ).toBe(false);
    expect(head?.live).toBe(false);
    expect(head?.badge).toEqual({ kind: 'chief' });
    expect(cont?.badge).toBeUndefined();
    expect(cont?.live).toBe(true);
    expect(cont?.avatarState).toBe('typing');
    expect(cont?.parts.map((p) => p.kind)).toEqual(['steps', 'text']);
  });

  it('final: texto consolidado fica na continuação, após as filhas', () => {
    const s = apply(
      ...sequence({ withChildren: true }),
      { type: 'message.created', message: msg('m5', 9, 'r1', 'Resumo final') },
      { type: 'run.updated', run: run({ status: 'done' }) },
    );
    expect(keys(s)).toEqual([
      'm1',
      'run:r1',
      'run:c-a',
      'run:c-b',
      'run:r1:cont',
    ]);
    const cont = buildRows(s, agents, 'pt-BR')[4];
    expect(cont?.parts.at(-1)).toMatchObject({
      kind: 'text',
      body: 'Resumo final',
    });
  });

  it('retomou e ainda sem saída: continuação mostra o estado ao vivo', () => {
    const ev = sequence({ withChildren: true }).slice(0, -1);
    const s = apply(...ev);
    expect(keys(s).at(-1)).toBe('run:r1:cont');
  });

  it('recarga (loaded) com 2 filhas: mesma ordem', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        msg('m1', 0, null, 'revisem'),
        msg('m2', 3, 'r1', 'Pedi ao @revisor'),
        msg('m3', 5, 'c-a', 'ok A', ['a2', 'revisor']),
        msg('m4', 6, 'c-b', 'ok B', ['a3', 'bolt']),
        msg('m5', 9, 'r1', 'Resumo final'),
      ],
      runs: [
        run({ status: 'done' }),
        { ...child('c-a', 'a2'), status: 'done' },
        { ...child('c-b', 'a3'), status: 'done' },
      ],
      steps: [
        step({
          seq: 1,
          kind: 'delegate',
          toolUseId: null,
          name: null,
          agent: 'revisor',
          childRunId: 'c-a',
          createdAt: t(2),
        }),
        step({ seq: 2, toolUseId: 't9', createdAt: t(8) }),
      ],
    });
    expect(keys(s)).toEqual([
      'm1',
      'run:r1',
      'run:c-a',
      'run:c-b',
      'run:r1:cont',
    ]);
    const [, head, , , cont] = buildRows(s, agents, 'pt-BR');
    expect(head?.parts.at(-1)).toMatchObject({
      kind: 'text',
      body: 'Pedi ao @revisor',
    });
    expect(cont?.parts.map((p) => p.kind)).toEqual(['steps', 'text']);
  });

  it('sem filhas visíveis: continuação logo após o bloco original', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        msg('m1', 0, null, 'revisem'),
        msg('m2', 3, 'r1', 'Pedi ao @revisor'),
        msg('m5', 9, 'r1', 'Resumo final'),
      ],
      runs: [run({ status: 'done' })],
      steps: [
        step({
          seq: 1,
          kind: 'delegate',
          toolUseId: null,
          name: null,
          agent: 'revisor',
          childRunId: 'c-a',
          createdAt: t(2),
        }),
        step({ seq: 2, toolUseId: 't9', createdAt: t(8) }),
      ],
    });
    expect(keys(s)).toEqual(['m1', 'run:r1', 'run:r1:cont']);
  });

  it('sem delegação: bloco único como antes', () => {
    const s = apply(
      { type: 'message.created', message: msg('m1', 0, null, 'oi') },
      { type: 'run.updated', run: run({}) },
      { type: 'run.step', step: step({}) },
      { type: 'message.created', message: msg('m2', 3, 'r1', 'feito') },
      { type: 'run.updated', run: run({ status: 'done' }) },
    );
    expect(keys(s)).toEqual(['m1', 'run:r1']);
  });
});
