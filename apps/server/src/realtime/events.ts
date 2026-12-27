import type { EngineEvent } from '@agents-yard/engine';

export type EventReference =
  | { type: 'routine.updated'; orgId: string; routineId: string }
  | {
      type: 'webhook.delivery';
      orgId: string;
      routineId: string;
      deliveryId: string;
      status: string;
    }
  | {
      type: 'routine.run';
      orgId: string;
      routineId: string;
      runId: string;
      taskId: string | null;
      status: 'created' | 'failed' | 'skipped';
    }
  | {
      type: 'message.created';
      orgId: string;
      channelId: string | null;
      messageId: string;
      taskId?: string | null;
    }
  | {
      type: 'run.updated';
      orgId: string;
      channelId: string | null;
      runId: string;
      taskId?: string | null;
    }
  | {
      type: 'task.updated';
      orgId: string;
      channelId: string | null;
      taskId: string;
    }
  | {
      type: 'task.overdue';
      orgId: string;
      channelId: string | null;
      taskId: string;
    }
  | {
      type: 'task.event';
      orgId: string;
      channelId: string | null;
      taskId: string;
      eventId: string;
    }
  | {
      type: 'task.runs.updated';
      orgId: string;
      rootTaskId: string;
      taskId: string;
      runId: string;
    }
  | {
      type: 'approval.updated';
      orgId: string;
      channelId: string | null;
      taskId: string | null;
      approvalId: string;
    }
  | {
      type: 'question.updated';
      orgId: string;
      channelId: string | null;
      taskId: string | null;
      questionId: string;
    }
  | {
      type: 'conversation.updated';
      orgId: string;
      channelId: string;
      conversationId: string;
    }
  | {
      type: 'channel.created' | 'channel.updated' | 'channel.members';
      orgId: string;
      channelId: string;
    }
  | {
      type: 'channel.unread';
      orgId: string;
      channelId: string;
      memberId: string;
      unread: number;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: string;
      kind: 'dm';
      channelId: string;
      from: import('@agents-yard/engine').MemberRef;
      preview: string;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: string;
      kind:
        | 'task_done'
        | 'task_blocked'
        | 'task_cancelled'
        | 'task_due'
        | 'task_overdue';
      channelId: string | null;
      taskId: string;
      title: string;
    }
  | {
      type: 'notification';
      orgId: string;
      memberId: null;
      kind: 'task_overdue';
      channelId: string;
      taskId: string;
      title: string;
    }
  | {
      type: 'agent.updated' | 'agent.deleted';
      orgId: string;
      agentId: string;
    }
  | {
      /** Passo 12 · 20: o motor pausou o agente por orçamento (vira push). */
      type: 'agent.budget_paused';
      orgId: string;
      agentId: string;
      scope: 'agent' | 'run' | 'org';
    }
  | { type: 'mcp_oauth.updated'; orgId: string; mcpServerId: string }
  | {
      type: 'agent.files_migration_conflict';
      orgId: string;
      agentId: string;
      legacyPath: string;
      activePath: string;
    }
  | {
      type: 'file.changed';
      orgId: string;
      root: import('@agents-yard/protocol').FsRoot;
      path: string;
      action: 'write' | 'mkdir' | 'move' | 'delete';
    }
  | { type: 'agent.activity'; orgId: string; agentId: string }
  | { type: 'models.updated'; orgId: string }
  | { type: 'team.updated'; orgId: string; teamId: string }
  | { type: 'team.deleted'; orgId: string; teamId: string }
  | { type: 'skill.updated' | 'skill.deleted'; orgId: string; skillId: string }
  | {
      type: 'agent.rule.updated';
      orgId: string;
      agentId: string;
      ruleId: string;
    }
  | {
      type: 'agent.goal.updated';
      orgId: string;
      agentId: string;
      goalId: string;
    }
  | {
      type: 'mcp_server.updated' | 'mcp_server.deleted';
      orgId: string;
      mcpServerId: string;
    }
  | {
      type: 'cli_tool.updated' | 'cli_tool.deleted';
      orgId: string;
      cliToolId: string;
    }
  | {
      type: 'screen.event';
      orgId: string;
      event: import('@agents-yard/engine').ScreenEvent;
    }
  /** WhatsApp · fatia 1 (R10): algo mudou nas conversas ou na conexão; só ids, só para donos. */
  | { type: 'whatsapp.updated'; orgId: string; conversationId: string | null }
  /** GUI-55 (R5): mensagem que precisa do dono; só ids, para o push. */
  | {
      type: 'whatsapp.attention';
      orgId: string;
      conversationId: string;
      messageId: string;
    }
  /** GUI-62 (R4): prazo de resposta vencido na caixa de atendimento; para o push do responsável. */
  | {
      type: 'whatsapp.inbox_overdue';
      orgId: string;
      conversationId: string;
      memberIds: string[];
    };
