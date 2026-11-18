import { describe, expect, it } from 'bun:test';
import { taskFixture } from '../tasks/fixtures';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO } from './types';

const agents = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Revisor', handle: 'revisor', avatar: null },
];
const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const base: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: t(0),
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const anchor: MessageDTO = {
  ...base,
  id: 'm2',
  body: 'Tarefa: x',
  createdAt: t(1),
  author: { kind: 'system' },
  taskId: 't1',
};
const later: MessageDTO = {
  ...base,
  id: 'm9',
  body: 'depois',
  createdAt: t(50),
};
const run = (id: string, over: Partial<RunDTO> = {}): RunDTO => ({
  id,
  agentId: 'a2',
  channelId: 'c1',
  triggerMessageId: 'm2',
  status: 'done',
  errorCode: null,
  reason: 'task',
  taskId: 't1',
  ...over,
});
const text = (id: string, at: number, runId: string): MessageDTO => ({
  ...base,
  id,
  createdAt: t(at),
  runId,
  body: id,
  author: { kind: 'agent', id: 'a2', name: 'x', handle: 'x', avatar: null },
});
const keys = (s: ReturnType<typeof channelReducer>) =>
  buildRows(s, agents, 'pt-BR').map((r) => r.key);
const msgs = [
  base,
  anchor,
  text('m3', 10, 'r1'),
  text('m4', 20, 'r2'),
  text('m5', 30, 'r3'),
  later,
];

describe('fix-web 1: blocos da mesma âncora ordenam por tempo, não por inserção', () => {
  const expected = ['m1', 'm2', 'run:r1', 'run:r2', 'run:r3', 'm9'];
  it('recarga com runs fora de ordem', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: msgs,
      runs: [run('r3'), run('r1'), run('r2')],
    });
    expect(keys(s)).toEqual(expected);
  });
  it('ao vivo com run.updated fora de ordem', () => {
    let s = emptyChannelState;
    for (const m of [base, anchor, later])
      s = channelReducer(s, {
        type: 'event',
        event: { type: 'message.created', message: m },
      });
    for (const r of ['r3', 'r1', 'r2'])
      s = channelReducer(s, {
        type: 'event',
        event: { type: 'run.updated', run: run(r) },
      });
    for (const m of msgs.slice(2, 5))
      s = channelReducer(s, {
        type: 'event',
        event: { type: 'message.created', message: m },
      });
    expect(keys(s)).toEqual(expected);
  });
  it('run sem conteúdo ainda fica depois dos que já têm texto', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: msgs.filter((m) => m.id !== 'm5'),
      runs: [run('r3', { status: 'queued' }), run('r2'), run('r1')],
    });
    expect(keys(s)).toEqual(['m1', 'm2', 'run:r1', 'run:r2', 'run:r3', 'm9']);
  });
});

describe('fix-web 1: run de tarefa sem âncora carregada', () => {
  const orphan = (over: Partial<RunDTO> = {}) =>
    run('r1', { triggerMessageId: 'ausente', ...over });
  it('com conteúdo: posiciona pelo próprio tempo, nunca no topo', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [base, text('m3', 20, 'r1'), later],
      runs: [orphan()],
    });
    expect(keys(s)).toEqual(['m1', 'run:r1', 'm9']);
  });
  it('sem conteúdo: não renderiza até a âncora carregar', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [base, later],
      runs: [orphan({ status: 'queued' })],
    });
    expect(keys(s)).toEqual(['m1', 'm9']);
    const withAnchor = channelReducer(s, {
      type: 'event',
      event: { type: 'message.created', message: anchor },
    });
    expect(keys(withAnchor)).toContain('run:r1');
  });
});

describe('fix-web 2: âncora system não duplica', () => {
  it('a linha da âncora carrega o taskId (a UI renderiza só o cartão)', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'tasksLoaded',
      tasks: [taskFixture()],
    });
    const rows = buildRows(
      { ...s, messages: [{ ...anchor, status: 'sent' }] },
      agents,
      'pt-BR',
    );
    expect(rows[0]?.taskId).toBe('t1');
  });
});
