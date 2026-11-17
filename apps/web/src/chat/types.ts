export type RunErrorCode =
  | 'machine_offline'
  | 'cli_missing'
  | 'cli_not_logged_in'
  | 'plan_limit'
  | 'session_lost'
  | 'timeout'
  | 'crashed'
  | 'canceled'
  | 'protocol'
  | 'empty_reply'
  | 'unknown'
  | 'stale';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'waiting_input'
  | 'waiting_agents'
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

export type MessageDTO = {
  id: string;
  channelId: string;
  body: string;
  hop: number;
  createdAt: string;
  clientId: string | null;
  author: MessageAuthor;
  runId: string | null;
  /** Raiz da cadeia (§6); opcional para tolerar servidor anterior ao passo 3. */
  rootMessageId?: string | null;
};

export type RunReason = 'mention' | 'chief' | 'handoff';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type AgentDTO = {
  id: string;
  handle: string;
  name: string;
  description: string;
  instructions: string;
  model: string | null;
  effort: Effort | null;
  role: 'agent' | 'workspace_bot';
  avatar: unknown | null;
  machineId: string | null;
  createdAt: string;
};

export type ChannelDTO = {
  id: string;
  name: string;
  topic: string;
  chiefAgentId: string | null;
  agentsAlwaysReply: boolean;
  createdAt: string;
};

export type MemberRef =
  | { kind: 'member'; id: string; name: string }
  | {
      kind: 'agent';
      id: string;
      handle: string;
      name: string;
      role: 'agent' | 'workspace_bot';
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
  /** ISO do servidor; só o mais novo vale. Opcional até o servidor entregar (contrato §7). */
  updatedAt?: string;
};

export type StepDTO = {
  runId: string;
  channelId: string;
  seq: number;
  kind: 'tool_call' | 'tool_result' | 'delegate' | 'silent';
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
  channelId: string;
  title: string;
  detail: string;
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

/** Eventos do time (§6): atualizam o cache do TanStack Query, não o store do canal. */
export type TeamEvent =
  | { type: 'channel.created'; channel: ChannelDTO }
  | { type: 'channel.updated'; channel: ChannelDTO }
  | { type: 'channel.members'; channelId: string; members: MemberRef[] }
  | { type: 'agent.updated'; agent: AgentDTO }
  | { type: 'agent.deleted'; agentId: string };

export type ChannelEvent =
  | { type: 'message.created'; message: MessageDTO }
  | { type: 'run.updated'; run: RunDTO }
  | { type: 'run.delta'; runId: string; channelId: string; text: string }
  | { type: 'run.step'; step: StepDTO }
  | { type: 'approval.updated'; approval: ApprovalDTO }
  | { type: 'question.updated'; question: QuestionDTO };

export type ServerEvent = ChannelEvent | TeamEvent;

export const isTeamEvent = (e: ServerEvent): e is TeamEvent =>
  e.type.startsWith('channel.') || e.type.startsWith('agent.');
