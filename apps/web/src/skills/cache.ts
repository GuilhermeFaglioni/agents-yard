import type { QueryClient } from '@tanstack/react-query';
import type { SkillEvent } from '../chat/types';

export const skillsKey = (orgId: string) => ['skills', orgId] as const;
export const agentSkillsKey = (orgId: string, agentId: string) =>
  ['agentSkills', orgId, agentId] as const;
export const teamSkillsKey = (orgId: string, teamId: string) =>
  ['teamSkills', orgId, teamId] as const;
export const agentMemoryKey = (orgId: string, agentId: string) =>
  ['agentMemory', orgId, agentId] as const;
export const teamMemoryKey = (orgId: string, teamId: string) =>
  ['teamMemory', orgId, teamId] as const;

/** Cadastro de skill mudou: revalida catálogo, elegíveis por agente/time, conteúdo e anexos. */
export function applySkillEvent(
  qc: QueryClient,
  orgId: string,
  _event: SkillEvent,
): void {
  for (const key of [
    'skills',
    'agentSkills',
    'teamSkills',
    'skillContent',
    'skillFiles',
  ])
    void qc.invalidateQueries({ queryKey: [key, orgId] });
}
