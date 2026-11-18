import { describe, expect, it } from 'bun:test';
import type { AgentDTO, RunDTO } from '../chat/types';
import { agentFixture } from '../team/fixtures';
import { presenceByAgent, presenceFromAgents, trackRuns } from './presence';

const run = (
  id: string,
  agentId: string,
  status: RunDTO['status'],
): RunDTO => ({
  id,
  agentId,
  channelId: 'c1',
  triggerMessageId: 'm1',
  status,
  errorCode: null,
});
const upd = (r: RunDTO) => ({ type: 'run.updated' as const, run: r });

describe('presença dos agentes na lateral (A4)', () => {
  it('trabalhando pulsa; aguardando humano é âmbar e conta pendência', () => {
    let runs = trackRuns({}, upd(run('r1', 'a1', 'running')));
    runs = trackRuns(runs, upd(run('r2', 'a2', 'waiting_approval')));
    const p = presenceByAgent(runs);
    expect(p.a1).toEqual({ dot: 'work', waiting: 0 });
    expect(p.a2).toEqual({ dot: 'wait', waiting: 1 });
  });
  it('terminal sai do mapa e o agente volta a idle (sem entrada)', () => {
    let runs = trackRuns({}, upd(run('r1', 'a1', 'running')));
    runs = trackRuns(runs, upd(run('r1', 'a1', 'done')));
    expect(presenceByAgent(runs).a1).toBeUndefined();
  });
  it('aguardar o humano vence trabalhar; esperar outros agentes não conta pendência', () => {
    let runs = trackRuns({}, upd(run('r1', 'a1', 'running')));
    runs = trackRuns(runs, upd(run('r2', 'a1', 'waiting_input')));
    runs = trackRuns(runs, upd(run('r3', 'a1', 'waiting_agents')));
    expect(presenceByAgent(runs).a1).toEqual({ dot: 'wait', waiting: 1 });
    const only = trackRuns({}, upd(run('r4', 'a3', 'waiting_agents')));
    expect(presenceByAgent(only).a3).toEqual({ dot: 'work', waiting: 0 });
  });
  it('outros eventos não mexem no mapa', () => {
    const runs = {};
    expect(
      trackRuns(runs, {
        type: 'run.delta',
        runId: 'r',
        channelId: 'c',
        text: 'x',
      }),
    ).toBe(runs);
  });
});

describe('estado dos agentes a partir de AgentDTO.activity (R4)', () => {
  const a = (id: string, state: AgentDTO['activity']['state']) =>
    agentFixture({ id, activity: { state } });
  it('snapshot: working → work, waiting → wait (com 1 pendência), idle → idle, offline → off', () => {
    const p = presenceFromAgents(
      [a('1', 'working'), a('2', 'waiting'), a('3', 'idle'), a('4', 'offline')],
      {},
    );
    expect(p['1']).toEqual({ dot: 'work', waiting: 0 });
    expect(p['2']).toEqual({ dot: 'wait', waiting: 1 });
    expect(p['3']).toEqual({ dot: 'idle', waiting: 0 });
    expect(p['4']).toEqual({ dot: 'off', waiting: 0 });
  });
  it('execuções ao vivo aguardando aprovação contam as pendências do agente', () => {
    const run = {
      id: 'r1',
      agentId: '1',
      channelId: 'c1',
      triggerMessageId: 'm',
      status: 'waiting_approval',
      errorCode: null,
    } as const;
    const p = presenceFromAgents([a('1', 'working')], { r1: run });
    expect(p['1']).toEqual({ dot: 'wait', waiting: 1 });
  });
});
