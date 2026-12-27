import type { ConversationDTO } from '../conversations/types';
import type {
  BudgetInput,
  BudgetSettingsDTO,
  CostPeriod,
  CostReportDTO,
} from '../costs/types';
import { fetchInboxApi } from '../inbox/api';
import type { BrowserDesktopDTO, ScreenSessionDTO } from '../screen/types';
import { fetchWhatsappApi } from '../whatsapp/api';
import type { WhatsappApi } from '../whatsapp/types';
import type {
  AgentDmDTO,
  AgentDTO,
  ApprovalDTO,
  ChannelDisplay,
  ChannelDTO,
  CliAvailability,
  CliToolDTO,
  ConnectorInstallInput,
  ConnectorPresetDTO,
  DecisionsDTO,
  DecisionsOf,
  Effort,
  FileEntry,
  FileRoot,
  FollowUpInterval,
  FollowUpMode,
  GoalDTO,
  GoalStatus,
  McpAuth,
  McpServerDTO,
  MemberRef,
  MessageDTO,
  MyDayDTO,
  MyDayScope,
  QuestionDTO,
  RoutineDTO,
  RoutineEventFilter,
  RoutineRunDTO,
  RuleDTO,
  RunDTO,
  SkillDTO,
  SkillScope,
  StepDTO,
  TaskDTO,
  TaskEventDTO,
  TaskRunsDTO,
  TeamDTO,
  TeamKind,
  ToolName,
  WebhookDeliveryDTO,
} from './types';

/** Erro HTTP com o status e, quando o corpo traz `{error:{code}}`, o código (a UI distingue 403/409). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code?: string,
    /** Mensagem de validação do servidor (`{error:{message}}`), quando houver. */
    public readonly detail?: string,
  ) {
    super(`HTTP ${status}`);
  }
}

export type OrgSettings = { timezone: string };

export type Me = {
  user: { id: string; name: string; email: string };
  orgs: {
    id: string;
    name: string;
    slug: string;
    role: 'owner' | 'member';
    memberId: string;
  }[];
};
export type ChannelSummary = ChannelDTO;
export type AgentInput = {
  handle: string;
  name: string;
  description: string;
  instructions: string;
  model: string | null;
  /** Passo 15 · 02 (ausente em servidor anterior = segue a organização). */
  modelProviderMode?: 'default' | 'machine' | 'provider';
  modelProviderId?: string | null;
  effort: Effort | null;
  /** GUI-27: o servidor aceita no POST; ausente = ferramentas padrão. */
  tools?: ToolName[];
  channelIds?: string[];
};
/** `avatar` só existe no PATCH (o servidor valida com `parseAvatarConfig`). */
export type AgentPatch = Partial<AgentInput> & {
  avatar?: unknown | null;
  tools?: ToolName[];
  /** Passo 9 R12/R14. */
  defaultFollowUp?: FollowUpMode;
  defaultFollowUpInterval?: FollowUpInterval;
  /** Modo YOLO (só o dono). */
  yolo?: boolean;
};
export type SkillInput = {
  name: string;
  whenToUse: string;
  instructionsMarkdown: string;
  scope: SkillScope;
  teamIds: string[];
  agentIds: string[];
};
export type SkillTargets = {
  scope: SkillScope;
  teamIds: string[];
  agentIds: string[];
};
export type SkillFileRef = { id: string; name: string };
export type TeamInput = {
  name: string;
  description?: string;
  leaderAgentId: string;
  /** Passo 8: só na criação; o tipo não muda depois. */
  kind?: TeamKind;
  envInstructions?: string;
  repoUrl?: string | null;
  baseBranch?: string | null;
  gitCredentialCliId?: string | null;
};
export type TeamPatch = Partial<Omit<TeamInput, 'kind'>> & {
  avatar?: unknown | null;
};
/** Passo 8: corpos de escrita de MCP/CLI. Segredos só entram aqui, nunca nos DTOs. */
export type McpServerInput = {
  name: string;
  transport: 'http' | 'stdio';
  auth: McpAuth;
  trusted: boolean;
  url?: string;
  headers?: Record<string, string>;
  oauthClientId?: string;
  oauthClientSecret?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
};
export type CliToolInput = {
  name: string;
  command: string;
  description: string;
  trusted: boolean;
  env?: Record<string, string>;
};
export type AssigneeRef = { kind: 'agent' | 'team' | 'member'; id: string };
export type ChannelPatch = {
  topic?: string;
  chiefAgentId?: string | null;
  agentsAlwaysReply?: boolean;
};
export type ChannelAgent = {
  id: string;
  name: string;
  handle: string;
  avatar: unknown | null;
};
export type ChannelMembers = {
  members: { id: string; name: string }[];
  agents: ChannelAgent[];
};
export type MessagesPage = {
  messages: MessageDTO[];
  runs: RunDTO[];
  steps?: StepDTO[];
  approvals?: ApprovalDTO[];
  questions?: QuestionDTO[];
  /** Tarefas das mensagens âncora da página (passo 4). */
  tasks?: TaskDTO[];
};
export type TaskFilterQuery = {
  channelId?: string | undefined;
  status?: TaskDTO['status'] | undefined;
  mine?: boolean | undefined;
  assignee?: AssigneeRef | undefined;
  includeSubtasks?: boolean | undefined;
  parentTaskId?: string | undefined;
};
export type TaskInput = {
  title: string;
  description?: string;
  criteria: string[];
  assignee: AssigneeRef;
  verifierAgentId?: string;
  originChannelId?: string;
  originMessageId?: string;
  parentTaskId?: string;
  /** Passo 9 R12: ausente = padrão do responsável. */
  followUp?: FollowUpMode;
  followUpInterval?: FollowUpInterval;
  /** Como a tarefa aparece no canal (ausente = padrão do servidor). */
  channelDisplay?: ChannelDisplay;
  /** Passo 9 R9: prazo (ISO) e antecedência do lembrete (1..10080 min). */
  dueAt?: string;
  reminderOffsetMinutes?: number;
  subtasks?: { title: string; assignee: AssigneeRef; criteria?: string[] }[];
};
/** Conclusão por pessoa e "mover para revisão": evidência cobrindo todos os critérios. */
export type TaskSubmission = {
  summary: string;
  evidence: { criterionId: string; text: string }[];
};
/** §7: critério com `id` existente mantém o id; sem `id` ganha id novo; ausentes são removidos. */
export type TaskPatch = {
  title?: string;
  description?: string;
  criteria?: { id?: string; text: string }[];
  /** `null` remove o prazo. */
  dueAt?: string | null;
  reminderOffsetMinutes?: number;
};
/** Passo 9 R14: corpo de criação de rotina (o servidor valida; ver `routines/model.ts`). */
export type RoutineInput = {
  name: string;
  owner: { kind: 'agent' | 'team'; id: string };
  scheduleKind: 'cron' | 'webhook' | 'app_event';
  cronExpression?: string | null;
  destinationChannelId?: string | null;
  taskTitle: string;
  taskDescription?: string;
  taskCriteria: string[];
  assignee: { kind: 'agent' | 'team'; id: string };
  followUp?: FollowUpMode;
  followUpInterval?: FollowUpInterval;
  /** Como a tarefa aparece no canal (ausente = padrão do servidor). */
  channelDisplay?: ChannelDisplay;
  dailyLimit?: number;
  eventFilter?: RoutineEventFilter;
};
/** O dono e o tipo de gatilho não mudam depois de criada. */
export type RoutinePatch = Partial<
  Omit<RoutineInput, 'owner' | 'scheduleKind'>
