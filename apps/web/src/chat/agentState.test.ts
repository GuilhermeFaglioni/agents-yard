import { describe, expect, it } from 'bun:test';
import { agentStateFor } from './runState';

describe('mapa RunDTO.status → AgentState', () => {
  it('A6: queued → idle com rótulo "na fila"', () => {
    expect(agentStateFor('queued', false)).toEqual({
      state: 'idle',
      queued: true,
    });
  });
  it('A6: running sem delta → running', () => {
    expect(agentStateFor('running', false)).toEqual({
      state: 'running',
      queued: false,
    });
  });
  it('A6: running com delta → typing', () => {
    expect(agentStateFor('running', true)).toEqual({
      state: 'typing',
      queued: false,
    });
  });
  it('A6: terminal sem efeito de 3 s → idle; com efeito → done/blocked', () => {
    expect(agentStateFor('done', true).state).toBe('idle');
    expect(agentStateFor('done', true, 'done').state).toBe('done');
    expect(agentStateFor('done', false, 'blocked').state).toBe('blocked');
    expect(agentStateFor('failed', false).state).toBe('idle');
    expect(agentStateFor('failed', false, 'blocked').state).toBe('blocked');
  });
  it('A6: canceled → idle', () => {
    expect(agentStateFor('canceled', false).state).toBe('idle');
  });
});
