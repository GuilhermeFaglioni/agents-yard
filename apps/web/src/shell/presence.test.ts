import { describe, expect, it } from 'bun:test';
import type { RunDTO } from '../chat/types';
import { presenceByAgent, trackRuns } from './presence';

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