export interface EventBus {
  publish(reference: EventReference): Promise<void>;
  subscribe(
    listener: (reference: EventReference) => void | Promise<void>,
    options?: {
      /** Chamado quando a escuta volta após uma queda: eventos podem ter se perdido. */
      onReconnect?: () => void;
    },
  ): Promise<() => Promise<void>>;
}
export function createMemoryEventBus(): EventBus {
  const listeners = new Set<(ref: EventReference) => void | Promise<void>>();
  return {
    async publish(reference) {
      for (const listener of listeners) await listener(reference);
    },
    async subscribe(listener) {
      listeners.add(listener);
      return async () => {
        listeners.delete(listener);
      };
    },
  };
}
type PgClientLike = {
  query(text: string, values?: unknown[]): Promise<unknown>;
  on(
    event: 'notification',
    listener: (message: { channel?: string; payload?: string }) => void,
  ): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'end', listener: () => void): void;
  removeListener(
    event: 'notification',
    listener: (message: { channel?: string; payload?: string }) => void,
  ): void;
  removeListener(event: 'error', listener: (error: Error) => void): void;
  removeListener(event: 'end', listener: () => void): void;
  release(): void;
};
type PgPoolLike = { connect(): Promise<PgClientLike> };
export type PgEventBusOptions = {
  backoff?: (attempt: number) => number;
  sleep?: (milliseconds: number) => Promise<void>;
};
export function createPgEventBus(
  pool: PgPoolLike,
  {
    backoff = (attempt) => Math.min(100 * 2 ** attempt, 5_000),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }: PgEventBusOptions = {},
): EventBus {
  return {
    async publish(reference) {
      const client = await pool.connect();
      try {
        await client.query('select pg_notify($1, $2)', [
          'agents_yard_events',
          JSON.stringify(reference),
        ]);
      } finally {
        client.release();
      }
    },
    async subscribe(listener, options = {}) {
      let active = true;
      let client: PgClientLike | undefined;
      let reconnecting: Promise<void> | undefined;
      let attempt = 0;
      const releaseOnce = (target: PgClientLike) => {
        if (released.has(target)) return;
        released.add(target);
        target.release();
      };
      const released = new WeakSet<PgClientLike>();
      const connectionHandlers = new WeakMap<
        PgClientLike,
        { error: (error: Error) => void; end: () => void }
      >();
      const onNotification = (message: {
        channel?: string;
        payload?: string;
      }) => {
        if (message.channel !== 'agents_yard_events' || !message.payload)
          return;
        try {
          const data = JSON.parse(message.payload) as EventReference;
          if (
            [
              'message.created',
              'run.updated',
              'task.updated',
              'task.overdue',
              'routine.updated',
              'routine.run',
              'webhook.delivery',
              'task.event',
              'task.runs.updated',
              'approval.updated',
              'question.updated',
              'conversation.updated',
              'channel.created',
              'channel.updated',
              'channel.members',
              'channel.unread',
              'notification',
              'agent.updated',
              'agent.deleted',
              'agent.activity',
              'team.updated',
              'team.deleted',
              'skill.updated',
              'skill.deleted',
              'agent.rule.updated',
              'agent.goal.updated',
              'mcp_server.updated',
              'mcp_server.deleted',
              'cli_tool.updated',
              'cli_tool.deleted',
              'file.changed',
              'agent.files_migration_conflict',
              'whatsapp.updated',
              'whatsapp.attention',
              'whatsapp.inbox_overdue',
            ].includes(data.type)
          )
            void Promise.resolve()
              .then(() => listener(data))
              .catch(() => {
                /* Uma entrega que falha não pode derrubar o processo. */
              });
        } catch {
          /* Ignore malformed notifications. */
        }
      };
      const detach = (target: PgClientLike) => {
        const handlers = connectionHandlers.get(target);
        target.removeListener('notification', onNotification);
        if (handlers) {
          target.removeListener('error', handlers.error);
          target.removeListener('end', handlers.end);
        }
      };
      let onFailure: (target: PgClientLike) => void = () => {};
      const connectAndListen = async () => {
        const target = await pool.connect();
        if (!active) {
          releaseOnce(target);
          return;
        }
        const handlers = {
          error: (_error: Error) => onFailure(target),
          end: () => onFailure(target),
        };
        connectionHandlers.set(target, handlers);
        target.on('notification', onNotification);
        target.on('error', handlers.error);
        target.on('end', handlers.end);
        try {
          await target.query('LISTEN agents_yard_events');
        } catch (error) {
          detach(target);
          releaseOnce(target);
          throw error;
        }
        // Só vira o client ativo depois do LISTEN: uma queda durante o LISTEN
        // não dispara reconexão em paralelo (onFailure exige client === target).
        if (!active) {
          detach(target);
          try {
            await target.query('UNLISTEN agents_yard_events');
          } finally {
            releaseOnce(target);
          }
          return;
        }
        client = target;
      };
      const reconnect = () => {
        if (!active || reconnecting) return;
        reconnecting = (async () => {
          while (active && !client) {
            await sleep(backoff(attempt++));
            if (!active || client) break;
            try {
              await connectAndListen();
              if (client) {
                attempt = 0;
                options.onReconnect?.();
              }
            } catch {
              // Keep retrying until unsubscribe; the next delay grows via backoff.
            }
          }
        })().finally(() => {
          reconnecting = undefined;
        });
      };
      onFailure = (target) => {
        if (!target || client !== target) return;
        client = undefined;
        detach(target);
        try {
          releaseOnce(target);
        } catch {
          /* A dropped client may already be released. */
        }
        reconnect();
      };
      await connectAndListen();
      return async () => {
        if (!active) return;
        active = false;
        const target = client;
        client = undefined;
        if (!target) return;
        detach(target);
        try {
          await target.query('UNLISTEN agents_yard_events');
        } finally {
          releaseOnce(target);
        }
      };
    },
  };
}
/** GUI-24 R3: passos que mudam o que o agente está fazendo (abre ou fecha uma ferramenta). */
const ACTIVITY_STEP_KINDS = new Set(['tool_call', 'tool_result']);

