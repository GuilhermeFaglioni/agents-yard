import { describe, expect, it } from 'bun:test';
import { taskFixture } from '../tasks/fixtures';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { ChannelDisplay, MessageDTO, RunDTO } from './types';

const at = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const member: MessageDTO['author'] = { kind: 'member', id: 'u1', name: 'Gui' };
const anchor: MessageDTO = {
  id: 'anc',
  channelId: 'c1',
  body: 'Tarefa: Bem vindo',
  hop: 0,
  createdAt: at(0),
  clientId: null,
  author: { kind: 'system' },
  runId: null,
  taskId: 't1',
} as MessageDTO;
const conclusion = (
  status: 'done' | 'blocked' | 'canceled',
  s = 5,
): MessageDTO => ({
  ...anchor,
  id: `fim-${status}`,
  body: `Tarefa ${status}: Bem vindo`,
  createdAt: at(s),
  taskRef: { id: 't1', status },
});
const agentMsg: MessageDTO = {
  ...anchor,
  id: 'fala',
  body: 'passo intermediário',
  createdAt: at(2),
  author: {
    kind: 'agent',
    id: 'a1',
    name: 'Yardie',
    handle: 'yardie',
    avatar: null,
  },
  runId: 'r1',
  taskId: 't1',
};
const run: RunDTO = {
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'anc',
  status: 'done',
  errorCode: null,
  reason: 'task',
  taskId: 't1',
};

const build = (
  mode: ChannelDisplay | undefined,
  msgs: MessageDTO[],
  status: 'in_progress' | 'done' | 'blocked' = 'in_progress',
) => {
  let s = channelReducer(emptyChannelState, {
    type: 'tasksLoaded',
    tasks: [
      taskFixture({
        id: 't1',
        status,
        ...(mode ? { channelDisplay: mode } : {}),
      }),
    ],
  });
  s = channelReducer(s, {
    type: 'loaded',
    messages: msgs,
    runs: [run],
    steps: [],
    approvals: [],
    questions: [],
  });
  return buildRows(s, [], 'pt-BR');
};
const ids = (rows: ReturnType<typeof build>) => rows.map((r) => r.message.id);
const cardOf = (rows: ReturnType<typeof build>, id: string) =>
  rows.find((r) => r.message.id === id)?.taskId !== undefined;

describe('exibição da tarefa no canal · run sem impedimento', () => {
  it('enquanto executa: card da criação; conclusão não repete o card', () => {
    const rows = build(
      'running',
      [anchor, agentMsg, conclusion('done')],
      'done',
    );
    expect(cardOf(rows, 'anc')).toBe(true);
    expect(ids(rows)).not.toContain('fim-done');
  });

  it('só ao concluir: sem card na criação; card na conclusão', () => {
    const rows = build('done', [anchor, conclusion('done')], 'done');
    expect(ids(rows)).not.toContain('anc');
    expect(cardOf(rows, 'fim-done')).toBe(true);
  });

  it('mensagem de conclusão: sem card; vira linha de texto', () => {
    const rows = build('message', [anchor, conclusion('done')], 'done');
    expect(ids(rows)).not.toContain('anc');
    const line = rows.find((r) => r.message.id === 'fim-done');
    expect(line).toBeDefined();
    expect(line?.taskId).toBeUndefined();
  });

  it('não mostrar: nada da tarefa aparece no canal', () => {
    const rows = build(
      'hidden',
      [anchor, agentMsg, conclusion('done')],
      'done',
    );
    expect(ids(rows)).toEqual([]);
  });

  it('servidor anterior (sem o campo) mantém o card de criação', () => {
    const rows = build(undefined, [anchor], 'in_progress');
    expect(cardOf(rows, 'anc')).toBe(true);
  });
});

describe('impedimento aparece sempre no lugar certo', () => {
  it.each(['running', 'done', 'message', 'hidden'] as const)(
    'bloqueada em %s: o card de bloqueio aparece (no card da criação ao vivo, ou na conclusão)',
    (mode) => {
      const rows = build(mode, [anchor, conclusion('blocked')], 'blocked');
      const shown =
        mode === 'running' ? cardOf(rows, 'anc') : cardOf(rows, 'fim-blocked');
      expect(shown).toBe(true);
    },
  );

  it('modo oculto: a transcrição da execução fica oculta, mas a execução segue no canal', () => {
    const rows = build('hidden', [anchor, agentMsg], 'in_progress');
    expect(ids(rows)).not.toContain('fala');
  });
});
