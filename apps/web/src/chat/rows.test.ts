import { describe, expect, it } from 'bun:test';
import type { ChannelAgent } from './api';
import {
  type ChannelState,
  channelReducer,
  emptyChannelState,
} from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, ServerEvent } from './types';

const agents: ChannelAgent[] = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
];
const run = (
  status: RunDTO['status'],
  errorCode: RunDTO['errorCode'] = null,
): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status,
  errorCode,
});
const trigger: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'oi @yardie',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const final: MessageDTO = {
  id: 'm2',
  channelId: 'c1',
  body: 'Olá!',
  hop: 1,
  createdAt: '2026-01-01T10:00:05.000Z',
  clientId: null,
  author: {
    kind: 'agent',
    id: 'a1',
    name: 'Yardie',
    handle: 'yardie',
    avatar: null,
  },
  runId: 'r1',
};
const ev = (event: ServerEvent) => ({ type: 'event' as const, event });
const apply = (s: ChannelState, ...events: ServerEvent[]) =>
  events.reduce((acc, e) => channelReducer(acc, ev(e)), s);
const base = apply(emptyChannelState, {
  type: 'message.created',
  message: trigger,
});
const rows = (s: ChannelState) => buildRows(s, agents, 'pt-BR');
const delta = (text: string): ServerEvent => ({
  type: 'run.delta',
  runId: 'r1',
  channelId: 'c1',
  text,
});

describe('A3b lista de linhas', () => {
  it('execução ativa vira UMA linha do agente com texto parcial e avatar typing', () => {
    const s = apply(
      base,
      { type: 'run.updated', run: run('running') },
      delta('Ol'),
      delta('á'),
    );
    const r = rows(s);
    expect(r).toHaveLength(2);
    expect(r[1]?.message.body).toBe('Olá');
    expect(r[1]?.message.author.kind).toBe('agent');
    expect(r[1]?.avatarState).toBe('typing');
  });

  it('message.created com o mesmo runId substitui a linha na mesma posição, sem duplicar', () => {
    const running = apply(
      base,
      { type: 'run.updated', run: run('running') },
      delta('Olá'),
    );
    const before = rows(running);
    const s = apply(running, { type: 'message.created', message: final });
    const after = rows(s);
    expect(after).toHaveLength(2);
    expect(after[1]?.message.id).toBe('m2');
    expect(after[1]?.key).toBe(before[1]?.key);
    expect(after.filter((x) => x.message.author.kind === 'agent')).toHaveLength(
      1,
    );
  });

  it('done: mensagem final com avatar done; depois de expirar, idle; sem linha "concluído"', () => {
    let s = apply(
      base,
      { type: 'run.updated', run: run('running') },
      { type: 'message.created', message: final },
      { type: 'run.updated', run: run('done') },
    );
    expect(rows(s)).toHaveLength(2);
    expect(rows(s)[1]?.avatarState).toBe('done');
    s = channelReducer(s, { type: 'expireRun', runId: 'r1' });
    expect(rows(s)).toHaveLength(2);
    expect(rows(s)[1]?.avatarState).toBe('idle');
  });

  it('failed mantém a linha com avatar blocked e erro legível no corpo', () => {
    const s = apply(base, { type: 'run.updated', run: run('failed', 'stale') });
    const r = rows(s);
    expect(r).toHaveLength(2);
    expect(r[1]?.avatarState).toBe('blocked');
    expect(r[1]?.message.body).toBe('A execução parou de responder.');
  });

  it('a linha em formação agrupa com a mensagem anterior do mesmo agente', () => {
    const s = apply(
      base,
      {
        type: 'message.created',
        message: {
          ...final,
          id: 'm0',
          runId: null,
          createdAt: '2026-01-01T10:00:01.000Z',
        },
      },
      { type: 'run.updated', run: run('running') },
      delta('x'),
    );
    const r = rows(s);
    expect(r.map((x) => x.message.id)).toHaveLength(3);
    expect(r[2]?.message.author).toEqual(r[1]?.message.author);
  });
});