export type RunOwnerResolver = (
  runId: string,
) => Promise<{ orgId: string; agentId: string } | undefined>;

/** Publica `agent.activity` quando um passo abre ou fecha uma ferramenta (gateway e engine). */
export async function publishStepActivity(
  bus: EventBus,
  step: { runId: string; kind: string },
  resolveRunOwner: RunOwnerResolver,
) {
  if (!ACTIVITY_STEP_KINDS.has(step.kind)) return;
  const owner = await resolveRunOwner(step.runId);
  if (owner)
    await bus.publish({
      type: 'agent.activity',
      orgId: owner.orgId,
      agentId: owner.agentId,
    });
}

export type TaskAgentResolver = (
  orgId: string,
  taskId: string,
) => Promise<string | undefined>;

/**
 * GUI-24 R3b: depois de `task.updated` de uma tarefa atribuída a um agente, publica também
 * `agent.activity` desse agente (o "bloqueado" depende do status da tarefa). Fica no barramento
 * para cobrir engine, gateway e rotas num ponto só.
 */
export function withTaskAgentActivity<T extends EventBus>(
  bus: T,
  resolveTaskAgent: TaskAgentResolver,
): T {
  return {
    ...bus,
    async publish(reference: EventReference) {
      await bus.publish(reference);
      if (reference.type !== 'task.updated') return;
      const agentId = await resolveTaskAgent(reference.orgId, reference.taskId);
      if (agentId)
        await bus.publish({
          type: 'agent.activity',
          orgId: reference.orgId,
          agentId,
        });
    },
  };
}

export function createEngineEvents(
  bus: EventBus,
  publishDelta: (
    event: Extract<EngineEvent, { type: 'run.delta' }>,
  ) => void | Promise<void>,
  publishStep: (
    _event: Extract<EngineEvent, { type: 'run.step' }>,
  ) => void | Promise<void> = async () => {},
  resolveRunAgentId?: (
    orgId: string,
    runId: string,
  ) => Promise<string | undefined>,
  resolveRunOwner?: RunOwnerResolver,
) {
  return {
    async publish(event: EngineEvent) {
      if (event.type === 'run.delta') return publishDelta(event);
      if (event.type === 'run.step') {
        await publishStep(event);
        if (resolveRunOwner)
          await publishStepActivity(bus, event.step, resolveRunOwner);
        return;
      }
      if (event.type === 'run.updated') {
        await bus.publish({
          type: 'run.updated',
          orgId: event.orgId,
          channelId: event.channelId,
          runId: event.runId,
          ...(event.taskId ? { taskId: event.taskId } : {}),
        });
        const agentId =
          event.agentId ??
          (await resolveRunAgentId?.(event.orgId, event.runId));
        if (agentId)
          await bus.publish({
            type: 'agent.activity',
            orgId: event.orgId,
            agentId,
          });
        return;
      }
      return bus.publish(event);
    },
  };
}
