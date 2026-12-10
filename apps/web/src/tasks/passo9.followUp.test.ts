import { describe, expect, it } from 'bun:test';
import { buildRows } from '../chat/rows';
import { emptyChannelState } from '../chat/reducer';
import type { MessageDTO } from '../chat/types';
import { taskFixture } from './fixtures';
import {
  FOLLOW_UP_INTERVALS,
  followUpOf,
  hiddenByFollowUp,
  isCheckup,
} from './followUp';

const agentMsg = (over: Partial<MessageDTO> = {}): MessageDTO => ({
  id: 'm1',
  channelId: 'c1',
  body: 'passo intermediário',
  hop: 0,
  createdAt: '2026-11-25T10:00:00.000Z',
  clientId: null,
  author: {
    kind: 'agent',
    id: 'a1',
    name: 'Yardie',
    handle: 'yardie',
    avatar: null,
  },
  runId: null,
  taskId: 't1',
  ...over,
});
const system = (metadata?: Record<string, unknown>): MessageDTO =>
  agentMsg({
    id: 's1',
    author: { kind: 'system' },
    ...(metadata ? { metadata } : {}),
  });

describe('A12/A19 · acompanhamento no cliente', () => {
  it('intervalos permitidos são 5, 15, 30 e 60', () => {
    expect([...FOLLOW_UP_INTERVALS]).toEqual([5, 15, 30, 60]);
  });

  it('followUpOf usa live/15 quando o servidor ainda não manda o campo', () => {
    expect(followUpOf(taskFixture())).toEqual({ mode: 'live', interval: 15 });
    expect(
      followUpOf(taskFixture({ followUp: 'checkups', followUpInterval: 30 })),
    ).toEqual({ mode: 'checkups', interval: 30 });
  });

  it('isCheckup exige autor system e metadata.checkup', () => {
    expect(isCheckup(system({ checkup: true }))).toBe(true);
    expect(isCheckup(system())).toBe(false);
    expect(isCheckup(agentMsg({ metadata: { checkup: true } }))).toBe(false);
  });

  it('ao vivo mostra tudo', () => {
    const t = taskFixture({ followUp: 'live' });
    expect(hiddenByFollowUp(agentMsg(), t)).toBe(false);
  });

  it('check-ups: esconde mensagens do agente e mostra o resumo do sistema', () => {
    const t = taskFixture({ followUp: 'checkups' });
    expect(hiddenByFollowUp(agentMsg(), t)).toBe(true);
    expect(hiddenByFollowUp(system({ checkup: true }), t)).toBe(false);
    expect(hiddenByFollowUp(system(), t)).toBe(false);
  });

  it('só resultado: esconde agente e check-ups; sistema (resultado/impedimento) fica', () => {
    const t = taskFixture({ followUp: 'result_only' });
    expect(hiddenByFollowUp(agentMsg(), t)).toBe(true);
    expect(hiddenByFollowUp(system({ checkup: true }), t)).toBe(true);
    expect(hiddenByFollowUp(system(), t)).toBe(false);
  });

  it('mensagem sem tarefa conhecida nunca é escondida', () => {
    expect(hiddenByFollowUp(agentMsg(), undefined)).toBe(false);
  });

  it('send_message de tarefa aparece no canal mesmo em só resultado (é o entregável)', () => {
    const state = {
      ...emptyChannelState,
      tasks: {
        t1: taskFixture({ id: 't1', followUp: 'result_only' }),
        t2: taskFixture({ id: 't2', followUp: 'live' }),
      },
      messages: [
        {
          ...agentMsg({ id: 'x1', sentByTask: { id: 't1', title: 'A' } }),
          status: 'sent' as const,
        },
        {
          ...agentMsg({ id: 'x2', sentByTask: { id: 't2', title: 'B' } }),
          status: 'sent' as const,
        },
      ],
    };
    const rows = buildRows(state, [], 'pt-BR');
    expect(rows.map((r) => r.message.id)).toEqual(['x1', 'x2']);
  });
});
