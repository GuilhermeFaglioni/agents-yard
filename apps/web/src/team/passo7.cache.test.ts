import { describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { isSkillEvent, type ServerEvent } from '../chat/types';
import { applySkillEvent } from '../skills/cache';
import { applyTeamEvent } from './teamCache';

const seed = (qc: QueryClient) => {
  for (const key of [
    ['skills', 'o1'],
    ['agentSkills', 'o1', 'a1'],
    ['teamSkills', 'o1', 't1'],
    ['skillContent', 'o1', 'k1'],
    ['skillFiles', 'o1', 'k1'],
    ['agentMemory', 'o1', 'a1'],
    ['teamMemory', 'o1', 't1'],
  ])
    qc.setQueryData(key, 'x');
};
const stale = (qc: QueryClient, key: unknown[]) =>
  qc.getQueryState(key)?.isInvalidated === true;

describe('passo 7: eventos em tempo real', () => {
  it('skill.updated/deleted revalidam catálogo, elegíveis, conteúdo e anexos', () => {
    for (const type of ['skill.updated', 'skill.deleted'] as const) {
      const qc = new QueryClient();
      seed(qc);
      const ev: ServerEvent = { type, skillId: 'k1' };
      expect(isSkillEvent(ev)).toBe(true);
      applySkillEvent(qc, 'o1', ev as never);
      for (const k of [
        ['skills', 'o1'],
        ['agentSkills', 'o1', 'a1'],
        ['teamSkills', 'o1', 't1'],
        ['skillContent', 'o1', 'k1'],
        ['skillFiles', 'o1', 'k1'],
      ])
        expect(stale(qc, k)).toBe(true);
      expect(stale(qc, ['agentMemory', 'o1', 'a1'])).toBe(false);
    }
  });
  it('agent.updated revalida memória e skills do agente; team.updated as do time', () => {
    const qc = new QueryClient();
    seed(qc);
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: { id: 'a1' } as never,
    });
    expect(stale(qc, ['agentMemory', 'o1', 'a1'])).toBe(true);
    expect(stale(qc, ['agentSkills', 'o1', 'a1'])).toBe(true);
    expect(stale(qc, ['teamMemory', 'o1', 't1'])).toBe(false);
    applyTeamEvent(qc, 'o1', {
      type: 'team.updated',
      team: { id: 't1' } as never,
    });
    expect(stale(qc, ['teamMemory', 'o1', 't1'])).toBe(true);
    expect(stale(qc, ['teamSkills', 'o1', 't1'])).toBe(true);
  });
});
