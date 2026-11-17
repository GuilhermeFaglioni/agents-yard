import { describe, expect, it } from 'bun:test';
import type { ChannelAgent } from './api';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, ServerEvent } from './types';

const agents: ChannelAgent[] = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Bolt', handle: 'bolt', avatar: null },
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
const fromYardie: MessageDTO = {
  ...person,
  id: 'm2',
  body: '@bolt revise',
  hop: 1,
  createdAt: '2026-01-01T10:00:10.000Z',
  author: {
    kind: 'agent',
    id: 'a1',
    name: 'Yardie',
    handle: 'yardie',
    avatar: null,
  },
  runId: 'r1',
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
const apply = (...events: ServerEvent[]) =>
  events.reduce(
    (s, event) => channelReducer(s, { type: 'event', event }),
    emptyChannelState,
  );

describe('A4: selos no bloco da execução', () => {
  it('chief → selo "chief"', () => {
    const s = apply(
      { type: 'message.created', message: person },
      { type: 'run.updated', run: run({ reason: 'chief' }) },
    );
    const row = buildRows(s, agents, 'pt-BR').find((r) => r.runId === 'r1');
    expect(row?.badge).toEqual({ kind: 'chief' });
  });

  it('handoff → "chamado por @x" com o handle do autor do gatilho', () => {
    const s = apply(
      { type: 'message.created', message: fromYardie },
      {
        type: 'run.updated',
        run: run({
          id: 'r2',
          agentId: 'a2',
          triggerMessageId: 'm2',
          reason: 'handoff',
        }),
      },
    );
    const row = buildRows(s, agents, 'pt-BR').find((r) => r.runId === 'r2');
    expect(row?.badge).toEqual({ kind: 'handoff', by: 'yardie' });
  });

  it('repasse aparece depois do bloco do agente que chamou', () => {
    const s = apply(
      { type: 'message.created', message: person },
      { type: 'message.created', message: fromYardie },
      { type: 'run.updated', run: run({ status: 'done' }) },
      {
        type: 'run.updated',
        run: run({
          id: 'r2',
          agentId: 'a2',
          triggerMessageId: 'm2',
          reason: 'handoff',
        }),
      },
    );
    expect(buildRows(s, agents, 'pt-BR').map((r) => r.key)).toEqual([
      'm1',
      'run:r1',
      'run:r2',
    ]);
  });

  it('mention ou sem reason → sem selo', () => {
    const s = apply(
      { type: 'message.created', message: person },
      { type: 'run.updated', run: run({ reason: 'mention' }) },
    );
    expect(
      buildRows(s, agents, 'pt-BR').find((r) => r.runId === 'r1')?.badge,
    ).toBeUndefined();
  });
});

describe('execução terminada sem conteúdo', () => {
  const rowsFor = (status: RunDTO['status']) =>
    buildRows(
      apply({
        type: 'run.updated',
        run: run({ id: 'r9', status, reason: 'chief' }),
      }),
      agents,
      'pt-BR',
    );
  it('done sem mensagem (stay_silent) não gera linha fantasma', () => {
    expect(rowsFor('done').some((r) => r.runId === 'r9')).toBe(false);
  });
  it('execução ativa continua aparecendo', () => {
    expect(rowsFor('running').some((r) => r.runId === 'r9')).toBe(true);
  });
  it('failed continua aparecendo (tem erro visível)', () => {
    expect(rowsFor('failed').some((r) => r.runId === 'r9')).toBe(true);
  });
});
