import { ApiError, type ChatApi } from './api';
import {
  type RoutineDTO,
  type RoutineRunDTO,
  RULE_LIMIT,
  type RuleDTO,
  type WebhookDeliveryDTO,
} from './types';

type RulesApi = Pick<
  ChatApi,
  'agentRules' | 'createRule' | 'updateRule' | 'deleteRule'
>;
type RoutinesApi = Pick<
  ChatApi,
  | 'routines'
  | 'routine'
  | 'createRoutine'
  | 'updateRoutine'
  | 'deleteRoutine'
  | 'pauseRoutine'
  | 'resumeRoutine'
  | 'runRoutine'
  | 'routineRuns'
  | 'routineDeliveries'
  | 'rotateWebhookSecret'
>;
type Api = RulesApi & RoutinesApi;

const iso = (d: number, h = 12) =>
  new Date(Date.UTC(2026, 10, d, h)).toISOString();
const routineBase: RoutineDTO = {
  id: 'rt1',
  orgId: 'o1',
  name: 'Resumo diário do #geral',
  ownerKind: 'agent',
  ownerAgentId: 'a1',
  ownerTeamId: null,
  createdByMemberId: 'm1',
  enabled: true,
  timezone: 'America/Sao_Paulo',
  scheduleKind: 'cron',
  cronExpression: '0 9 * * *',
  destinationChannelId: 'c1',
  taskTitle: 'Resumir o #geral de ontem',
  taskDescription: 'Resumo das decisões e pendências.',
  taskCriteria: ['Posta o resumo', 'Cita as decisões'],
  eventFilter: {},
  assigneeKind: 'agent',
  assigneeAgentId: 'a1',
  assigneeTeamId: null,
  followUp: 'live',
  followUpInterval: 15,
  dailyLimit: 24,
  lastScheduledAt: iso(25, 12),
  nextRunAt: iso(26, 12),
  deletedAt: null,
  createdAt: iso(20),
  updatedAt: iso(20),
};
const seedRoutines = (): RoutineDTO[] => [
  { ...routineBase },
  {
    ...routineBase,
    id: 'rt2',
    name: 'PR aberto no GitHub',
    scheduleKind: 'webhook',
    cronExpression: null,
    ownerAgentId: 'a3',
    assigneeAgentId: 'a3',
    destinationChannelId: null,
    taskTitle: 'Revisar o PR',
    taskDescription: '',
    taskCriteria: ['Comenta o resultado'],
    eventFilter: { events: ['pull_request.opened'] },
    nextRunAt: null,
    lastScheduledAt: null,
  },
  {
    ...routineBase,
    id: 'rt3',
    name: 'Revisar ao concluir',
    enabled: false,
    scheduleKind: 'app_event',
    cronExpression: null,
    ownerAgentId: 'a2',
    assigneeAgentId: 'a2',
    destinationChannelId: null,
    taskTitle: 'Revisar a tarefa concluída',
    taskDescription: '',
    taskCriteria: ['Revisão postada'],
    eventFilter: { events: ['task.completed'] },
    nextRunAt: null,
    lastScheduledAt: null,
  },
];
const run = (id: string, over: Partial<RoutineRunDTO> = {}): RoutineRunDTO => ({
  id,
  routineId: 'rt1',
  scheduledFor: iso(25, 12),
  startedAt: iso(25, 12),
  finishedAt: iso(25, 12),
  status: 'created',
  taskId: null,
  errorCode: null,
  attempts: 0,
  triggerKind: 'schedule',
  eventDepth: 0,
  createdAt: iso(25, 12),
  ...over,
});
const delivery = (
  id: string,
  over: Partial<WebhookDeliveryDTO>,
): WebhookDeliveryDTO => ({
  id,
  routineId: 'rt2',
  receivedAt: iso(25, 15),
  eventName: null,
  status: 'created',
  httpStatus: 202,
  taskId: null,
  errorCode: null,
  ...over,
});

