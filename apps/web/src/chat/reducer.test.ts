import { describe, expect, it } from 'bun:test';
import { channelReducer, emptyChannelState, indicators } from './reducer';
import { runErrorText } from './runState';
import type { MessageDTO, RunDTO, ServerEvent } from './types';

const me = { kind: 'member', id: 'm1', name: 'Ana' } as const;
const msg = (over: Partial<MessageDTO> = {}): MessageDTO => ({
  id: 'msg-1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: 'cid-1',
  author: me,
  runId: null,
  ...over,
});
const optimistic = {
  type: 'optimistic' as const,
  clientId: 'cid-1',
  body: 'oi',
  author: me,
  createdAt: '2026-01-01T10:00:00.000Z',
};

describe('redutor do canal', () => {
  it('A1: otimista e depois message.created (WS antes do POST) → uma mensagem só', () => {
    let s = channelReducer(emptyChannelState, optimistic);
    s = channelReducer(s, {
      type: 'event',
      event: { type: 'message.created', message: msg() },
    });
    s = channelReducer(s, { type: 'posted', message: msg(), runs: [] });
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]?.id).toBe('msg-1');
    expect(s.messages[0]?.status).toBe('sent');
  });

  it('A1: otimista, resposta do POST e depois message.created → uma mensagem só', () => {
    let s = channelReducer(emptyChannelState, optimistic);
    s = channelReducer(s, { type: 'posted', message: msg(), runs: [] });
    s = channelReducer(s, {
      type: 'event',
      event: { type: 'message.created', message: msg() },
    });
    expect(s.messages).toHaveLength(1);
  });

  it('A1: falha do envio marca a mensagem e tentar de novo reaproveita o clientId', () => {
    let s = channelReducer(emptyChannelState, optimistic);
    s = channelReducer(s, { type: 'sendFailed', clientId: 'cid-1' });
    expect(s.messages[0]?.status).toBe('failed');
    s = channelReducer(s, { type: 'retry', clientId: 'cid-1' });
    expect(s.messages[0]?.status).toBe('sending');
    expect(s.messages[0]?.clientId).toBe('cid-1');
  });
});

describe('indicadores de execução', () => {
  const run = (
    status: RunDTO['status'],
    errorCode: RunDTO['errorCode'] = null,
  ): RunDTO => ({
    id: 'r1',
    agentId: 'a1',
    channelId: 'c1',
    triggerMessageId: 'msg-1',
    status,
    errorCode,
  });
  const ev = (event: ServerEvent) => ({ type: 'event' as const, event });

  it('A2: running → deltas → mensagem do agente → done: uma mensagem e nenhum indicador após o tempo de done', () => {
    let s = channelReducer(
      emptyChannelState,
      ev({ type: 'run.updated', run: run('running') }),
    );
    s = channelReducer(
      s,
      ev({ type: 'run.delta', runId: 'r1', channelId: 'c1', text: 'Ol' }),
    );
    s = channelReducer(
      s,
      ev({ type: 'run.delta', runId: 'r1', channelId: 'c1', text: 'á' }),
    );
    expect(indicators(s)[0]?.delta).toBe('Olá');
    s = channelReducer(
      s,
      ev({
        type: 'message.created',
        message: msg({
          id: 'msg-2',
          clientId: null,
          runId: 'r1',
          body: 'Olá',
          author: {
            kind: 'agent',
            id: 'a1',
            name: 'Yardie',
            handle: 'yardie',
            avatar: null,
          },
        }),
      }),
    );
    s = channelReducer(s, ev({ type: 'run.updated', run: run('done') }));
    expect(s.messages.filter((m) => m.author.kind === 'agent')).toHaveLength(1);
    s = channelReducer(s, { type: 'expireRun', runId: 'r1' });
    expect(indicators(s)).toHaveLength(0);
  });

  it('A3: failed com stale → indicador em erro com o texto mapeado', () => {
    const s = channelReducer(
      emptyChannelState,
      ev({ type: 'run.updated', run: run('failed', 'stale') }),
    );
    const [ind] = indicators(s);
    expect(ind?.status).toBe('failed');
    expect(ind?.errorCode).toBe('stale');
    expect(runErrorText('stale', 'pt-BR')).toBe(
      'A execução parou de responder.',
    );
    expect(runErrorText('stale', 'en-US')).toBe('The run stopped responding.');
  });
});
