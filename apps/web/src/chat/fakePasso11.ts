import { ApiError, type ChatApi } from './api';
import type { GoalDTO } from './types';

type GoalsApi = Pick<
  ChatApi,
  'agentGoals' | 'createGoal' | 'updateGoal' | 'deleteGoal'
>;

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 12)).toISOString();

/** Objetivos de teste: o agente `a3` tem um ativo e um concluído; os demais começam vazios. */
export function createFakePasso11() {
  let counter = 100;
  const goals = new Map<string, GoalDTO[]>([
    [
      'a3',
      [
        {
          id: 'g1',
          agentId: 'a3',
          text: 'Zerar a fila de revisão de PRs.',
          status: 'active',
          progress: 30,
          createdAt: day(1),
          updatedAt: day(1),
        },
        {
          id: 'g2',
          agentId: 'a3',
          text: 'Migrar o deploy para o novo pipeline.',
          status: 'done',
          progress: 100,
          createdAt: day(2),
          updatedAt: day(5),
        },
      ],
    ],
  ]);
  const list = (agentId: string) => goals.get(agentId) ?? [];
  const api: GoalsApi = {
    agentGoals: async (_o, agentId) => list(agentId).map((g) => ({ ...g })),
    createGoal: async (_o, agentId, text) => {
      const now = new Date().toISOString();
      const goal: GoalDTO = {
        id: `g${++counter}`,
        agentId,
        text,
        status: 'active',
        progress: 0,
        createdAt: now,
        updatedAt: now,
      };
      goals.set(agentId, [...list(agentId), goal]);
      return { ...goal };
    },
    updateGoal: async (_o, agentId, goalId, patch) => {
      const goal = list(agentId).find((g) => g.id === goalId);
      if (!goal) throw new ApiError(404, 'not_found');
      if (patch.text !== undefined) goal.text = patch.text;
      if (patch.status !== undefined) goal.status = patch.status;
      if (patch.progress !== undefined) goal.progress = patch.progress;
      goal.updatedAt = new Date().toISOString();
      return { ...goal };
    },
    deleteGoal: async (_o, agentId, goalId) => {
      goals.set(
        agentId,
        list(agentId).filter((g) => g.id !== goalId),
      );
    },
  };
  return { api, goals };
}
