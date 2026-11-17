import { describe, expect, it } from 'bun:test';
import type { ChannelAgent } from './api';
import {
  type ChannelState,
  channelReducer,
  emptyChannelState,
} from './reducer';
import { buildRows, type ListRow } from './rows';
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

const kinds = (r?: ListRow) => r?.parts.map((p) => p.kind);

describe('passo 2: bloco de uma execução pausada', () => {
  it('pausou e retomou → UM bloco run:id logo abaixo do gatilho, ainda ativo', () => {
    const s = apply(
      base,
      { type: 'run.updated', run: run('running') },
      { type: 'message.created', message: mid },
      { type: 'run.updated', run: run('waiting_approval') },
      { type: 'run.updated', run: run('queued') },
      { type: 'run.updated', run: run('running') },
    );
    const r = rows(s);
    expect(r.map((x) => x.key)).toEqual(['m1', 'run:r1']);
    expect(r[1]?.live).toBe(true);
    expect(kinds(r[1])).toEqual(['text']);
  });

  it('pausada (waiting_*) mostra o bloco com avatar waiting', () => {
    const s = apply(
      base,
      { type: 'message.created', message: mid },
      { type: 'run.updated', run: run('waiting_input') },
    );
    const r = rows(s);
    expect(r.map((x) => x.key)).toEqual(['m1', 'run:r1']);
    expect(r[1]?.avatarState).toBe('waiting');
    expect(r[1]?.statusKey).toBe('agentWaiting');
  });

  it('ao done com 2ª mensagem → as duas ficam no bloco; keys únicas', () => {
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
    expect(r.map((x) => x.key)).toEqual(['m1', 'run:r1']);
    expect(r[1]?.message.body).toBe('Pronto.');
    expect(kinds(r[1])).toEqual(['text', 'text']);
    expect(uniq(r.map((x) => x.key))).toBe(true);
  });

  it('execução terminal sem efeito de 3 s mantém o bloco, idle', () => {
    const s = apply(
      base,
      { type: 'message.created', message: mid },
      { type: 'message.created', message: last },
      { type: 'run.updated', run: run('done') },
    );
    const clear = channelReducer(s, { type: 'clearFlash', runId: 'r1' });
    expect(rows(clear).map((x) => x.key)).toEqual(['m1', 'run:r1']);
    expect(rows(clear)[1]?.avatarState).toBe('idle');
  });

  it('o bloco carrega passos, aprovações e perguntas na ordem passos → cartões', () => {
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
          createdAt: trigger.createdAt,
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
    expect(rows(s)).toHaveLength(2);
    expect(kinds(rows(s)[1])).toEqual(['steps', 'text', 'approval']);
  });
});
