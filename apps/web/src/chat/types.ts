import type { ConversationEvent } from '../conversations/types';
import type { WhatsappServerEvent } from '../whatsapp/types';
export type RunErrorCode =
  | 'machine_offline'
  | 'cli_missing'
  | 'cli_not_logged_in'
  | 'plan_limit'
  | 'provider_rejected'
  | 'session_lost'
  | 'timeout'
  | 'crashed'
  | 'canceled'
  | 'protocol'
  | 'empty_reply'
  | 'unknown'
  | 'stale'
  | 'help_timeout'
  | 'budget_exceeded';

import type { ScreenServerEvent } from '../screen/types';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'waiting_input'
  | 'waiting_agents'
  | 'waiting_human'
  | 'done'
  | 'failed'
  | 'canceled';

export type MessageAuthor =
  | { kind: 'member'; id: string; name: string }
  | {
      kind: 'agent';
      id: string;
      name: string;
      handle: string;
      avatar: unknown | null;
    }
  | { kind: 'system' };

/** Passo 15 · 03: imagem ou PDF da mensagem. */
export type AttachmentDTO = {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  width: number | null;
  height: number | null;
  /** Prévia local, só enquanto a mensagem não foi confirmada. */
  url?: string;
};
export type MessageDTO = {
  id: string;
  channelId: string;
  body: string;
  hop: number;
  createdAt: string;
  clientId: string | null;
  author: MessageAuthor;
  runId: string | null;
  /** Mensagem `system` que ancora o cartão da tarefa (passo 4); opcional até o servidor entregar. */
  taskId?: string | null;
  /** Mensagem `system` que reabre o cartão da tarefa quando a raiz fecha. */
  taskRef?: {
    id: string;
    status: 'done' | 'blocked' | 'canceled';
  } | null;
  /** Raiz da cadeia (§6); opcional para tolerar servidor anterior ao passo 3. */
  rootMessageId?: string | null;
  /** Mensagem enviada por `send_message` dentro de uma tarefa (selo "via tarefa"). */
  sentByTask?: { id: string; title: string } | null;
  /** Passo 9 R12: o resumo de check-up chega como mensagem `system` com `metadata.checkup`. */
  metadata?: Record<string, unknown>;
  attachments?: AttachmentDTO[];
};

/** Passo 9 R12: modo de acompanhamento e intervalo dos check-ups (minutos). */
export type FollowUpMode = 'live' | 'checkups' | 'result_only';
export type FollowUpInterval = 5 | 15 | 30 | 60;

/** Passo 9 R4/R10: regra permanente de um agente (ordem humana). */
export const RULE_LIMIT = 50;
export const RULE_TEXT_MAX = 500;
export type RuleSource =
  | 'approval_denial'
  | 'human_message'
  | 'add_rule'
  | 'tool';
