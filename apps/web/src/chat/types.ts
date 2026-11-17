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
};

export type RunDTO = {
  id: string;
  agentId: string;
  channelId: string;
  triggerMessageId: string;
  status: RunStatus;
  errorCode: RunErrorCode | null;
  /** ISO do servidor; só o mais novo vale. Opcional até o servidor entregar (contrato §7). */
  updatedAt?: string;
};

export type StepDTO = {
  runId: string;
  channelId: string;
  seq: number;
  kind: 'tool_call' | 'tool_result';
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

export type ServerEvent =
  | { type: 'message.created'; message: MessageDTO }
  | { type: 'run.updated'; run: RunDTO }
  | { type: 'run.delta'; runId: string; channelId: string; text: string }
  | { type: 'run.step'; step: StepDTO }
  | { type: 'approval.updated'; approval: ApprovalDTO }
  | { type: 'question.updated'; question: QuestionDTO };
