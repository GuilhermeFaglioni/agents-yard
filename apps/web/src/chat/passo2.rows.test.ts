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
const run = (status: RunDTO['status']): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status,
  errorCode: null,
});
const agent = {
  kind: 'agent',
  id: 'a1',
  name: 'Yardie',
  handle: 'yardie',
  avatar: null,
} as const;
const trigger: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'faça isso',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const mid: MessageDTO = {
  ...trigger,
  id: 'm2',
  body: 'Preciso de aprovação.',
  hop: 1,
  createdAt: '2026-01-01T10:00:05.000Z',
  author: agent,
  runId: 'r1',
};
const last: MessageDTO = {
  ...mid,
  id: 'm3',
  body: 'Pronto.',
  createdAt: '2026-01-01T10:01:00.000Z',
};
const apply = (s: ChannelState, ...events: ServerEvent[]) =>
  events.reduce(
    (acc, event) => channelReducer(acc, { type: 'event', event }),
    s,
  );
const rows = (s: ChannelState) => buildRows(s, agents, 'pt-BR');
const base = apply(emptyChannelState, {
  type: 'message.created',
  message: trigger,
});
const uniq = (keys: string[]) => new Set(keys).size === keys.length;

describe('passo 2: linhas de uma execução pausada', () => {
  it('A4: pausou e retomou → linha da mensagem intermediária (m.id) + linha viva (run:id)', () => {
    const s = apply(
      base,
      { type: 'run.updated', run: run('running') },
      { type: 'message.created', message: mid },
      { type: 'run.updated', run: run('waiting_approval') },
      { type: 'run.updated', run: run('queued') },
      { type: 'run.updated', run: run('running') },
    );
    const r = rows(s);
    expect(r.map((x) => x.key)).toEqual(['m1', 'm2', 'run:r1']);
    expect(r[1]?.live).toBe(false);
    expect(r[2]?.live).toBe(true);
  });

  it('A4: pausada (waiting_*) mostra linha viva waiting depois da mensagem', () => {
    const s = apply(
      base,
      { type: 'message.created', message: mid },
      { type: 'run.updated', run: run('waiting_input') },
    );
    const r = rows(s);
    expect(r.map((x) => x.key)).toEqual(['m1', 'm2', 'run:r1']);
    expect(r[2]?.avatarState).toBe('waiting');
    expect(r[2]?.statusKey).toBe('agentWaiting');
  });

  it('A4: ao done com 2ª mensagem → m.id da 1ª e run:id na 2ª; keys únicas sempre', () => {
    let s = apply(
      base,
      { type: 'run.updated', run: run('running') },
      { type: 'message.created', message: mid },
      { type: 'run.updated', run: run('waiting_approval') },
    );
    expect(uniq(rows(s).map((x) => x.key))).toBe(true);
    s = apply(
      s,
      { type: 'run.updated', run: run('queued') },
      { type: 'run.updated', run: run('running') },
      { type: 'message.created', message: last },
      { type: 'run.updated', run: run('done') },
    );
    const r = rows(s);
    expect(r.map((x) => x.key)).toEqual(['m1', 'm2', 'run:r1']);
    expect(r[2]?.message.id).toBe('m3');
    expect(r[2]?.avatarState).toBe('done');
    expect(r[1]?.avatarState).toBe('idle');
    expect(uniq(r.map((x) => x.key))).toBe(true);
  });

  it('A4: execução já expirada (sem RunView) mantém a última mensagem como run:id', () => {
    let s = apply(
      base,
      { type: 'message.created', message: mid },
      { type: 'message.created', message: last },
      { type: 'run.updated', run: run('done') },
    );
    s = channelReducer(s, { type: 'expireRun', runId: 'r1' });
    expect(rows(s).map((x) => x.key)).toEqual(['m1', 'm2', 'run:r1']);
  });

  it('R3: a linha da execução carrega passos, aprovações e perguntas', () => {
    const s = apply(
      base,
      { type: 'message.created', message: mid },
      { type: 'run.updated', run: run('waiting_approval') },
      {
        type: 'run.step',
        step: {
          runId: 'r1',
          channelId: 'c1',
          seq: 1,
          kind: 'tool_call',
          toolUseId: null,
          name: 'Write',
          summary: 'Write notas.md',
          ok: null,
          createdAt: mid.createdAt,
        },
      },
      {
        type: 'approval.updated',
        approval: {
          id: 'ap1',
          runId: 'r1',
          agentId: 'a1',
          channelId: 'c1',
          title: 't',
          detail: 'd',
          status: 'pending',
          decidedBy: null,
          expiresAt: mid.createdAt,
          createdAt: mid.createdAt,
        },
      },
    );
    const live = rows(s)[2];
    expect(live?.steps).toHaveLength(1);
    expect(live?.approvals).toHaveLength(1);
    expect(live?.questions).toHaveLength(0);
    expect(rows(s)[1]?.steps).toHaveLength(0);
  });
});