>;
export type PostResult = { message: MessageDTO; runs: RunDTO[] };
/** Passo 12 · 04 e 05: `GET /runs/:id/log` (erro, passos de erro e transcrição sem prompt). */
export type RunLogTurnDTO = {
  attempt: number;
  endedAt: string | null;
  text: string;
  tools: {
    name: string;
    input: string;
    ok: boolean | null;
    output: string | null;
  }[];
};
export type RunLogDTO = {
  errorCode: string | null;
  errorMessage: string | null;
  steps: {
    seq: number;
    code: string | null;
    message: string | null;
    retryable: boolean;
  }[];
  transcript?: RunLogTurnDTO[];
};

/** GUI-26: `GET /search` (busca global por palavra-chave da paleta ⌘K). */
export type SearchResultsDTO = {
  messages: {
    id: string;
    channelId: string;
    author: { kind: 'member' | 'agent'; id: string; name: string };
    createdAt: string;
    snippet: string;
  }[];
  tasks: {
    id: string;
    title: string;
    status: string;
    snippet: string | null;
  }[];
  agents: {
    id: string;
    name: string;
    handle: string;
    snippet: string | null;
  }[];
};
/** GUI-26: `GET /approvals/pending` (pedidos que a pessoa pode decidir). */
export type PendingApprovalDTO = {
  id: string;
  /** GUI-68: Aprovação humana de workflow (sem canal nem agente). */
  kind?: 'workflow';
  channelId: string | null;
  /** Passo 15 · 08: tarefa da execução; é o destino quando não há canal. */
  taskId?: string | null;
  agent: { id: string; name: string } | null;
  title: string;
  risk: 'low' | 'medium' | 'high' | null;
  workflow?: { id: string; name: string; runId: string };
};