/** Regras falsas (passo 9) para `VITE_FAKE=1` e testes: mesmo contrato das rotas do servidor. */
export function createFakePasso9(): {
  api: Api;
  rules: Map<string, RuleDTO[]>;
  routines: RoutineDTO[];
} {
  let routineCounter = 0;
  const routines = seedRoutines();
  const runs = new Map<string, RoutineRunDTO[]>([
    [
      'rt1',
      [
        run('r1', { taskId: 't142' }),
        run('r2', {
          scheduledFor: iso(25, 13),
          triggerKind: 'manual',
          status: 'skipped',
          errorCode: 'daily_limit',
        }),
      ],
    ],
  ]);
  const deliveries = new Map<string, WebhookDeliveryDTO[]>([
    [
      'rt2',
      [
        delivery('d1', {
          eventName: 'pull_request.opened',
          taskId: 't150',
          receivedAt: iso(25, 15),
        }),
        delivery('d2', {
          status: 'rejected',
          httpStatus: 401,
          errorCode: 'invalid_signature',
          receivedAt: iso(25, 14),
        }),
        delivery('d3', {
          status: 'rejected',
          httpStatus: 429,
          errorCode: 'webhook_rate_limit',
          receivedAt: iso(25, 13),
        }),
        delivery('d4', {
          status: 'rejected',
          eventName: 'push',
          receivedAt: iso(25, 12),
        }),
      ],
    ],
  ]);
  const find = (id: string) => {
    const found = routines.find((r) => r.id === id);
    if (!found) throw new ApiError(404, 'not_found');
    return found;
  };
  let counter = 9000;
  const day = (d: number) => new Date(Date.UTC(2026, 10, d, 12)).toISOString();
  const rules = new Map<string, RuleDTO[]>([
    [
      'a3',
      [
        {
          id: 'r1',
          agentId: 'a3',
          text: 'Nunca rode `rm -rf` sem eu pedir.',
          authorMemberId: 'm1',
          source: 'approval_denial',
          sourceId: null,
          createdAt: day(20),
          updatedAt: day(20),
        },
        {
          id: 'r2',
          agentId: 'a3',
          text: 'Responda sempre em português.',
          authorMemberId: 'm2',
          source: 'human_message',
          sourceId: null,
          createdAt: day(22),
          updatedAt: day(22),
        },
      ],
    ],
  ]);
  const list = (agentId: string) => rules.get(agentId) ?? [];
  const api: RulesApi = {
    agentRules: async (_o, agentId) => [...list(agentId)],
    createRule: async (_o, agentId, text) => {
      if (list(agentId).length >= RULE_LIMIT)
        throw new ApiError(409, 'rule_limit');
      const rule: RuleDTO = {
        id: `r${++counter}`,
        agentId,
        text,
        authorMemberId: 'm1',
        source: 'human_message',
        sourceId: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      rules.set(agentId, [...list(agentId), rule]);
      return rule;
    },
    updateRule: async (_o, agentId, ruleId, text) => {
      const rule = list(agentId).find((r) => r.id === ruleId);
      if (!rule) throw new ApiError(404, 'not_found');
      rule.text = text;
      return { ...rule };
    },
    deleteRule: async (_o, agentId, ruleId) => {
      rules.set(
        agentId,
        list(agentId).filter((r) => r.id !== ruleId),
      );
    },
  };
  const routineApi: RoutinesApi = {
    routines: async () => routines.map((r) => ({ ...r })),
    routine: async (_o, id) => ({ ...find(id) }),
    createRoutine: async (_o, input) => {
      const id = `rt_new${++routineCounter}`;
      const routine: RoutineDTO = {
        ...routineBase,
        id,
        name: input.name,
        ownerKind: input.owner.kind,
        ownerAgentId: input.owner.kind === 'agent' ? input.owner.id : null,
        ownerTeamId: input.owner.kind === 'team' ? input.owner.id : null,
        scheduleKind: input.scheduleKind,
        cronExpression: input.cronExpression ?? null,
        destinationChannelId: input.destinationChannelId ?? null,
        taskTitle: input.taskTitle,
        taskDescription: input.taskDescription ?? '',
        taskCriteria: input.taskCriteria,
        eventFilter: input.eventFilter ?? {},
        assigneeKind: input.assignee.kind,
        assigneeAgentId:
          input.assignee.kind === 'agent' ? input.assignee.id : null,
        assigneeTeamId:
          input.assignee.kind === 'team' ? input.assignee.id : null,
        followUp: input.followUp ?? 'live',
        followUpInterval: input.followUpInterval ?? 15,
        dailyLimit: input.dailyLimit ?? 24,
      };
      routines.push(routine);
      return {
        routine: { ...routine },
        ...(input.scheduleKind === 'webhook'
          ? { webhookSecret: 'whsec_fake' }
          : {}),
      };
    },
    updateRoutine: async (_o, id, patch) => {
      const routine = find(id);
      const { assignee, taskCriteria, ...rest } = patch;
      Object.assign(routine, rest, {
        updatedAt: new Date().toISOString(),
        ...(taskCriteria ? { taskCriteria } : {}),
        ...(assignee
          ? {
              assigneeKind: assignee.kind,
              assigneeAgentId: assignee.kind === 'agent' ? assignee.id : null,
              assigneeTeamId: assignee.kind === 'team' ? assignee.id : null,
            }
          : {}),
      });
      return { ...routine };
    },
    deleteRoutine: async (_o, id) => {
      find(id);
      routines.splice(
        routines.findIndex((r) => r.id === id),
        1,
      );
    },
    pauseRoutine: async (_o, id) => {
      const routine = find(id);
      routine.enabled = false;
      return { ...routine };
    },
    resumeRoutine: async (_o, id) => {
      const routine = find(id);
      routine.enabled = true;
      return { ...routine };
    },
    runRoutine: async (_o, id) => {
      const routine = find(id);
      if (!routine.enabled)
        throw new ApiError(400, 'invalid_body', 'Paused routines cannot run');
      const created = run(`r${Date.now()}`, {
        routineId: id,
        triggerKind: 'manual',
        taskId: 't_run',
        scheduledFor: new Date().toISOString(),
      });
      runs.set(id, [created, ...(runs.get(id) ?? [])]);
      return created;
    },
    routineRuns: async (_o, id) => [...(runs.get(find(id).id) ?? [])],
    routineDeliveries: async (_o, id) => [
      ...(deliveries.get(find(id).id) ?? []),
    ],
    rotateWebhookSecret: async (_o, id) => {
      find(id);
      return 'whsec_rotated';
    },
  };
  return { api: { ...api, ...routineApi }, rules, routines };
}
