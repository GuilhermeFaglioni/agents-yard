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
  it('A6: done → done', () => {
    expect(agentStateFor('done', true).state).toBe('done');
  });
  it('A6: failed → blocked', () => {
    expect(agentStateFor('failed', false).state).toBe('blocked');
  });
  it('A6: canceled → paused', () => {
    expect(agentStateFor('canceled', false).state).toBe('paused');
  });
});
