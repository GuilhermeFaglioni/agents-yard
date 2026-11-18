import { describe, expect, it } from 'bun:test';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, StepDTO } from './types';

const agents = [{ id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null }];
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
const run: RunDTO = {
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status: 'done',
  errorCode: null,
  reason: 'task',
  taskId: 't1',
};
const agentMsg = (id: string, at: number, over: Partial<MessageDTO> = {}) =>
  ({
    ...base,
    id,
    createdAt: t(at),
    body: id,
    runId: 'r1',
    author: {
      kind: 'agent',
      id: 'a1',
      name: 'Yardie',
      handle: 'yardie',
      avatar: null,
    },
    ...over,
  }) as MessageDTO;

describe('fix-web 6.05: sentByTask', () => {
  it('mensagem com runId + sentByTask é linha própria, com o selo, na posição cronológica', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        { ...base, id: 'm0', createdAt: t(0) },
        agentMsg('via', 5, { sentByTask: { id: 't1', title: 'Deploy' } }),
        { ...base, id: 'm9', createdAt: t(9), body: 'depois' },
      ],
      runs: [run],
    });
    const rows = buildRows(s, agents, 'pt-BR');
    const keys = rows.map((r) => r.key);
    expect(keys).toEqual(['m0', 'via', 'm9']);
    expect(rows[1]?.message.sentByTask).toEqual({ id: 't1', title: 'Deploy' });
  });
});

describe('fix-web 6.05: falha de send_message visível', () => {
  const step = (kind: StepDTO['kind'], ok: boolean | null): StepDTO => ({
    runId: 'r1',
    channelId: 'c1',
    seq: kind === 'tool_call' ? 1 : 2,
    kind,
    toolUseId: 'tu1',
    name: 'mcp__yard__send_message',
    summary: kind === 'tool_result' ? 'destino inválido' : 'send_message',
    ok,
    createdAt: t(3),
  });
  const stepsFor = (list: StepDTO[]) => {
    let s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [base, agentMsg('a', 8)],
      runs: [{ ...run, reason: 'message' }],
    });
    for (const step of list)
      s = channelReducer(s, {
        type: 'event',
        event: { type: 'run.step', step },
      });
    return buildRows(s, agents, 'pt-BR').flatMap((r) =>
      r.parts.flatMap((p) => (p.kind === 'steps' ? p.steps : [])),
    );
  };
  it('sucesso: oculto', () => {
    expect(
      stepsFor([step('tool_call', null), step('tool_result', true)]),
    ).toEqual([]);
  });
  it('falha (ok:false): mostra o passo com o erro', () => {
    const shown = stepsFor([
      step('tool_call', null),
      step('tool_result', false),
    ]);
    expect(shown.some((x) => x.summary === 'destino inválido')).toBe(true);
  });
});
