import { describe, expect, it } from 'bun:test';
import { channelReducer, emptyChannelState } from './reducer';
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
  channelId: 'c1',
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
    expect(Object.values(s.runs)[0]?.delta).toBe('Olá');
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
    expect(s.flash.r1).toBe('done');
    s = channelReducer(s, { type: 'clearFlash', runId: 'r1' });
    expect(s.flash.r1).toBeUndefined();
    expect(s.runs.r1?.status).toBe('done');
  });

  it('A3: failed com stale → indicador em erro com o texto mapeado', () => {
    const s = channelReducer(
      emptyChannelState,
      ev({ type: 'run.updated', run: run('failed', 'stale') }),
    );
    const [ind] = Object.values(s.runs);
    expect(ind?.status).toBe('failed');
    expect(ind?.errorCode).toBe('stale');
    expect(runErrorText('stale', 'pt-BR')).toBe(
      'A execução parou de responder.',
    );
    expect(runErrorText('stale', 'en-US')).toBe('The run stopped responding.');
  });

  it('A1 (passo 12 · 20): falha budget_exceeded tem texto próprio', () => {
    expect(runErrorText('budget_exceeded', 'pt-BR')).toBe(
      'O orçamento do agente estourou e ele foi pausado.',
    );
    expect(runErrorText('budget_exceeded', 'en-US')).toBe(
      "The agent's budget ran out and it was paused.",
    );
  });
});

describe('redutor: canal e monotonia (achados da revisão)', () => {
  const run = (status: RunDTO['status']): RunDTO => ({
    id: 'r1',
    agentId: 'a1',
    channelId: 'c1',
    triggerMessageId: 'msg-1',
    status,
    errorCode: null,
  });
  const ev = (event: ServerEvent) => ({ type: 'event' as const, event });
  const delta = (text: string): ServerEvent => ({
    type: 'run.delta',
    runId: 'r1',
    channelId: 'c1',
    text,
  });

  it('R-reconexão: run que terminou desconectado não fica preso quando o loaded traz a resposta', () => {
    let s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [msg()],
      runs: [run('running')],
    });
    s = channelReducer(s, ev(delta('parcial')));
    // Reconexão: o GET não devolve mais o run (done não volta, §7), mas traz a resposta.
    s = channelReducer(s, {
      type: 'loaded',
      messages: [
        msg(),
        msg({
          id: 'msg-2',
          clientId: null,
          runId: 'r1',
          createdAt: '2026-01-01T10:00:05.000Z',
          author: {
            kind: 'agent',
            id: 'a1',
            name: 'Yardie',
            handle: 'yardie',
            avatar: null,
          },
        }),
      ],
      runs: [],
    });
    expect(s.runs.r1?.status).toBe('done');
  });

  it('R-canal: a mensagem otimista leva o channelId real', () => {
    const s = channelReducer(emptyChannelState, optimistic);
    expect(s.messages[0]?.channelId).toBe('c1');
  });

  it('R-status: terminal nunca volta, nem por posted nem por loaded atrasados', () => {
    let s = channelReducer(
      emptyChannelState,
      ev({ type: 'run.updated', run: run('done') }),
    );
    s = channelReducer(s, {
      type: 'posted',
      message: msg(),
      runs: [run('queued')],
    });
    expect(s.runs.r1?.status).toBe('done');
    s = channelReducer(s, {
      type: 'loaded',
      messages: [],
      runs: [run('running')],
    });
    expect(s.runs.r1?.status).toBe('done');
    s = channelReducer(s, ev({ type: 'run.updated', run: run('failed') }));
    expect(s.runs.r1?.status).toBe('done');
  });

  it('R-status: posted/loaded atrasados não regridem running para queued', () => {
    let s = channelReducer(
      emptyChannelState,
      ev({ type: 'run.updated', run: run('running') }),
    );
    s = channelReducer(s, {
      type: 'posted',
      message: msg(),
      runs: [run('queued')],
    });
    expect(s.runs.r1?.status).toBe('running');
    s = channelReducer(s, {
      type: 'loaded',
      messages: [],
      runs: [run('queued')],
    });
    expect(s.runs.r1?.status).toBe('running');
  });

  it('R-status: running → queued por run.updated (retentativa) é aceito e limpa o delta', () => {
    let s = channelReducer(
      emptyChannelState,
      ev({ type: 'run.updated', run: run('running') }),
    );
    s = channelReducer(s, ev(delta('abc')));
    s = channelReducer(s, ev({ type: 'run.updated', run: run('queued') }));
    expect(s.runs.r1?.status).toBe('queued');
    expect(s.runs.r1?.delta).toBe('');
  });

  it('R-delta: delta antes do run é guardado e aplicado quando o run aparece', () => {
    let s = channelReducer(emptyChannelState, ev(delta('Ol')));
    s = channelReducer(s, ev(delta('á')));
    expect(Object.values(s.runs)).toHaveLength(0);
    s = channelReducer(s, ev({ type: 'run.updated', run: run('running') }));
    expect(s.runs.r1?.delta).toBe('Olá');
    const t = channelReducer(emptyChannelState, ev(delta('x')));
    const u = channelReducer(t, {
      type: 'posted',
      message: msg(),
      runs: [run('running')],
    });
    expect(u.runs.r1?.delta).toBe('x');
  });

  it('R-loaded: reconexão mescla por id/clientId e mantém páginas antigas e eventos chegados durante o GET', () => {
    let s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        msg({
          id: 'msg-5',
          clientId: null,
          createdAt: '2026-01-01T10:05:00.000Z',
        }),
      ],
      runs: [],
    });
    s = channelReducer(s, {
      type: 'older',
      messages: [
        msg({
          id: 'msg-1',
          clientId: null,
          createdAt: '2026-01-01T09:00:00.000Z',
        }),
      ],
    });
    s = channelReducer(
      s,
      ev({
        type: 'message.created',
        message: msg({
          id: 'msg-7',
          clientId: null,
          createdAt: '2026-01-01T10:07:00.000Z',
        }),
      }),
    );
    s = channelReducer(s, {
      type: 'loaded',
      messages: [
        msg({
          id: 'msg-5',
          clientId: null,
          createdAt: '2026-01-01T10:05:00.000Z',
        }),
      ],
      runs: [],
    });
    expect(s.messages.map((m) => m.id)).toEqual(['msg-1', 'msg-5', 'msg-7']);
  });
});
