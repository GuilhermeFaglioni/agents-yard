import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Realtime } from '../chat/realtime';
import {
  isConnectionEvent,
  isConversationEvent,
  isFileEvent,
  isGoalEvent,
  isModelsEvent,
  isRoutineEvent,
  isRuleEvent,
  isSkillEvent,
  isTaskEvent,
  isTaskOverdueEvent,
  isTeamEvent,
  isWhatsappEvent,
  type ServerEvent,
} from '../chat/types';
import { applyConnectionEvent } from '../connections/cache';
import { conversationsKey } from '../conversations/model';
import { applyGoalEvent } from '../goals/cache';
import { modelsKey } from '../models/api';
import { applyRoutineEvent } from '../routines/cache';
import { applyRuleEvent } from '../rules/cache';
import { applySkillEvent } from '../skills/cache';
import { applyTaskEvent } from '../tasks/taskCache';
import { applyWhatsappEvent } from '../whatsapp/model';
import { applyTeamEvent } from './teamCache';

/** Passo 12 · 13 (GUI-28): eventos que mudam o "Meu dia" (tarefa, run, aprovação, pergunta, agente). */
const MY_DAY_EVENTS: ReadonlySet<string> = new Set([
  'task.updated',
  'run.updated',
  'approval.updated',
  'question.updated',
  'agent.updated',
  'agent.deleted',
  'agent.activity',
]);
export const isMyDayEvent = (event: ServerEvent) =>
  MY_DAY_EVENTS.has(event.type);

/** Passo 15 · 08 (R6): pedido criado ou decidido muda a fila do WhatsApp e a paleta. */
export function applyDecisionEvent(
  qc: QueryClient,
  orgId: string,
  event: ServerEvent,
) {
  if (event.type !== 'approval.updated') return;
  void qc.invalidateQueries({ queryKey: ['whatsapp', orgId, 'outbox'] });
  void qc.invalidateQueries({ queryKey: ['pendingApprovals', orgId] });
}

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
        // "Meu dia" revalida pelos eventos existentes, sem polling (TanStack deduplica rajadas)
        if (isMyDayEvent(event))
          void qc.invalidateQueries({ queryKey: ['myDay', orgId] });
        applyDecisionEvent(qc, orgId, event);
        if (isFileEvent(event))
          void qc.invalidateQueries({ queryKey: ['files', orgId] });
        else if (isConversationEvent(event))
          void qc.invalidateQueries({
            queryKey: conversationsKey(orgId, event.conversation.channelId),
          });
        else if (isSkillEvent(event)) applySkillEvent(qc, orgId, event);
        else if (isRuleEvent(event)) applyRuleEvent(qc, orgId, event);
        else if (isGoalEvent(event)) applyGoalEvent(qc, orgId, event);
        else if (isModelsEvent(event))
          void qc.invalidateQueries({ queryKey: modelsKey(orgId) });
        else if (isWhatsappEvent(event)) applyWhatsappEvent(qc, orgId, event);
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
          'conversations',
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
          'myDay',
          'pendingApprovals',
          'whatsapp',
          'costs',
          'models',
        ])
          void qc.invalidateQueries({ queryKey: [key, orgId] });
      },
    });
  }, [realtime, orgId, qc, selfId]);
}