/** Camada HTTP (contrato §7). Testes usam fakes desta interface. */
export interface ChatApi {
  me(): Promise<Me>;
  channels(orgId: string): Promise<ChannelSummary[]>;
  members(orgId: string, channelId: string): Promise<ChannelMembers>;
  /** §6: pessoas da org (para adicionar a um canal). */
  orgMembers(orgId: string): Promise<{ id: string; name: string }[]>;
  messages(
    orgId: string,
    channelId: string,
    opts?: { before?: string; limit?: number },
  ): Promise<MessagesPage>;
  post(
    orgId: string,
    channelId: string,
    input: { body: string; clientId: string; files?: File[] },
  ): Promise<PostResult>;
  /** §6: lista de agentes da org (sem os removidos). */
  agents(orgId: string): Promise<AgentDTO[]>;
  /** §6: 409 = handle em uso. */
  createAgent(orgId: string, input: AgentInput): Promise<AgentDTO>;
  updateAgent(
    orgId: string,
    agentId: string,
    input: AgentPatch,
  ): Promise<AgentDTO>;
  /** §6: 409 `workspace_bot` | `agent_busy`. */
  deleteAgent(orgId: string, agentId: string): Promise<void>;
  /** Passo 5 §3: times da org. */
  teams(orgId: string): Promise<TeamDTO[]>;
  /** 400 `invalid_body`; 409 nome em uso. */
  createTeam(orgId: string, input: TeamInput): Promise<TeamDTO>;
  updateTeam(orgId: string, teamId: string, patch: TeamPatch): Promise<TeamDTO>;
  deleteTeam(orgId: string, teamId: string): Promise<void>;
  /** Passo 8 §6: MCPs da org (membro lê metadados; dono escreve). 409 `name_taken`. */
  mcpServers(orgId: string): Promise<McpServerDTO[]>;
  createMcpServer(orgId: string, input: McpServerInput): Promise<McpServerDTO>;
  updateMcpServer(
    orgId: string,
    id: string,
    patch: Partial<McpServerInput>,
  ): Promise<McpServerDTO>;
  deleteMcpServer(orgId: string, id: string): Promise<void>;
  /** OAuth: 400 `oauth_unavailable`; a web abre `authorizationUrl`. */
  connectMcpServer(
    orgId: string,
    id: string,
  ): Promise<{ authorizationUrl: string }>;
  /** Com `agentId`, a disponibilidade vem da máquina desse agente. */
  cliTools(orgId: string, agentId?: string): Promise<CliToolDTO[]>;
  createCliTool(orgId: string, input: CliToolInput): Promise<CliToolDTO>;
  updateCliTool(
    orgId: string,
    id: string,
    patch: Partial<CliToolInput>,
  ): Promise<CliToolDTO>;
  deleteCliTool(orgId: string, id: string): Promise<void>;
  /** Verifica uma CLI salva na máquina do agente. */
  checkCliTool(orgId: string, id: string, agentId: string): Promise<CliToolDTO>;
  /** Verifica um comando ainda não salvo (digitação); não persiste nada. */
  checkCliCommand(
    orgId: string,
    agentId: string,
    command: string,
  ): Promise<CliAvailability>;
  /** Passo 8 · 06: catálogo de presets com estado por org (`agentId` dá a disponibilidade das CLIs). */
  connectorCatalog(
    orgId: string,
    agentId?: string,
  ): Promise<ConnectorPresetDTO[]>;
  /** Dono instala um preset: 409 `preset_already_installed`; devolve o MCP/CLI criado. */
  installConnector(
    orgId: string,
    key: string,
    input: ConnectorInstallInput,
  ): Promise<McpServerDTO | CliToolDTO>;
  /** Substituem o conjunto inteiro (owner-only). */
  setAgentMcpServers(
    orgId: string,
    agentId: string,
    serverIds: string[],
  ): Promise<void>;
  setAgentCliTools(
    orgId: string,
    agentId: string,
    cliToolIds: string[],
  ): Promise<void>;
  /** Passo 7 §5: memória do agente (membro lê, dono grava) e do time (membro lê/grava); até 8.000. */
  agentMemory(orgId: string, agentId: string): Promise<string>;
  setAgentMemory(
    orgId: string,
    agentId: string,
    memory: string,
  ): Promise<string>;
  teamMemory(orgId: string, teamId: string): Promise<string>;
  setTeamMemory(orgId: string, teamId: string, memory: string): Promise<string>;
  /** Passo 7 §5: skills (cadastro: dono). Listagens só têm metadados. */
  skills(orgId: string): Promise<SkillDTO[]>;
  agentSkills(orgId: string, agentId: string): Promise<SkillDTO[]>;
  teamSkills(orgId: string, teamId: string): Promise<SkillDTO[]>;
  skillContent(orgId: string, skillId: string): Promise<string>;
  skillFiles(orgId: string, skillId: string): Promise<SkillFileRef[]>;
  createSkill(orgId: string, input: SkillInput): Promise<SkillDTO>;
  updateSkill(
    orgId: string,
    skillId: string,
    patch: Partial<
      Pick<SkillInput, 'name' | 'whenToUse' | 'instructionsMarkdown'>
    >,
  ): Promise<SkillDTO>;
  setSkillTargets(
    orgId: string,
    skillId: string,
    targets: SkillTargets,
  ): Promise<SkillDTO>;
  /** Passo 9 R14: substitui os agentes de uma skill de escopo `agents` (lista vazia vale). */
  setSkillAgents(
    orgId: string,
    skillId: string,
    agentIds: string[],
  ): Promise<SkillDTO>;
  /** Passo 9 R11: importa ZIP (≤ 10 MiB) já ligado aos agentes; erros de validação vêm em `ApiError.detail`. */
  importSkillZip(
    orgId: string,
    file: File,
    agentIds: string[],
  ): Promise<SkillDTO>;
  /** Passo 9 R11: importa pasta (caminhos relativos à raiz, `SKILL.md` na raiz). */
  importSkillDirectory(
    orgId: string,
    entries: { path: string; file: File }[],
    agentIds: string[],
  ): Promise<SkillDTO>;
  /** Passo 9 R10/R14: regras do agente (qualquer membro lê e adiciona; dono ou autor edita/apaga). */
  /** Passo 11: objetivos do agente (qualquer membro lê; só o dono escreve). */
  agentGoals(orgId: string, agentId: string): Promise<GoalDTO[]>;
  createGoal(orgId: string, agentId: string, text: string): Promise<GoalDTO>;
  updateGoal(
    orgId: string,
    agentId: string,
    goalId: string,
    patch: { text?: string; status?: GoalStatus; progress?: number },
  ): Promise<GoalDTO>;
  deleteGoal(orgId: string, agentId: string, goalId: string): Promise<void>;
  agentRules(orgId: string, agentId: string): Promise<RuleDTO[]>;
  createRule(orgId: string, agentId: string, text: string): Promise<RuleDTO>;
  updateRule(
    orgId: string,
    agentId: string,
    ruleId: string,
    text: string,
  ): Promise<RuleDTO>;
  deleteRule(orgId: string, agentId: string, ruleId: string): Promise<void>;
  deleteSkill(orgId: string, skillId: string): Promise<void>;
  /** Ajustes da org: membro lê, dono altera. O fuso só vale para rotinas criadas depois. */
  orgSettings(orgId: string): Promise<OrgSettings>;
  updateOrgSettings(
    orgId: string,
    patch: { timezone: string },
  ): Promise<OrgSettings>;
  /** Passo 9 R14: rotinas (membro lê; dono escreve). */
  routines(orgId: string): Promise<RoutineDTO[]>;
  routine(orgId: string, routineId: string): Promise<RoutineDTO>;
  /** `webhookSecret` só vem na criação de webhook (uma única vez). */
  createRoutine(
    orgId: string,
    input: RoutineInput,
  ): Promise<{ routine: RoutineDTO; webhookSecret?: string }>;
  updateRoutine(
    orgId: string,
    routineId: string,
    patch: RoutinePatch,
  ): Promise<RoutineDTO>;
  deleteRoutine(orgId: string, routineId: string): Promise<void>;
  pauseRoutine(orgId: string, routineId: string): Promise<RoutineDTO>;
  resumeRoutine(orgId: string, routineId: string): Promise<RoutineDTO>;
  /** "Rodar agora": 202; 400 se pausada; 409 `conflict` se já há execução manual. */
  runRoutine(orgId: string, routineId: string): Promise<RoutineRunDTO>;
  routineRuns(orgId: string, routineId: string): Promise<RoutineRunDTO[]>;
  /** Últimas 50 entregas, sem corpo nem assinatura. */
  routineDeliveries(
    orgId: string,
    routineId: string,
  ): Promise<WebhookDeliveryDTO[]>;
  /** Devolve o segredo novo, mostrado uma única vez. */
  rotateWebhookSecret(orgId: string, routineId: string): Promise<string>;
  /** 413 `too_large` acima de 10 MiB; 409 `already_exists`. */
  addSkillFile(
    orgId: string,
    skillId: string,
    name: string,
    contentBase64: string,
  ): Promise<SkillFileRef>;
  deleteSkillFile(
    orgId: string,
    skillId: string,
    fileId: string,
  ): Promise<void>;
  addTeamMember(
    orgId: string,
    teamId: string,
    agentId: string,
  ): Promise<TeamDTO>;
  removeTeamMember(
    orgId: string,
    teamId: string,
    agentId: string,
  ): Promise<TeamDTO>;
  createChannel(
    orgId: string,
    input: { name: string; topic?: string },
  ): Promise<ChannelDTO>;
  /** Passo 6 §5: abre-ou-recupera a DM (400 consigo mesmo). */
  openDm(
    orgId: string,
    target: { kind: 'agent' | 'member'; id: string },
  ): Promise<ChannelDTO>;
  /** Passo 6 §5: avança a leitura (204); nunca recua. */
  markRead(orgId: string, channelId: string, messageId: string): Promise<void>;
  /** Passo 6 §5: DMs do agente com outros agentes (somente leitura). */
  agentDms(orgId: string, agentId: string): Promise<AgentDmDTO[]>;
  /** §6: 400 `chief_not_member`. */
  updateChannel(
    orgId: string,
    channelId: string,
    patch: ChannelPatch,
  ): Promise<ChannelDTO>;
  /** Exclusão lógica: 409 `default_channel` para o canal geral, 403 para não dono. */
  deleteChannel(orgId: string, channelId: string): Promise<void>;
  addMember(
    orgId: string,
    channelId: string,
    ref: { kind: 'agent' | 'member'; id: string },
  ): Promise<void>;
  removeMember(
    orgId: string,
    channelId: string,
    kind: 'agent' | 'member',
    id: string,
  ): Promise<void>;
  /** §7: 403 not_allowed; 409 already_decided | expired. */
  decideApproval(
    orgId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
    /** Passo 9 R10: só com `deny`; grava a negação e a regra de forma atômica. */
    opts?: { rememberRule?: string; validity?: '15m' | '1h' | 'run' },
  ): Promise<ApprovalDTO>;
  /** Passo 10 (R16): configuração de navegador e desktop do agente. */
  browserDesktop(orgId: string, agentId: string): Promise<BrowserDesktopDTO>;
  patchBrowserDesktop(
    orgId: string,
    agentId: string,
    patch: { browserEnabled?: boolean; desktopEnabled?: boolean },
  ): Promise<BrowserDesktopDTO>;
  putBrowserDomains(
    orgId: string,
    agentId: string,
    domains: Array<{ domain: string; freeActions: boolean }>,
  ): Promise<unknown>;
  putDesktopApps(
    orgId: string,
    agentId: string,
    apps: Array<{ bundleId: string; name: string }>,
  ): Promise<unknown>;
  resetBrowserProfile(orgId: string, agentId: string): Promise<void>;
  recheckPermissions(orgId: string, machineId: string): Promise<unknown>;
  runScreen(
    orgId: string,
    runId: string,
  ): Promise<{ canControl?: boolean; sessions: ScreenSessionDTO[] }>;
  screenControl(
    orgId: string,
    runId: string,
    body: { sessionId: string; action: 'take' | 'release' },
  ): Promise<{ ok: boolean; controlledBy: string | null }>;
  screenStop(
    orgId: string,
    runId: string,
    body: { sessionId: string },
  ): Promise<{ ok: boolean; ended: boolean }>;
  /** §7: 409 already_answered | expired. */
  answerQuestion(
    orgId: string,
    questionId: string,
    answer: string,
  ): Promise<QuestionDTO>;
  /** Passo 4 §5: tarefas da org (filtros opcionais; `mine` = minhas pendências). */
  tasks(orgId: string, filter?: TaskFilterQuery): Promise<TaskDTO[]>;
  task(
    orgId: string,
    taskId: string,
  ): Promise<{
    task: TaskDTO;
    events: TaskEventDTO[];
    /** Atividade dos agentes na tarefa (opcional até o servidor entregar). */
    messages?: MessageDTO[];
    runs?: RunDTO[];
  }>;
  /** 400 `invalid_body`; 403 `not_channel_member`/`forbidden`. */
  createTask(orgId: string, input: TaskInput): Promise<TaskDTO>;
  /** Pessoa responsável conclui com evidência (403 `forbidden`; 409 `task_closed`). */
  completeTask(
    orgId: string,
    taskId: string,
    input: TaskSubmission,
  ): Promise<TaskDTO>;
  /** Criador/dono manda a árvore para revisão (403 `forbidden`; 409). */
  reviewTask(
    orgId: string,
    taskId: string,
    input: TaskSubmission,
  ): Promise<TaskDTO>;
  /** Execuções da árvore da tarefa (raiz ou subtarefa), com passos. */
  taskRuns?(orgId: string, taskId: string): Promise<TaskRunsDTO>;
  /** 409 `task_closed`. */
  commentTask(orgId: string, taskId: string, body: string): Promise<TaskDTO>;
  /** 403 `forbidden`; 409 `task_closed`. */
  cancelTask(orgId: string, taskId: string): Promise<TaskDTO>;
  /** Passo 12 · 25: conversas do canal, mais novas primeiro. */
  conversations?(orgId: string, channelId: string): Promise<ConversationDTO[]>;
  /** Passo 12 · 25: encerra a conversa ativa; 409 se não está ativa. */
  stopConversation?(
    orgId: string,
    conversationId: string,
  ): Promise<ConversationDTO>;
  /** Passo 12 · 04: reexecuta a run falha do canal (mesma mensagem de origem). */
  retryRun(
    orgId: string,
    runId: string,
  ): Promise<{ run: { id: string; status: string } }>;
  /** Passo 12 · 04: erro da run falha e os passos de erro persistidos. */
  runLog(orgId: string, runId: string): Promise<RunLogDTO>;
  /** Passo 12 · 13: o que precisa da pessoa; `team` só para owner (403 `not_owner`). */
  myDay(orgId: string, scope?: MyDayScope): Promise<MyDayDTO>;
  /** Passo 15 · 08: o que a pessoa pode decidir de um agente ou de uma tarefa (com as descendentes). */
  decisions(orgId: string, of: DecisionsOf): Promise<DecisionsDTO>;
  /** GUI-26: busca global por palavra-chave (mensagens, tarefas e agentes visíveis). */
  search(orgId: string, q: string, limit?: number): Promise<SearchResultsDTO>;
  /** GUI-26: pedidos de aprovação pendentes que a pessoa pode decidir. */
  pendingApprovals(orgId: string): Promise<PendingApprovalDTO[]>;
  /** §7: 400 `invalid_body`; 403 `forbidden`; 409 `task_closed` | `task_active`. */
  updateTask(orgId: string, taskId: string, patch: TaskPatch): Promise<TaskDTO>;
  /** Passo 7 §5: arquivos. Erros: 503 `machine_offline`; 400 `invalid_path`; 404 `not_found`; 413 `too_large`. */
  listFiles(orgId: string, root: FileRoot, path: string): Promise<FileEntry[]>;
  readFile(
    orgId: string,
    root: FileRoot,
    path: string,
  ): Promise<{ contentBase64: string; size: number }>;
  writeFile(
    orgId: string,
    root: FileRoot,
    path: string,
    contentBase64: string,
  ): Promise<void>;
  createDirectory(orgId: string, root: FileRoot, path: string): Promise<void>;
  moveFile(
    orgId: string,
    root: FileRoot,
    from: string,
    to: string,
  ): Promise<void>;
  deleteFile(orgId: string, root: FileRoot, path: string): Promise<void>;
  /** GUI-51: workflows (motor da GUI-49). Opcional para fakes antigos. */
  workflowsApi?: import('../workflows/types').WorkflowApi;
  /** Passo 12 · 14: custo dos agentes visíveis (opcional até o servidor entregar). 400 `invalid_range`. */
  costs?(orgId: string, period: CostPeriod): Promise<CostReportDTO>;
  /** WhatsApp local (GUI-50): pareamento e conversas; só o dono do workspace. */
  whatsapp?: WhatsappApi;
  /** GUI-62: caixa de atendimento sobre o WhatsApp; o membro vê só as conversas dele. */
  inbox?: import('../inbox/types').InboxApi;
  /** Passo 12 · 14: orçamento mensal do agente; 403 `not_agent_owner`, 400 `invalid_budget`. */
  setAgentBudget?(
    orgId: string,
    agentId: string,
    input: BudgetInput,
  ): Promise<BudgetSettingsDTO>;
  /** Passo 12 · 20: tira a pausa do orçamento (quem gerencia o agente); 204. */
  resumeAgentBudget?(orgId: string, agentId: string): Promise<void>;
  /** Passo 12 · 20: orçamento mensal da org (`null` remove); só owner, 400 `invalid_budget`. */
  setOrgBudget?(
    orgId: string,
    monthlyBudgetUsd: number | null,
  ): Promise<{ monthlyBudgetUsd: number | null }>;
}

