import { describe, expect, it } from 'bun:test';
import { channelReducer, emptyChannelState } from './reducer';
import type { MessageDTO } from './types';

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
