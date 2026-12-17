import { describe, expect, it } from 'bun:test';
import i18n from '../i18n';
import { helpHref, liveDot, liveLabel, liveStateOf } from './liveState';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { AgentActivity, MessageDTO, RunDTO } from './types';

// Spec: docs/specs/passo-12/09-presenca-viva.md (GUI-24)

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const of = (activity: AgentActivity, typing = false) =>
  liveStateOf(activity, { typing });

describe('A9: liveStateOf cobre cada estado', () => {
  const cases: [AgentActivity, string, string, string][] = [
    [{ state: 'idle' }, 'idle', 'idle', 'disponível'],
    [{ state: 'offline' }, 'offline', 'paused', 'offline'],
    [
      { state: 'working', detail: 'queued', runId: 'r' },
      'queued',
      'typing',
      'na fila',
    ],
    [
      { state: 'working', detail: 'thinking', runId: 'r' },
      'thinking',
      'typing',
      'pensando…',
    ],
    [
      { state: 'working', detail: 'tool', tool: 'Bash', runId: 'r' },
      'tool',
      'running',
      'usando Bash',
    ],
    [
      { state: 'waiting', detail: 'approval', runId: 'r' },
      'approval',
      'waiting',
      'esperando sua aprovação',
    ],
    [
      { state: 'waiting', detail: 'question', runId: 'r' },
      'question',
      'waiting',
      'esperando sua resposta',
    ],
    [
      { state: 'waiting', detail: 'agents', runId: 'r' },
      'agents',
      'typing',
      'esperando outros agentes',
    ],
    [
      { state: 'waiting', detail: 'blocked', taskId: 't9' },
      'blocked',
      'blocked',
      'bloqueado · precisa de ajuda',
    ],
  ];
  for (const [activity, state, avatar, label] of cases)
    it(`A9: ${state} → avatar ${avatar} e rótulo "${label}"`, () => {
      const live = of(activity);
      expect(live.state).toBe(state as never);
      expect(live.avatar).toBe(avatar as never);
      expect(liveLabel(t, live)).toBe(label);
    });

  it('A9: digitando só com typing; ferramenta sem nome visível usa rótulo genérico', () => {
    expect(of({ state: 'working', detail: 'thinking' }, true)).toMatchObject({
      state: 'typing',
      avatar: 'typing',
    });
    expect(
      liveLabel(t, of({ state: 'working', detail: 'thinking' }, true)),
    ).toBe('digitando…');
    expect(liveLabel(t, of({ state: 'working', detail: 'tool' }))).toBe(
      'usando uma ferramenta',
    );
  });

  it('A9: servidor antigo (sem detail) cai em pensando e esperando aprovação', () => {
    expect(of({ state: 'working', runId: 'r' }).state).toBe('thinking');
    expect(of({ state: 'waiting', runId: 'r' }).state).toBe('approval');
  });

  it('A9: o ponto tem forma por estado e o pedido de ajuda vira endereço', () => {
    expect(liveDot(of({ state: 'working', detail: 'tool' }))).toBe('work');
    expect(liveDot(of({ state: 'waiting', detail: 'approval' }))).toBe('wait');
    expect(liveDot(of({ state: 'waiting', detail: 'blocked' }))).toBe('block');
    expect(liveDot(of({ state: 'offline' }))).toBe('off');
    expect(liveDot(of({ state: 'idle' }))).toBe('idle');
    const task = of({ state: 'waiting', detail: 'blocked', taskId: 't9' });
    expect(task.help).toEqual({ kind: 'task', id: 't9' });
    expect(helpHref(task.help)).toBe('/tasks?task=t9');
    const channel = of({
      state: 'waiting',
      detail: 'blocked',
      channelId: 'c4',
    });
    expect(helpHref(channel.help)).toBe('/channels/c4');
    expect(of({ state: 'working', detail: 'thinking' }).help).toBeUndefined();
  });
});

describe('A13: mensagem de run waiting_human', () => {
  it('A13: o avatar da mensagem fica blocked com o rótulo "precisa de ajuda"', () => {
    const trigger: MessageDTO = {
      id: 'm1',
      channelId: 'c1',
      body: 'abre o site',
      hop: 0,
      createdAt: '2026-01-01T10:00:00.000Z',
      clientId: null,
      author: { kind: 'member', id: 'u1', name: 'Gui' },
      runId: null,
    };
    const run: RunDTO = {
      id: 'r1',
      agentId: 'a1',
      channelId: 'c1',
      triggerMessageId: 'm1',
      status: 'waiting_human',
      errorCode: null,
    };
    const s = [
      { type: 'message.created', message: trigger },
      { type: 'run.updated', run },
    ].reduce(
      (acc, event) =>
        channelReducer(acc, { type: 'event', event: event as never }),
      emptyChannelState,
    );
    const row = buildRows(
      s,
      [{ id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null }],
      'pt-BR',
    )[1];
    expect(row?.avatarState).toBe('blocked');
    expect(row?.statusKey).toBe('live_blocked');
  });
});