const rootQuery = (r: FileRoot) =>
  r.kind === 'workspace' ? 'workspace' : `${r.kind}:${r.id}`;
const filesQuery = (r: FileRoot, path: string) =>
  new URLSearchParams({ root: rootQuery(r), path }).toString();

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'include', ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiError(res.status, body?.error?.code, body?.error?.message);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** O contrato não fixa o envelope das respostas: aceita o objeto puro ou `{ [key]: objeto }`. */
export function unwrap<T>(json: unknown, key: string): T {
  if (json && typeof json === 'object' && key in json)
    return (json as Record<string, T>)[key] as T;
  return json as T;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined
    ? {}
    : {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
});

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const fetchApi: ChatApi = {
  me: () => getJson('/api/me'),
  channels: async (orgId) =>
    (
      await getJson<{ channels: ChannelSummary[] }>(
        `/api/orgs/${orgId}/channels`,
      )
    ).channels,
  orgMembers: async (orgId) =>
    (
      await getJson<{ members: { id: string; name: string }[] }>(
        `/api/orgs/${orgId}/members`,
      )
    ).members.map(({ id, name }) => ({ id, name })),
  members: async (orgId, channelId) => {
    const { members } = await getJson<{ members: MemberRef[] }>(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
    );
    return {
      members: members
        .filter((member) => member.kind === 'member')
        .map(({ id, name }) => ({ id, name })),
      agents: members
        .filter((member) => member.kind === 'agent')
        .map(({ id, name, handle }) => ({
          id,
          name,
          handle,
          avatar: null,
        })),
    };
  },
  messages: (orgId, channelId, opts = {}) => {
    const q = new URLSearchParams();
    if (opts.before) q.set('before', opts.before);
    if (opts.limit) q.set('limit', String(opts.limit));
    const qs = q.size ? `?${q}` : '';
    return getJson(`/api/orgs/${orgId}/channels/${channelId}/messages${qs}`);
  },
  post: (orgId, channelId, { files, ...input }) => {
    const url = `/api/orgs/${orgId}/channels/${channelId}/messages`;
    if (!files?.length) return getJson(url, postJson(input));
    const form = new FormData();
    form.set('body', input.body);
    form.set('clientId', input.clientId);
    for (const file of files) form.append('files', file, file.name);
    return getJson(url, { method: 'POST', body: form });
  },
  agents: async (orgId) =>
    unwrap<AgentDTO[]>(await getJson(`/api/orgs/${orgId}/agents`), 'agents'),
  createAgent: async (orgId, input) =>
    unwrap<AgentDTO>(
      await getJson(`/api/orgs/${orgId}/agents`, send('POST', input)),
      'agent',
    ),
  updateAgent: async (orgId, agentId, input) =>
    unwrap<AgentDTO>(
      await getJson(
        `/api/orgs/${orgId}/agents/${agentId}`,
        send('PATCH', input),
      ),
      'agent',
    ),
  deleteAgent: async (orgId, agentId) => {
    await getJson(`/api/orgs/${orgId}/agents/${agentId}`, send('DELETE'));
  },
  teams: async (orgId) =>
    unwrap<TeamDTO[]>(await getJson(`/api/orgs/${orgId}/teams`), 'teams'),
  createTeam: async (orgId, input) =>
    unwrap<TeamDTO>(
      await getJson(`/api/orgs/${orgId}/teams`, send('POST', input)),
      'team',
    ),
  updateTeam: async (orgId, teamId, patch) =>
    unwrap<TeamDTO>(
      await getJson(`/api/orgs/${orgId}/teams/${teamId}`, send('PATCH', patch)),
      'team',
    ),
  deleteTeam: async (orgId, teamId) => {
    await getJson(`/api/orgs/${orgId}/teams/${teamId}`, send('DELETE'));
  },
  mcpServers: async (orgId) =>
    (
      await getJson<{ mcpServers: McpServerDTO[] }>(
        `/api/orgs/${orgId}/mcp-servers`,
      )
    ).mcpServers,
  createMcpServer: (orgId, input) =>
    getJson(`/api/orgs/${orgId}/mcp-servers`, send('POST', input)),
  updateMcpServer: (orgId, id, patch) =>
    getJson(`/api/orgs/${orgId}/mcp-servers/${id}`, send('PATCH', patch)),
  deleteMcpServer: async (orgId, id) => {
    await getJson(`/api/orgs/${orgId}/mcp-servers/${id}`, send('DELETE'));
  },
  connectMcpServer: (orgId, id) =>
    getJson(`/api/orgs/${orgId}/mcp-servers/${id}/connect`, send('POST')),
  cliTools: async (orgId, agentId) =>
    (
      await getJson<{ cliTools: CliToolDTO[] }>(
        `/api/orgs/${orgId}/cli-tools${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`,
      )
    ).cliTools,
  createCliTool: (orgId, input) =>
    getJson(`/api/orgs/${orgId}/cli-tools`, send('POST', input)),
  updateCliTool: (orgId, id, patch) =>
    getJson(`/api/orgs/${orgId}/cli-tools/${id}`, send('PATCH', patch)),
  deleteCliTool: async (orgId, id) => {
    await getJson(`/api/orgs/${orgId}/cli-tools/${id}`, send('DELETE'));
  },
  checkCliTool: (orgId, id, agentId) =>
    getJson(
      `/api/orgs/${orgId}/cli-tools/${id}/check`,
      send('POST', { agentId }),
    ),
  checkCliCommand: async (orgId, agentId, command) =>
    (
      await getJson<{ availability: CliAvailability }>(
        `/api/orgs/${orgId}/cli-tools/check-command`,
        send('POST', { agentId, command }),
      )
    ).availability,
  connectorCatalog: async (orgId, agentId) =>
    (
      await getJson<{ connectors: ConnectorPresetDTO[] }>(
        `/api/orgs/${orgId}/connectors/catalog${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`,
      )
    ).connectors,
  installConnector: (orgId, key, input) =>
    getJson(
      `/api/orgs/${orgId}/connectors/catalog/${encodeURIComponent(key)}/install`,
      send('POST', input),
    ),
  setAgentMcpServers: async (orgId, agentId, serverIds) => {
    await getJson(
      `/api/orgs/${orgId}/agents/${agentId}/mcp-servers`,
      send('PUT', { serverIds }),
    );
  },
  setAgentCliTools: async (orgId, agentId, cliToolIds) => {
    await getJson(
      `/api/orgs/${orgId}/agents/${agentId}/cli-tools`,
      send('PUT', { cliToolIds }),
    );
  },
  agentMemory: async (orgId, agentId) =>
    (
      await getJson<{ memory: string }>(
        `/api/orgs/${orgId}/agents/${agentId}/memory`,
      )
    ).memory,
  setAgentMemory: async (orgId, agentId, memory) =>
    (
      await getJson<{ memory: string }>(
        `/api/orgs/${orgId}/agents/${agentId}/memory`,
        send('PATCH', { memory }),
      )
    ).memory,
  teamMemory: async (orgId, teamId) =>
    (
      await getJson<{ memory: string }>(
        `/api/orgs/${orgId}/teams/${teamId}/memory`,
      )
    ).memory,
  setTeamMemory: async (orgId, teamId, memory) =>
    (
      await getJson<{ memory: string }>(
        `/api/orgs/${orgId}/teams/${teamId}/memory`,
        send('PATCH', { memory }),
      )
    ).memory,
  skills: async (orgId) =>
    unwrap<SkillDTO[]>(await getJson(`/api/orgs/${orgId}/skills`), 'skills'),
  agentSkills: async (orgId, agentId) =>
    unwrap<SkillDTO[]>(
      await getJson(`/api/orgs/${orgId}/agents/${agentId}/skills`),
      'skills',
    ),
  teamSkills: async (orgId, teamId) =>
    unwrap<SkillDTO[]>(
      await getJson(`/api/orgs/${orgId}/teams/${teamId}/skills`),
      'skills',
    ),
  skillContent: async (orgId, skillId) =>
    (
      await getJson<{ instructionsMarkdown: string }>(
        `/api/orgs/${orgId}/skills/${skillId}/content`,
      )
    ).instructionsMarkdown,
  skillFiles: async (orgId, skillId) =>
    (
      await getJson<{ files: SkillFileRef[] }>(
        `/api/orgs/${orgId}/skills/${skillId}/files`,
      )
    ).files,
  createSkill: (orgId, input) =>
    getJson(`/api/orgs/${orgId}/skills`, send('POST', input)),
  updateSkill: (orgId, skillId, patch) =>
    getJson(`/api/orgs/${orgId}/skills/${skillId}`, send('PATCH', patch)),
  setSkillTargets: (orgId, skillId, targets) =>
    getJson(
      `/api/orgs/${orgId}/skills/${skillId}/targets`,
      send('PUT', targets),
    ),
  setSkillAgents: (orgId, skillId, agentIds) =>
    getJson(
      `/api/orgs/${orgId}/skills/${skillId}/agents`,
      send('PUT', { agentIds }),
    ),
  importSkillZip: (orgId, file, agentIds) => {
    const form = new FormData();
    form.append('file', file);
    form.append('agentIds', JSON.stringify(agentIds));
    return getJson(`/api/orgs/${orgId}/skills/import-zip`, {
      method: 'POST',
      body: form,
    });
  },
  importSkillDirectory: (orgId, entries, agentIds) => {
    const form = new FormData();
    for (const e of entries) form.append('files', e.file);
    form.append('paths', JSON.stringify(entries.map((e) => e.path)));
    form.append('agentIds', JSON.stringify(agentIds));
    return getJson(`/api/orgs/${orgId}/skills/import-directory`, {
      method: 'POST',
      body: form,
    });
  },
  agentGoals: async (orgId, agentId) =>
    unwrap<GoalDTO[]>(
      await getJson(`/api/orgs/${orgId}/agents/${agentId}/goals`),
      'goals',
    ),
  createGoal: async (orgId, agentId, text) =>
    unwrap<GoalDTO>(
      await getJson(
        `/api/orgs/${orgId}/agents/${agentId}/goals`,
        send('POST', { text }),
      ),
      'goal',
    ),
  updateGoal: async (orgId, agentId, goalId, patch) =>
    unwrap<GoalDTO>(
      await getJson(
        `/api/orgs/${orgId}/agents/${agentId}/goals/${goalId}`,
        send('PATCH', patch),
      ),
      'goal',
    ),
  deleteGoal: async (orgId, agentId, goalId) => {
    await getJson(
      `/api/orgs/${orgId}/agents/${agentId}/goals/${goalId}`,
      send('DELETE'),
    );
  },
  agentRules: async (orgId, agentId) =>
    unwrap<RuleDTO[]>(
      await getJson(`/api/orgs/${orgId}/agents/${agentId}/rules`),
      'rules',
    ),
  createRule: async (orgId, agentId, text) =>
    unwrap<RuleDTO>(
      await getJson(
        `/api/orgs/${orgId}/agents/${agentId}/rules`,
        send('POST', { text }),
      ),
      'rule',
    ),
  updateRule: async (orgId, agentId, ruleId, text) =>
    unwrap<RuleDTO>(
      await getJson(
        `/api/orgs/${orgId}/agents/${agentId}/rules/${ruleId}`,
        send('PATCH', { text }),
      ),
      'rule',
    ),
  deleteRule: async (orgId, agentId, ruleId) => {
    await getJson(
      `/api/orgs/${orgId}/agents/${agentId}/rules/${ruleId}`,
      send('DELETE'),
    );
  },
  deleteSkill: async (orgId, skillId) => {
    await getJson(`/api/orgs/${orgId}/skills/${skillId}`, send('DELETE'));
  },
  orgSettings: async (orgId) =>
    unwrap<OrgSettings>(
      await getJson(`/api/orgs/${orgId}/settings`),
      'settings',
    ),
  updateOrgSettings: async (orgId, patch) =>
    unwrap<OrgSettings>(
      await getJson(`/api/orgs/${orgId}/settings`, send('PATCH', patch)),
      'settings',
    ),
  routines: async (orgId) =>
    unwrap<RoutineDTO[]>(
      await getJson(`/api/orgs/${orgId}/routines`),
      'routines',
    ),
  routine: async (orgId, routineId) =>
    unwrap<RoutineDTO>(
      await getJson(`/api/orgs/${orgId}/routines/${routineId}`),
      'routine',
    ),
  createRoutine: (orgId, input) =>
    getJson(`/api/orgs/${orgId}/routines`, send('POST', input)),
  updateRoutine: async (orgId, routineId, patch) =>
    unwrap<RoutineDTO>(
      await getJson(
        `/api/orgs/${orgId}/routines/${routineId}`,
        send('PATCH', patch),
      ),
      'routine',
    ),
  deleteRoutine: async (orgId, routineId) => {
    await getJson(`/api/orgs/${orgId}/routines/${routineId}`, send('DELETE'));
  },
  pauseRoutine: async (orgId, routineId) =>
    unwrap<RoutineDTO>(
      await getJson(
        `/api/orgs/${orgId}/routines/${routineId}/pause`,
        send('POST'),
      ),
      'routine',
    ),
  resumeRoutine: async (orgId, routineId) =>
    unwrap<RoutineDTO>(
      await getJson(
        `/api/orgs/${orgId}/routines/${routineId}/resume`,
        send('POST'),
      ),
      'routine',
    ),
  runRoutine: async (orgId, routineId) =>
    unwrap<RoutineRunDTO>(
      await getJson(
        `/api/orgs/${orgId}/routines/${routineId}/run`,
        send('POST'),
      ),
      'run',
    ),
  routineRuns: async (orgId, routineId) =>
    unwrap<RoutineRunDTO[]>(
      await getJson(`/api/orgs/${orgId}/routines/${routineId}/runs`),
      'runs',
    ),
  routineDeliveries: async (orgId, routineId) =>
    unwrap<WebhookDeliveryDTO[]>(
      await getJson(`/api/orgs/${orgId}/routines/${routineId}/deliveries`),
      'deliveries',
    ),
  rotateWebhookSecret: async (orgId, routineId) =>
    (
      await getJson<{ webhookSecret: string }>(
        `/api/orgs/${orgId}/routines/${routineId}/webhook-secret/rotate`,
        send('POST'),
      )
    ).webhookSecret,
  addSkillFile: (orgId, skillId, name, contentBase64) =>
    getJson(
      `/api/orgs/${orgId}/skills/${skillId}/files`,
      send('POST', { name, contentBase64 }),
    ),
  deleteSkillFile: async (orgId, skillId, fileId) => {
    await getJson(
      `/api/orgs/${orgId}/skills/${skillId}/files/${fileId}`,
      send('DELETE'),
    );
  },
  addTeamMember: async (orgId, teamId, agentId) =>
    unwrap<TeamDTO>(
      await getJson(
        `/api/orgs/${orgId}/teams/${teamId}/members/${agentId}`,
        send('POST'),
      ),
      'team',
    ),
  removeTeamMember: async (orgId, teamId, agentId) =>
    unwrap<TeamDTO>(
      await getJson(
        `/api/orgs/${orgId}/teams/${teamId}/members/${agentId}`,
        send('DELETE'),
      ),
      'team',
    ),
  createChannel: async (orgId, input) =>
    unwrap<ChannelDTO>(
      await getJson(`/api/orgs/${orgId}/channels`, send('POST', input)),
      'channel',
    ),
  openDm: async (orgId, target) =>
    unwrap<ChannelDTO>(
      await getJson(`/api/orgs/${orgId}/dms`, send('POST', target)),
      'channel',
    ),
  markRead: async (orgId, channelId, messageId) => {
    await getJson(
      `/api/orgs/${orgId}/channels/${channelId}/read`,
      send('POST', { messageId }),
    );
  },
  agentDms: async (orgId, agentId) =>
    (
      await getJson<{ dms: AgentDmDTO[] }>(
        `/api/orgs/${orgId}/agents/${agentId}/dms`,
      )
    ).dms,
  updateChannel: async (orgId, channelId, patch) =>
    unwrap<ChannelDTO>(
      await getJson(
        `/api/orgs/${orgId}/channels/${channelId}`,
        send('PATCH', patch),
      ),
      'channel',
    ),
  deleteChannel: async (orgId, channelId) => {
    await getJson(`/api/orgs/${orgId}/channels/${channelId}`, send('DELETE'));
  },
  addMember: async (orgId, channelId, ref) => {
    await getJson(
      `/api/orgs/${orgId}/channels/${channelId}/members`,
      send('POST', ref),
    );
  },
  removeMember: async (orgId, channelId, kind, id) => {
    await getJson(
      `/api/orgs/${orgId}/channels/${channelId}/members/${kind}/${id}`,
      send('DELETE'),
    );
  },
  decideApproval: async (orgId, approvalId, decision, opts) =>
    (
      await getJson<{ approval: ApprovalDTO }>(
        `/api/orgs/${orgId}/approvals/${approvalId}/decision`,
        postJson({
          decision,
          ...(opts?.rememberRule ? { rememberRule: opts.rememberRule } : {}),
          ...(opts?.validity ? { validity: opts.validity } : {}),
        }),
      )
    ).approval,
  browserDesktop: (orgId, agentId) =>
    getJson(`/api/orgs/${orgId}/agents/${agentId}/browser-desktop`),
  patchBrowserDesktop: (orgId, agentId, patch) =>
    getJson(
      `/api/orgs/${orgId}/agents/${agentId}/browser-desktop`,
      send('PATCH', patch),
    ),
  putBrowserDomains: (orgId, agentId, domains) =>
    getJson(
      `/api/orgs/${orgId}/agents/${agentId}/browser-desktop/browser-domains`,
      send('PUT', { domains }),
    ),
  putDesktopApps: (orgId, agentId, apps) =>
    getJson(
      `/api/orgs/${orgId}/agents/${agentId}/browser-desktop/desktop-apps`,
      send('PUT', { apps }),
    ),
  resetBrowserProfile: async (orgId, agentId) => {
    await getJson(
      `/api/orgs/${orgId}/agents/${agentId}/browser-desktop/browser-profile/reset`,
      send('POST'),
    );
  },
  recheckPermissions: (orgId, machineId) =>
    getJson(
      `/api/orgs/${orgId}/machines/${machineId}/permissions/recheck`,
      send('POST'),
    ),
  runScreen: (orgId, runId) =>
    getJson(`/api/orgs/${orgId}/runs/${runId}/screen`),
  screenControl: (orgId, runId, body) =>
    getJson(`/api/orgs/${orgId}/runs/${runId}/screen/control`, postJson(body)),
  screenStop: (orgId, runId, body) =>
    getJson(`/api/orgs/${orgId}/runs/${runId}/screen/stop`, postJson(body)),
  answerQuestion: async (orgId, questionId, answer) =>
    (
      await getJson<{ question: QuestionDTO }>(
        `/api/orgs/${orgId}/questions/${questionId}/answer`,
        postJson({ answer }),
      )
    ).question,
  tasks: async (orgId, filter = {}) => {
    const q = new URLSearchParams();
    if (filter.channelId) q.set('channelId', filter.channelId);
    if (filter.status) q.set('status', filter.status);
    if (filter.mine) q.set('mine', '1');
    if (filter.assignee) {
      q.set('assigneeKind', filter.assignee.kind);
      q.set('assigneeId', filter.assignee.id);
    }
    if (filter.includeSubtasks) q.set('includeSubtasks', '1');
    if (filter.parentTaskId) q.set('parentTaskId', filter.parentTaskId);
    const qs = q.size ? `?${q}` : '';
    return (
      await getJson<{ tasks: TaskDTO[] }>(`/api/orgs/${orgId}/tasks${qs}`)
    ).tasks;
  },
  task: (orgId, taskId) => getJson(`/api/orgs/${orgId}/tasks/${taskId}`),
  taskRuns: (orgId, taskId) =>
    getJson(`/api/orgs/${orgId}/tasks/${taskId}/runs`),
  createTask: async (orgId, input) =>
    (
      await getJson<{ task: TaskDTO }>(
        `/api/orgs/${orgId}/tasks`,
        postJson(input),
      )
    ).task,
  completeTask: async (orgId, taskId, input) =>
    (
      await getJson<{ task: TaskDTO }>(
        `/api/orgs/${orgId}/tasks/${taskId}/complete`,
        postJson(input),
      )
    ).task,
  reviewTask: async (orgId, taskId, input) =>
    (
      await getJson<{ task: TaskDTO }>(
        `/api/orgs/${orgId}/tasks/${taskId}/review`,
        postJson(input),
      )
    ).task,
  commentTask: async (orgId, taskId, body) =>
    (
      await getJson<{ task: TaskDTO }>(
        `/api/orgs/${orgId}/tasks/${taskId}/comments`,
        postJson({ body }),
      )
    ).task,
  updateTask: async (orgId, taskId, patch) =>
    (
      await getJson<{ task: TaskDTO }>(`/api/orgs/${orgId}/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
    ).task,
  cancelTask: async (orgId, taskId) =>
    (
      await getJson<{ task: TaskDTO }>(
        `/api/orgs/${orgId}/tasks/${taskId}/cancel`,
        postJson({}),
      )
    ).task,
  conversations: async (orgId, channelId) =>
    (
      await getJson<{ conversations: ConversationDTO[] }>(
        `/api/orgs/${orgId}/channels/${channelId}/conversations`,
      )
    ).conversations,
  stopConversation: async (orgId, conversationId) =>
    (
      await getJson<{ conversation: ConversationDTO }>(
        `/api/orgs/${orgId}/conversations/${conversationId}/stop`,
        postJson({}),
      )
    ).conversation,
  retryRun: (orgId, runId) =>
    getJson(`/api/orgs/${orgId}/runs/${runId}/retry`, postJson({})),
  runLog: (orgId, runId) => getJson(`/api/orgs/${orgId}/runs/${runId}/log`),
  decisions: (orgId, of) =>
    getJson(`/api/orgs/${orgId}/decisions?${new URLSearchParams(of)}`),
  myDay: (orgId, scope = 'me') =>
    getJson(`/api/orgs/${orgId}/my-day?scope=${scope}`),
  search: (orgId, q, limit) =>
    getJson(
      `/api/orgs/${orgId}/search?${new URLSearchParams({
        q,
        ...(limit ? { limit: String(limit) } : {}),
      })}`,
    ),
  pendingApprovals: async (orgId) =>
    (
      await getJson<{ approvals: PendingApprovalDTO[] }>(
        `/api/orgs/${orgId}/approvals/pending`,
      )
    ).approvals,
  listFiles: async (orgId, root, path) =>
    (
      await getJson<{ entries: FileEntry[] }>(
        `/api/orgs/${orgId}/files?${filesQuery(root, path)}`,
      )
    ).entries,
  readFile: (orgId, root, path) =>
    getJson(`/api/orgs/${orgId}/files/content?${filesQuery(root, path)}`),
  writeFile: async (orgId, root, path, contentBase64) => {
    await getJson(
      `/api/orgs/${orgId}/files/content`,
      send('PUT', { root: rootQuery(root), path, contentBase64 }),
    );
  },
  createDirectory: async (orgId, root, path) => {
    await getJson(
      `/api/orgs/${orgId}/files/directories`,
      send('POST', { root: rootQuery(root), path }),
    );
  },
  moveFile: async (orgId, root, from, to) => {
    await getJson(
      `/api/orgs/${orgId}/files/move`,
      send('POST', { root: rootQuery(root), from, to }),
    );
  },
  deleteFile: async (orgId, root, path) => {
    await getJson(
      `/api/orgs/${orgId}/files?${filesQuery(root, path)}`,
      send('DELETE'),
    );
  },
  whatsapp: fetchWhatsappApi,
  inbox: fetchInboxApi,
  workflowsApi: {
    workflows: async (orgId) =>
      (await getJson<{ workflows: never[] }>(`/api/orgs/${orgId}/workflows`))
        .workflows,
    workflow: (orgId, id) => getJson(`/api/orgs/${orgId}/workflows/${id}`),
    createWorkflow: (orgId, input) =>
      getJson(`/api/orgs/${orgId}/workflows`, postJson(input)),
    publishWorkflow: async (orgId, id, definition) =>
      (
        await getJson<{ version: never }>(
          `/api/orgs/${orgId}/workflows/${id}/versions`,
          postJson({ definition }),
        )
      ).version,
    startWorkflowRun: async (orgId, id, input, options) =>
      (
        await getJson<{ run: never }>(
          `/api/orgs/${orgId}/workflows/${id}/runs`,
          postJson({
            ...(input ? { input } : {}),
            ...(options?.rehearsal ? { rehearsal: true } : {}),
          }),
        )
      ).run,
    rehearsalReport: async (orgId, runId) =>
      (
        await getJson<{ writes: never[] }>(
          `/api/orgs/${orgId}/workflow-runs/${runId}/rehearsal`,
        )
      ).writes,
    workflowRuns: async (orgId, id) =>
      (
        await getJson<{ runs: never[] }>(
          `/api/orgs/${orgId}/workflows/${id}/runs`,
        )
      ).runs,
    workflowRun: (orgId, runId) =>
      getJson(`/api/orgs/${orgId}/workflow-runs/${runId}`),
    retryWorkflowStep: async (orgId, runId, stepId) =>
      (
        await getJson<{ run: never }>(
          `/api/orgs/${orgId}/workflow-runs/${runId}/steps/${stepId}/retry`,
          postJson({}),
        )
      ).run,
    decideApproval: async (orgId, approvalId, decision) => {
      await getJson(
        `/api/orgs/${orgId}/approvals/${approvalId}/decision`,
        postJson({ decision }),
      );
    },
    workflowDrafts: async (orgId) =>
      (await getJson<{ drafts: never[] }>(`/api/orgs/${orgId}/workflow-drafts`))
        .drafts,
    workflowDraft: (orgId, draftId) =>
      getJson(`/api/orgs/${orgId}/workflow-drafts/${draftId}`),
    publishWorkflowDraft: (orgId, draftId) =>
      getJson(
        `/api/orgs/${orgId}/workflow-drafts/${draftId}/publish`,
        postJson({}),
      ),
    discardWorkflowDraft: async (orgId, draftId) => {
      await getJson(
        `/api/orgs/${orgId}/workflow-drafts/${draftId}/discard`,
        postJson({}),
      );
    },
  },
  costs: (orgId, period) =>
    getJson(`/api/orgs/${orgId}/costs?period=${encodeURIComponent(period)}`),
  setAgentBudget: async (orgId, agentId, input) =>
    unwrap<BudgetSettingsDTO>(
      await getJson(
        `/api/orgs/${orgId}/agents/${agentId}/budget`,
        send('PATCH', input),
      ),
      'budget',
    ),
  resumeAgentBudget: async (orgId, agentId) => {
    await getJson(
      `/api/orgs/${orgId}/agents/${agentId}/budget/resume`,
      send('POST'),
    );
  },
  setOrgBudget: async (orgId, monthlyBudgetUsd) =>
    unwrap<{ monthlyBudgetUsd: number | null }>(
      await getJson(
        `/api/orgs/${orgId}/budget`,
        send('PATCH', { monthlyBudgetUsd }),
      ),
      'budget',
    ),
};
