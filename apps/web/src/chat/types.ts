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

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled';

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
};

export type ServerEvent =
  | { type: 'message.created'; message: MessageDTO }
  | { type: 'run.updated'; run: RunDTO }
  | { type: 'run.delta'; runId: string; channelId: string; text: string };
