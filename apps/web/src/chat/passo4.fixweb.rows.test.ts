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