export type RuleDTO = {
  id: string;
  agentId: string;
  text: string;
  /** Nulo quando o membro autor foi removido. */
  authorMemberId: string | null;
  source: RuleSource;
  sourceId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Passo 11 R1: objetivo de um agente (texto 1–500, ativo ou concluído). */
export type GoalStatus = 'active' | 'done';
export type GoalDTO = {
  id: string;
  agentId: string;
  text: string;
  status: GoalStatus;
  progress: number;
  createdAt: string;
  updatedAt: string;
};

export type RunReason =
  | 'mention'
  | 'chief'
  | 'handoff'
  | 'task'
  | 'verify'
  | 'dm'
  | 'message'
  | `child_${string}`;
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Passo 7 §1: ferramentas nativas configuráveis por agente. */
export const TOOL_NAMES = [
  'Read',
  'Glob',
  'Grep',
  'Write',
  'Edit',
  'Bash',
  'WebFetch',
  'WebSearch',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
export const DEFAULT_TOOLS: readonly ToolName[] = TOOL_NAMES.slice(0, 6);
export const MEMORY_LIMIT = 8000;

export type AgentDTO = {
  id: string;
  /** Quem pode configurar este agente: owner da org ou dono do agente (fatia 3). */
  canManage?: boolean;
  handle: string;
  name: string;
  description: string;
  instructions: string;
  model: string | null;
  /** Passo 15 · 02 (ausente em servidor anterior = segue a organização). */
  modelProviderMode?: 'default' | 'machine' | 'provider';
  modelProviderId?: string | null;
  effort: Effort | null;
  role: 'agent' | 'workspace_bot';
  /** Passo 7: ferramentas nativas habilitadas. */
  tools: ToolName[];
  avatar: unknown | null;
  machineId: string | null;
  createdAt: string;
  /** Times a que pertence (passo 5 §3). */
  teams: { id: string; name: string }[];
  /** Estado ao vivo (snapshot inicial + `agent.activity`). */
  activity: AgentActivity;
  /** Tarefas abertas atribuídas ao agente. */
  openTasks: number;
  /** Passo 8: MCPs e CLIs vinculados (só ids). */
  mcpServerIds: string[];
  cliToolIds: string[];
  /** Passo 9 R12: acompanhamento padrão das tarefas do agente (ausente em servidor anterior). */
  defaultFollowUp?: FollowUpMode;
  defaultFollowUpInterval?: FollowUpInterval;
  /** Modo YOLO: executa sem pedir aprovação (ausente em servidor anterior). */
  yolo?: boolean;
  /** Passo 10 R1. */
  browserEnabled?: boolean;
  desktopEnabled?: boolean;
  /** Passo 12 · 20: pausado pelo orçamento no mês corrente. */
  budgetPaused?: boolean;
};

/** GUI-24: detalhe do que o agente faz agora (ausente em servidor anterior). */
export type AgentActivityDetail =
  | 'queued'
  | 'thinking'
  | 'tool'
  | 'approval'
  | 'question'
  | 'agents'
  | 'blocked';

export type AgentActivity = {
  state: 'idle' | 'working' | 'waiting' | 'offline';
  runId?: string;
  taskId?: string;
  detail?: AgentActivityDetail;
  /** Ferramenta aberta (só com `detail: 'tool'`). */
  tool?: string;
  /** Canal da run que pede ajuda (só com `detail: 'blocked'`). */
  channelId?: string;
};

export type TeamKind = 'general' | 'dev';

export type TeamDTO = {
  id: string;
  /** Passo 8: tipo imutável; `dev` mantém clone único e um worktree por tarefa raiz. */
  kind: TeamKind;
  envInstructions: string;
  repoUrl: string | null;
  baseBranch: string | null;
  gitCredentialCliId: string | null;
  name: string;
  description: string;
  avatar: unknown | null;
  leader: { id: string; handle: string; name: string };
  members: {
    id: string;
    handle: string;
    name: string;
    avatar: unknown | null;
  }[];
  activeTasks: number;
};

export type ChannelDTO = {
  id: string;
  name: string;
  topic: string;
  chiefAgentId: string | null;
  agentsAlwaysReply: boolean;
  createdAt: string;
  /** `dm`: conversa direta; a UI mostra o outro participante (`dmWith`), nunca o `name`. */
  kind: 'channel' | 'dm';
  dmWith: MemberRef | null;
  unread: number;
};

export type MemberRef =
  | { kind: 'member'; id: string; name: string }
  | {
      kind: 'agent';
      id: string;
      handle: string;
      name: string;
      role: 'agent' | 'workspace_bot';
      avatar?: unknown | null;
    };

export type RunDTO = {
  id: string;
  agentId: string;
  channelId: string;
  triggerMessageId: string;
  status: RunStatus;
  errorCode: RunErrorCode | null;
  /** Por que a execução existe (§6); opcional até o servidor entregar. */
  reason?: RunReason;
  /** Execução mãe (delegação, passo 3 fatia 07); opcional até o servidor entregar. */
  parentRunId?: string | null;
  task?: string | null;
  /** Tarefa a que a execução pertence (passo 4, reason `task`/`verify`). */
  taskId?: string | null;
  startedByMemberId?: string | null;
  /** ISO do servidor; só o mais novo vale. Opcional até o servidor entregar (contrato §7). */
  updatedAt?: string;
};

export type StepDTO = {
  runId: string;
  channelId: string;
  seq: number;
  kind:
    | 'tool_call'
    | 'tool_result'
    | 'delegate'
    | 'silent'
    | 'message_sent'
    | 'final'
    | 'memory_updated'
    | 'team_memory_updated'
    | 'skill_used'
    | 'screenshot';
  /** Passo 10: evidência (`screenshot`); `data.kind` é browser|desktop. */
  evidenceId?: string | null;
  hidden?: boolean;
  /** Passos de memória/skill: só modo, contagem e ids, nunca o texto (passo 7 §1). */
  data?: Record<string, unknown>;
  /** Só em passo `message_sent`: destino ("#canal", "@handle" ou nome) e a conversa/mensagem. */
  to?: string;
  targetChannelId?: string;
  messageId?: string;
  /** Só em passo `delegate`. */
  agent?: string | null;
  task?: string | null;
  childRunId?: string | null;
  toolUseId: string | null;
  name: string | null;
  summary: string;
  ok: boolean | null;
  createdAt: string;
};

export type ApprovalDTO = {
  id: string;
  runId: string;
  agentId: string;
  /** Nulo em tarefa sem canal (ex.: resposta no WhatsApp). */
  channelId: string | null;
  title: string;
  detail: string;
  /** Passo 9: ferramenta que pediu a aprovação (`add_rule` ganha cartão próprio); opcional. */
  toolName?: string | undefined;
  /** Só em `toolName === 'add_rule'`: o texto exato guardado no pedido (R10); o cartão nunca lê o título. */
  addRule?: { agentId: string; agentName: string; text: string } | undefined;
  /** Só em confirmações MCP: dados estruturados apresentados fora da mensagem do conector. */
  mcpElicitation?:
    | {
        serverName: string;
        toolName?: string;
        /** `value`: opção enviada ao aprovar; ausente em campo sim/não. */
        field?: {
          name: string;
          title?: string;
          description?: string;
          value?: 'ALLOW_ONCE';
        };
      }
    | undefined;
  /** Passo 10: só o dono decide aprovações de desktop; `validity` é a escolha da pessoa. */
  deciderScope?: 'channel' | 'owner' | undefined;
  validity?: '15m' | '1h' | 'run' | null | undefined;
  /** Passo 12/03: pasta de trabalho absoluta do agente no pedido; opcional e nula em pedidos antigos. */
  directory?: string | null | undefined;
  /** Passo 12/03: motivo curto da política; opcional. */
  reason?: string | null | undefined;
  /** Passo 12/03: `high` para Bash, `medium` para as demais; opcional. */
  risk?: 'low' | 'medium' | 'high' | null | undefined;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  decidedBy: { id: string; name: string } | null;
  expiresAt: string;
  createdAt: string;
};

export type QuestionDTO = {
  id: string;
  runId: string;
  agentId: string;
  channelId: string;
  question: string;
  options: string[];
  status: 'pending' | 'answered' | 'expired';
  answer: string | null;
  answeredBy: { id: string; name: string } | null;
  createdAt: string;
};

/** Passo 12 · 13 (GUI-28): "Meu dia" (`GET /orgs/:orgId/my-day?scope=me|team`). */
export type MyDayScope = 'me' | 'team';
export type MyDayRisk = 'blocked' | 'stalled' | 'on_track';
export type MyDayAgent = { id: string; name: string; handle: string };
export type MyDayGoal = {
  id: string;
  agent: MyDayAgent;
  text: string;
  progress: number;
  updatedAt: string;
  risk: MyDayRisk;
};
export type MyDayBlocked =
  | {
      kind: 'question';
      id: string;
      agent: MyDayAgent;
      channelId: string | null;
      taskId: string | null;
      question: QuestionDTO;
      createdAt: string;
    }
  | {
      kind: 'task';
      id: string;
      agent: MyDayAgent | null;
      title: string;
      channelId: string | null;
      blocker: { reason: string; needs: string; code: string | null } | null;
      createdAt: string;
    }
  | {
      kind: 'run_failed';
      id: string;
      agent: MyDayAgent;
      channelId: string;
      errorCode: string | null;
      errorMessage: string | null;
      retryable: boolean;
      createdAt: string;
    };
export type MyDayApproval = ApprovalDTO & {
  taskId: string | null;
  agent: MyDayAgent;
};
/** Passo 15 · 08: `GET /decisions` (pedidos e perguntas de um agente ou de uma tarefa). */
export type DecisionsDTO = {
  approvals: MyDayApproval[];
  questions: Extract<MyDayBlocked, { kind: 'question' }>[];
};
export type DecisionsOf = { agentId: string } | { taskId: string };
export type MyDayDelivery = {
  id: string;
  title: string;
  agent: MyDayAgent | null;
  channelId: string | null;
  completedAt: string;
};
export type MyDayDTO = {
  scope: MyDayScope;
  goals: MyDayGoal[];
  blocked: MyDayBlocked[];
  approvals: MyDayApproval[];
  deliveries: MyDayDelivery[];
};

export type TaskStatus =
  | 'open'
  | 'in_progress'
  | 'in_review'
  | 'done'
  | 'blocked'
  | 'canceled';

export type TaskPerson = { id: string; handle: string; name: string };

/** Responsável polimórfico (passo 5 §1): agente, time ou pessoa. */
export type TaskAssignee =
  | {
      kind: 'agent';
      id: string;
      handle: string;
      name: string;
      avatar: unknown | null;
    }
  | {
      kind: 'team';
      id: string;
      name: string;
      handle?: string;
      avatar?: unknown | null;
    }
  | {
      kind: 'member';
      id: string;
      name: string;
      handle?: string;
      avatar?: unknown | null;
    };

export type TaskDTO = {
  id: string;
  /** Tarefas não pertencem a canal (passo 5): nulo; a origem fica em `origin`. */
  channelId: string | null;
  title: string;
  description: string;
  criteria: { id: string; text: string }[];
  status: TaskStatus;
  assignee: TaskAssignee;
  verifier: TaskPerson;
  createdBy: { kind: 'member' | 'agent'; id: string; name: string };
  sourceMessageId: string | null;
  origin: {
    channelId: string;
    channelName: string;
    messageId: string | null;
  } | null;
  parentTaskId: string | null;
  rootTaskId: string | null;
  blocker: {
    reason: string;
    needs: string;
    by: 'agent' | 'system';
    code?: string;
  } | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  subtasks: {
    id: string;
    title: string;
    status: TaskStatus;
    assignee: TaskAssignee;
  }[];
  /** Conta só as filhas diretas. */
  progress: { done: number; total: number };
  /** Existe descendente impedida (qualquer nível). */
  hasBlockedChild: boolean;
  /** Passo 9 R12: acompanhamento da tarefa (ausente em servidor anterior = ao vivo, 15). */
  followUp?: FollowUpMode;
  followUpInterval?: FollowUpInterval;
  /** Passo 9 R1/R9: prazo opcional, marca de atraso e antecedência do lembrete (ausentes em servidor anterior). */
  dueAt?: string | null;
  overdueAt?: string | null;
  reminderOffsetMinutes?: number;
  originKind?: 'manual' | 'routine' | 'webhook' | 'app_event' | 'agent';
  /** Como a tarefa aparece no canal (ausente em servidor anterior = enquanto executa). */
  channelDisplay?: ChannelDisplay;
};

export type ChannelDisplay = 'running' | 'done' | 'message' | 'hidden';

export type TaskEventKind =
  | 'created'
  | 'started'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'blocked'
  | 'unblocked'
  | 'child_blocked'
  | 'commented'
  | 'canceled'
  | 'reminded'
  | 'edited'
  | 'waiting_children'
  | 'message_sent'
  | 'run_summary'
  | 'review_verdict'
  | 'fix_round';

export type TaskEventDTO = {
  id: string;
  taskId: string;
  seq: number;
  kind: TaskEventKind;
  actor: { kind: 'member' | 'agent' | 'system'; id?: string; name?: string };
  /** submitted: {summary, evidence:[{criterionId,text}]}; rejected: {reason, failed:[id]}; commented: {body}. */
  data: Record<string, unknown>;
  createdAt: string;
};

/** Eventos de tarefa (§5): chegam aos membros do canal; alimentam o canal e o cache da org. */
export type TaskEvent =
  | { type: 'task.updated'; task: TaskDTO }
  | { type: 'task.event'; taskId: string; event: TaskEventDTO };

/** Eventos do time (§6): atualizam o cache do TanStack Query, não o store do canal. */
export type TeamEvent =
  | { type: 'channel.created'; channel: ChannelDTO }
  | { type: 'channel.updated'; channel: ChannelDTO }
  | { type: 'channel.members'; channelId: string; members: MemberRef[] }
  | { type: 'channel.unread'; channelId: string; unread: number }
  | { type: 'agent.updated'; agent: AgentDTO }
  | { type: 'agent.deleted'; agentId: string }
  | { type: 'agent.activity'; agentId: string; activity: AgentActivity }
  /** Passo 12 · 20: o motor pausou o agente por orçamento. */
  | {
      type: 'agent.budget_paused';
      agentId: string;
      scope: 'agent' | 'run' | 'org';
    }
  | { type: 'team.updated'; team: TeamDTO }
  | { type: 'team.deleted'; teamId: string };

export type ChannelEvent =
  | { type: 'message.created'; message: MessageDTO }
  | { type: 'run.updated'; run: RunDTO }
  | { type: 'run.delta'; runId: string; channelId: string; text: string }
  | { type: 'run.step'; step: StepDTO }
  | { type: 'approval.updated'; approval: ApprovalDTO }
  | { type: 'question.updated'; question: QuestionDTO };

/** Toast de DM recebida (§5): só chega a quem não está vendo a conversa. */
export type DmNotificationEvent = {
  type: 'notification';
  kind: 'dm';
  channelId: string;
  from: MemberRef;
  preview: string;
};

/** Passo 7.16: a tarefa raiz chegou a um estado final (privada ao destinatário). */
export type TaskNotificationEvent = {
  type: 'notification';
  kind:
    | 'task_done'
    | 'task_blocked'
    | 'task_cancelled'
    | 'task_due'
    | 'task_overdue';
  channelId: string | null;
  taskId: string;
  title: string;
};
export type NotificationEvent = DmNotificationEvent | TaskNotificationEvent;

/** Execução da árvore de uma tarefa, com até 50 passos (`GET /tasks/:id/runs`). */
export type TaskRunDTO = Omit<RunDTO, 'channelId'> & {
  channelId: string | null;
  steps: StepDTO[];
};
export type TaskRunsDTO = { rootTaskId: string; runs: TaskRunDTO[] };

/** Algo mudou numa execução da árvore: a web busca de novo `GET /tasks/:rootTaskId/runs`. */
export type TaskRunsEvent = {
  type: 'task.runs.updated';
  rootTaskId: string;
  taskId: string;
  runId: string;
};

/** DM agente↔agente de um agente (`GET /agents/:id/dms`). */
export type AgentDmDTO = {
  channelId: string;
  with: MemberRef;
  messageCount: number;
  lastAt: string | null;
};

/** Passo 7 §5: mutação de arquivo concluída no runner (a tela de Arquivos revalida). */
export type FileEvent = {
  type: 'file.changed';
  orgId: string;
  root: FileRoot;
  path: string;
  action: 'write' | 'mkdir' | 'move' | 'delete';
};

/** GUI-29: objetivos de um agente mudaram (a web revalida a lista). */
export type GoalEvent = {
  type: 'agent.goal.updated';
  agentId: string;
  goalId: string;
};

/** Passo 7 §5: cadastro de skill mudou (metadados seguros; a web revalida). */
export type SkillEvent = {
  type: 'skill.updated' | 'skill.deleted';
  skillId: string;
};

/** Passo 9 R14: regras de um agente mudaram (a web revalida a lista). */
export type RuleEvent = {
  type: 'agent.rule.updated';
  agentId: string;
  ruleId: string;
};

/** Passo 9 R2/R14: rotina (DTO seguro: o segredo do webhook nunca vem). */
export type RoutineScheduleKind = 'cron' | 'webhook' | 'app_event';
export type RoutineEventFilter = {
  events?: string[];
  teamId?: string;
  agentId?: string;
  assigneeId?: string;
  channelId?: string;
  keyword?: string;
};
export type RoutineDTO = {
  id: string;
  orgId: string;
  name: string;
  ownerKind: 'agent' | 'team';
  ownerAgentId: string | null;
  ownerTeamId: string | null;
  createdByMemberId: string;
  enabled: boolean;
  /** Fuso IANA da organização, capturado na criação. */
  timezone: string;
  scheduleKind: RoutineScheduleKind;
  cronExpression: string | null;
  destinationChannelId: string | null;
  taskTitle: string;
  taskDescription: string;
  taskCriteria: string[];
  eventFilter: RoutineEventFilter;
  assigneeKind: 'agent' | 'team';
  assigneeAgentId: string | null;
  assigneeTeamId: string | null;
  followUp: FollowUpMode;
  followUpInterval: FollowUpInterval;
  channelDisplay?: ChannelDisplay;
  dailyLimit: number;
  lastScheduledAt: string | null;
  nextRunAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
export type RoutineRunStatus =
  | 'queued'
  | 'running'
  | 'created'
  | 'failed'
  | 'skipped';
/** Um disparo (`routine_runs`): sem corpo de webhook. */
export type RoutineRunDTO = {
  id: string;
  routineId: string;
  scheduledFor: string;
  startedAt: string;
  finishedAt: string | null;
  status: RoutineRunStatus;
  taskId: string | null;
  errorCode: string | null;
  attempts: number;
  triggerKind: 'schedule' | 'manual' | 'webhook' | 'app_event';
  eventDepth: number;
  createdAt: string;
};
/** Uma entrega de webhook (últimas 50): só hash do corpo, nunca corpo nem assinatura. */
export type WebhookDeliveryDTO = {
  id: string;
  routineId: string;
  receivedAt: string;
  eventName: string | null;
  status: 'accepted' | 'rejected' | 'queued' | 'created' | 'failed';
  httpStatus: number;
  taskId: string | null;
  errorCode: string | null;
};
export type RoutineEvent =
  | { type: 'routine.updated'; routineId: string }
  /** Uma entrega de webhook foi registrada (inclusive recusada): só a lista de entregas revalida. */
  | {
      type: 'webhook.delivery';
      routineId: string;
      deliveryId: string;
      status: string;
    }
  | {
      type: 'routine.run';
      routineId: string;
      runId: string;
      taskId: string | null;
      status: 'created' | 'failed' | 'skipped';
    };
/** `task.overdue`: a tarefa passou do prazo (a web revalida as tarefas). */
export type TaskOverdueEvent = { type: 'task.overdue'; taskId: string };

/** Passo 8 §6: cadastro de MCP/CLI mudou (sem credenciais; a web revalida). */
export type ConnectionEvent =
  | {
      type: 'mcp_server.updated' | 'mcp_server.deleted' | 'mcp_oauth.updated';
      mcpServerId: string;
    }
  | { type: 'cli_tool.updated' | 'cli_tool.deleted'; cliToolId: string };

export type McpAuth = 'none' | 'header' | 'oauth';
export type McpOauthStatus =
  | 'disconnected'
  | 'pending'
  | 'connected'
  | 'expired';
/** Nunca carrega valores secretos: só os nomes e se há credencial. */
export type McpServerDTO = {
  id: string;
  name: string;
  transport: 'http' | 'stdio';
  auth: McpAuth;
  trusted: boolean;
  url?: string;
  command?: string;
  args?: string[];
  secretNames: string[];
  hasCredentials: boolean;
  oauthStatus: McpOauthStatus;
  oauthExpiresAt: string | null;
  /** Catálogo (passo 8 · 06): chave do preset; `null` = conector personalizado. */
  presetKey?: string | null;
  /** Agentes vinculados a este MCP (passo 8 · 07). */
  linkedAgentIds?: string[];
};
export type CliAvailability = 'installed' | 'missing' | 'unknown';
export type CliToolDTO = {
  id: string;
  name: string;
  command: string;
  description: string;
  trusted: boolean;
  envNames: string[];
  availability: CliAvailability;
  presetKey?: string | null;
  linkedAgentIds?: string[];
};

export type LocalizedText = { 'pt-BR': string; 'en-US': string };
export type PresetSecretField = {
  name: string;
  label: LocalizedText;
  help: LocalizedText;
  whereToGet?: string;
  optional?: boolean;
  header?: string;
  prefix?: string;
};
/** Passo 12 · 18: categorias fixas do catálogo, na ordem da tela. */
export const CONNECTOR_CATEGORIES = [
  'productivity',
  'development',
  'calendar',
  'health',
  'communication',
  'design',
  'research',
  'finance',
  'storage',
] as const;
export type ConnectorCategory = (typeof CONNECTOR_CATEGORIES)[number];
/** O que falta para o preset funcionar: `ready` conecta num clique. */
export type ConnectorSetup =
  | 'ready'
  | 'credentials'
  | 'oauth-app'
  | 'local-login'
  | 'restricted';
type PresetBase = {
  key: string;
  name: LocalizedText;
  description: LocalizedText;
  iconKey: string;
  homepage: string;
  docsUrl: string;
  category: ConnectorCategory;
  source: 'official' | 'community';
  setup: ConnectorSetup;
  setupNote?: LocalizedText;
  trustedDefault: false;
  /** Registro da org quando já instalado (uma vez por org). */
  installed: { id: string } | null;
};
export type McpPresetDTO = PresetBase & {
  kind: 'mcp';
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  auth: McpAuth;
  authOptions?: Array<'oauth' | 'token'>;
  secretFields: PresetSecretField[];
  oauthStatus?: McpOauthStatus;
  /** Sem registro dinâmico: a instalação pede o client ID de um app OAuth próprio. */
  oauthApp?: boolean;
  restricted?: boolean;
  /** Comando de login único no computador do agente. */
  localLogin?: string;
};
export type CliPresetDTO = PresetBase & {
  kind: 'cli';
  command: string;
  install: { macos: string; linux: string };
  envFields: PresetSecretField[];
  loginHint?: string;
  gitCredential: boolean;
  availability?: CliAvailability;
};
export type ConnectorPresetDTO = McpPresetDTO | CliPresetDTO;
export type ConnectorInstallInput = {
  authMode?: 'oauth' | 'token';
  secrets?: Record<string, string>;
  trusted?: boolean;
  name?: string;
  /** Agentes que já saem vinculados (400 `invalid_agent_ids` se algum não existir). */
  agentIds?: string[];
  /** Só presets `oauthApp` (400 `oauth_client_required` sem ele). */
  oauthClient?: { clientId: string; clientSecret?: string };
};

export type SkillScope = 'workspace' | 'teams' | 'agents';
/** Metadados da skill; nunca instruções nem bytes de anexo. */
export type SkillDTO = {
  id: string;
  name: string;
  whenToUse: string;
  scope: SkillScope;
  teamIds: string[];
  agentIds: string[];
  fileNames: string[];
  hasInstructions: boolean;
};

export type ServerEvent =
  | ChannelEvent
  | TeamEvent
  | TaskEvent
  | NotificationEvent
  | TaskRunsEvent
  | FileEvent
  | FilesMigrationConflictEvent
  | SkillEvent
  | RuleEvent
  | GoalEvent
  | RoutineEvent
  | TaskOverdueEvent
  | ConnectionEvent
  | ScreenServerEvent
  | WhatsappServerEvent
  | ConversationEvent
  | ModelsEvent;

/** Passo 15 · 04: provedores de IA ou logins mudaram (sem código nem e-mail; a tela busca de novo). */
export type ModelsEvent = { type: 'models.updated'; orgId: string };
export const isModelsEvent = (e: ServerEvent): e is ModelsEvent =>
  e.type === 'models.updated';

export const isSkillEvent = (e: ServerEvent): e is SkillEvent =>
  e.type.startsWith('skill.');

export const isRuleEvent = (e: ServerEvent): e is RuleEvent =>
  e.type === 'agent.rule.updated';

export const isWhatsappEvent = (e: ServerEvent): e is WhatsappServerEvent =>
  e.type === 'whatsapp.updated';

export const isGoalEvent = (e: ServerEvent): e is GoalEvent =>
  e.type === 'agent.goal.updated';

export const isRoutineEvent = (e: ServerEvent): e is RoutineEvent =>
  e.type === 'routine.updated' ||
  e.type === 'routine.run' ||
  e.type === 'webhook.delivery';

export const isConversationEvent = (e: ServerEvent): e is ConversationEvent =>
  e.type === 'conversation.updated';

export const isTaskOverdueEvent = (e: ServerEvent): e is TaskOverdueEvent =>
  e.type === 'task.overdue';

export const isConnectionEvent = (e: ServerEvent): e is ConnectionEvent =>
  e.type.startsWith('mcp_server.') ||
  e.type.startsWith('mcp_oauth.') ||
  e.type.startsWith('cli_tool.');

/** Mensagem de agente vinculada a uma tarefa (R5): `channelId` chega nulo para tarefa sem canal. */
export const isTaskMessage = (
  e: ServerEvent,
): e is Extract<ChannelEvent, { type: 'message.created' }> =>
  e.type === 'message.created' && !!e.message.taskId;

export const isFileEvent = (e: ServerEvent): e is FileEvent =>
  e.type === 'file.changed';

export const isTaskEvent = (e: ServerEvent): e is TaskEvent =>
  e.type === 'task.updated' || e.type === 'task.event';

export const isTeamEvent = (e: ServerEvent): e is TeamEvent =>
  e.type !== 'agent.files_migration_conflict' &&
  e.type !== 'agent.rule.updated' &&
  e.type !== 'agent.goal.updated' &&
  (e.type.startsWith('channel.') ||
    e.type.startsWith('agent.') ||
    e.type.startsWith('team.'));

/** Passo 7: o runner renomeou a pasta legada do agente para `*-legado` (só o dono recebe). */
export type FilesMigrationConflictEvent = {
  type: 'agent.files_migration_conflict';
  agentId: string;
  legacyPath: string;
  activePath: string;
};
export const isMigrationConflict = (
  e: ServerEvent,
): e is FilesMigrationConflictEvent =>
  e.type === 'agent.files_migration_conflict';

/** Passo 7 §5: raiz de arquivos e entrada de listagem. */
export type FileRoot =
  | { kind: 'workspace' }
  | { kind: 'team' | 'agent'; id: string };
export type FileEntry = {
  name: string;
  kind: 'file' | 'directory' | 'symlink';
  size: number;
  modifiedAt: string;
};
