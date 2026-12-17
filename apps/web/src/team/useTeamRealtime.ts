import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Realtime } from '../chat/realtime';
import {
  isConnectionEvent,
  isFileEvent,
  isGoalEvent,
  isRoutineEvent,
  isRuleEvent,
  isSkillEvent,
  isTaskEvent,
  isTaskOverdueEvent,
  isTeamEvent,
  type ServerEvent,
} from '../chat/types';
import { applyConnectionEvent } from '../connections/cache';
import { applyGoalEvent } from '../goals/cache';
import { applyRoutineEvent } from '../routines/cache';
import { applyRuleEvent } from '../rules/cache';
import { applySkillEvent } from '../skills/cache';
import { applyTaskEvent } from '../tasks/taskCache';
import { applyTeamEvent } from './teamCache';

/** R5: eventos de canal e de agente atualizam o cache do TanStack Query; ao reconectar, revalida. */
export function useTeamRealtime(
  realtime: Realtime,
  orgId: string,
  selfId?: string,
  /** Todo evento recebido (ex.: presença dos agentes na lateral); lido por ref, não reconecta. */
  onAny?: (event: ServerEvent) => void,
) {
  const qc = useQueryClient();
  const tap = useRef(onAny);
  tap.current = onAny;
  useEffect(() => {
    if (!orgId) return;
    return realtime.connect(orgId, {
      onEvent: (event) => {
        tap.current?.(event);
        if (isFileEvent(event))
          void qc.invalidateQueries({ queryKey: ['files', orgId] });
        else if (isSkillEvent(event)) applySkillEvent(qc, orgId, event);
        else if (isRuleEvent(event)) applyRuleEvent(qc, orgId, event);
        else if (isGoalEvent(event)) applyGoalEvent(qc, orgId, event);
        else if (isRoutineEvent(event)) applyRoutineEvent(qc, orgId, event);
        else if (isTaskOverdueEvent(event)) {
          // o servidor marcou a tarefa como atrasada: lista e painel revalidam
          void qc.invalidateQueries({ queryKey: ['tasks', orgId] });
          void qc.invalidateQueries({ queryKey: ['task', orgId] });
        } else if (isConnectionEvent(event))
          applyConnectionEvent(qc, orgId, event);
        else if (isTeamEvent(event)) applyTeamEvent(qc, orgId, event, selfId);
        else if (isTaskEvent(event)) {
          applyTaskEvent(qc, orgId, event, selfId);
          // contadores de tarefas abertas de agentes e times mudaram
          if (event.type === 'task.updated') {
            void qc.invalidateQueries({ queryKey: ['agents', orgId] });
            void qc.invalidateQueries({ queryKey: ['teams', orgId] });
          }
        }
      },
      onOpen: (reconnected) => {
        if (!reconnected) return;
        for (const key of [
          'channels',
          'agents',
          'teams',
          'members',
          'tasks',
          'task',
          'files',
          'skills',
          'agentSkills',
          'teamSkills',
          'agentMemory',
          'agentRules',
          'agentGoals',
          'routines',
          'routine',
          'routineRuns',
          'routineDeliveries',
          'teamMemory',
          'mcpServers',
          'cliTools',
        ])
          void qc.invalidateQueries({ queryKey: [key, orgId] });
      },
    });
  }, [realtime, orgId, qc, selfId]);
}
