import { describe, expect, it } from 'bun:test';
import type { ChannelAgent } from './api';
import { groupRows } from './grouping';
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

  it('message.created com runId antes do fim é linha própria; no done vira a linha run:id (passo 2 R1)', () => {
    const running = apply(
      base,
      { type: 'run.updated', run: run('running') },
      delta('Olá'),
    );
    const s = apply(running, { type: 'message.created', message: final });
    expect(rows(s).map((x) => x.key)).toEqual(['m1', 'm2', 'run:r1']);
    const done = apply(s, { type: 'run.updated', run: run('done') });
    const after = rows(done);
    expect(after.map((x) => x.key)).toEqual(['m1', 'run:r1']);
    expect(after[1]?.message.id).toBe('m2');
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
    expect(r[1]?.errorText).toBe('A execução parou de responder.');
  });

  it('a linha em formação traz os campos da mensagem do agente (agrupamento em groupRows)', () => {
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

  it('failed com delta parcial mostra o parcial e o erro legível', () => {
    const s = apply(
      base,
      { type: 'run.updated', run: run('running') },
      delta('meio'),
      { type: 'run.updated', run: run('failed', 'timeout') },
    );
    const r = rows(s)[1];
    expect(r?.message.body).toBe('meio');
    expect(r?.errorText).toBe('A execução demorou demais.');
  });

  it('canceled tem texto explícito', () => {
    const s = apply(base, { type: 'run.updated', run: run('canceled') });
    expect(rows(s)[1]?.errorText).toBe('A execução foi cancelada.');
  });

  it('statusKey traduzível por estado do avatar', () => {
    const q = apply(base, { type: 'run.updated', run: run('queued') });
    expect(rows(q)[1]?.statusKey).toBe('queued');
    const t = apply(
      base,
      { type: 'run.updated', run: run('running') },
      delta('x'),
    );
    expect(rows(t)[1]?.statusKey).toBe('agentTyping');
    const r = apply(base, { type: 'run.updated', run: run('running') });
    expect(rows(r)[1]?.statusKey).toBe('agentRunning');
    const c = apply(base, { type: 'run.updated', run: run('canceled') });
    expect(rows(c)[1]?.statusKey).toBe('agentCanceled');
  });

  it('sem gatilho na página: horário determinístico (sem new Date)', () => {
    const orphan = apply(emptyChannelState, {
      type: 'run.updated',
      run: run('running'),
    });
    expect(rows(orphan)[0]?.message.createdAt).toBe('');
    const withLast = apply(
      emptyChannelState,
      {
        type: 'message.created',
        message: { ...trigger, id: 'm9' },
      },
      { type: 'run.updated', run: run('running') },
    );
    expect(rows(withLast)[1]?.message.createdAt).toBe(trigger.createdAt);
  });

  it('groupRows: key do grupo é a da linha (estável) e linha viva/estado não agrupa', () => {
    const before = apply(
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
    const g1 = groupRows(rows(before));
    expect(g1).toHaveLength(3);
    const after = apply(
      before,
      { type: 'message.created', message: final },
      { type: 'run.updated', run: run('done') },
    );
    const g2 = groupRows(rows(after));
    expect(g2.map((g) => g.key).sort()).toEqual(g1.map((g) => g.key).sort());
    expect(g2.map((g) => g.key)).toContain('run:r1');
  });
});
