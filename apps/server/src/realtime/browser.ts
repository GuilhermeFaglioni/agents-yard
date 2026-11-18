import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import type {
  AgentDTO,
  ChannelDTO,
  EngineEvent,
  MemberRef,
  MessageDTO,
  RunDTO,
  TaskDTO,
  TaskEventDTO,
} from '@agents-yard/engine';
import { TeamError } from '@agents-yard/engine';
import { and, eq } from 'drizzle-orm';
import type { createAuth } from '../auth';
import { createMemoryEventBus, type EventBus } from './events';

async function ignoreMissing<T>(load: () => Promise<T | undefined>) {
  try {
    return await load();
  } catch (error) {
    if (error instanceof TeamError && error.status === 404) return undefined;
    throw error;
  }
}

type Auth = ReturnType<typeof createAuth>;
type BrowserEngine = {
  loadMessage(id: string): Promise<MessageDTO>;
  loadRun(id: string): Promise<RunDTO>;
  loadTask?(orgId: string, taskId: string): Promise<TaskDTO>;
  loadTaskEvent?(
    orgId: string,
    taskId: string,
    eventId: string,
  ): Promise<TaskEventDTO>;
  loadAgent?(orgId: string, agentId: string): Promise<AgentDTO>;
  loadChannel?(orgId: string, channelId: string): Promise<ChannelDTO>;
  listChannelMembers?(channelId: string): Promise<MemberRef[]>;
};
type Socket = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
};
type Connection = { socket: Socket; userId: string; orgId: string };

export function createBrowserRealtime({
  db,
  auth,
  engine,
  eventBus = createMemoryEventBus(),
}: {
  db: Db;
  auth: Auth;
  engine: BrowserEngine;
  eventBus?: EventBus;
}) {
  const sockets = new Set<Connection>();
  const pending = new Set<Socket>();
  const channelQueues = new Map<string, Promise<void>>();

  const enqueue = (channelId: string, deliver: () => Promise<void>) => {
    const previous = channelQueues.get(channelId) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(deliver);
    channelQueues.set(channelId, current);
    void current
      .finally(() => {
        if (channelQueues.get(channelId) === current)
          channelQueues.delete(channelId);
      })
      .catch(() => {});
    return current;
  };

  const isAuthorized = async (
    connection: Connection,
    orgId: string,
    channelId: string,
  ) => {
    if (!sockets.has(connection) || connection.orgId !== orgId) return false;
    const [membership] = await db
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .innerJoin(
        schema.channels,
        eq(schema.channelMembers.channelId, schema.channels.id),
      )
      .innerJoin(
        schema.members,
        eq(schema.members.id, schema.channelMembers.memberId),
      )
      .where(
        and(
          eq(schema.channels.id, channelId),
          eq(schema.channels.orgId, orgId),
          eq(schema.members.orgId, orgId),
          eq(schema.members.userId, connection.userId),
        ),
      );
    return Boolean(membership) && sockets.has(connection);
  };

  const isOrgAuthorized = async (connection: Connection, orgId: string) => {
    if (!sockets.has(connection) || connection.orgId !== orgId) return false;
    const [membership] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.orgId, orgId),
          eq(schema.members.userId, connection.userId),
        ),
      );
    return Boolean(membership) && sockets.has(connection);
  };

  const sendToChannel = async (
    orgId: string,
    channelId: string,
    serialize: () => Promise<string>,
  ) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const authorized = await Promise.all(
      candidates.map(async (connection) =>
        (await isAuthorized(connection, orgId, channelId)) ? connection : null,
      ),
    );
    const recipients = authorized.filter(
      (item): item is Connection => item !== null,
    );
    if (recipients.length === 0) return;
    const data = await serialize();
    if (!data) return;
    for (const connection of recipients) {
      if (!sockets.has(connection)) continue;
      try {
        connection.socket.send(data);
      } catch {
        // A broken browser connection must not prevent delivery to its peers.
      }
    }
  };

  const sendToOrg = async (orgId: string, serialize: () => Promise<string>) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const authorized = await Promise.all(
      candidates.map(async (connection) =>
        (await isOrgAuthorized(connection, orgId)) ? connection : null,
      ),
    );
    const recipients = authorized.filter(
      (item): item is Connection => item !== null,
    );
    if (recipients.length === 0) return;
    const data = await serialize();
    if (!data) return;
    for (const connection of recipients) {
      if (!sockets.has(connection)) continue;
      try {
        connection.socket.send(data);
      } catch {
        // A broken browser connection must not prevent delivery to its peers.
      }
    }
  };

  const ready = eventBus.subscribe(
    async (reference) => {
      if (
        reference.type === 'agent.updated' ||
        reference.type === 'agent.deleted'
      ) {
        await enqueue(`org:${reference.orgId}`, async () => {
          await sendToOrg(reference.orgId, async () => {
            if (reference.type === 'agent.deleted')
              return JSON.stringify({
                type: reference.type,
                agentId: reference.agentId,
              });
            const agent = await ignoreMissing(async () =>
              engine.loadAgent?.(reference.orgId, reference.agentId),
            );
            return agent ? JSON.stringify({ type: reference.type, agent }) : '';
          });
        });
        return;
      }
      if (!('channelId' in reference)) return;
      await enqueue(reference.channelId, async () => {
        await sendToChannel(reference.orgId, reference.channelId, async () => {
          let event: Record<string, unknown>;
          if (reference.type === 'message.created')
            event = {
              type: reference.type,
              message: await engine.loadMessage(reference.messageId),
            };
          else if (reference.type === 'run.updated')
            event = {
              type: reference.type,
              run: await engine.loadRun(reference.runId),
            };
          else if (reference.type === 'task.updated') {
            const task = await ignoreMissing(async () =>
              engine.loadTask?.(reference.orgId, reference.taskId),
            );
            if (!task) return '';
            event = { type: reference.type, task };
          } else if (reference.type === 'task.event') {
            const taskEvent = await ignoreMissing(async () =>
              engine.loadTaskEvent?.(
                reference.orgId,
                reference.taskId,
                reference.eventId,
              ),
            );
            if (!taskEvent) return '';
            event = {
              type: reference.type,
              taskId: reference.taskId,
              event: taskEvent,
            };
          } else if (
            reference.type === 'channel.created' ||
            reference.type === 'channel.updated'
          ) {
            const channel = await ignoreMissing(async () =>
              engine.loadChannel?.(reference.orgId, reference.channelId),
            );
            if (!channel) return '';
            event = { type: reference.type, channel };
          } else if (reference.type === 'channel.members') {
            const members = await ignoreMissing(async () =>
              engine.listChannelMembers?.(reference.channelId),
            );
            if (!members) return '';
            event = {
              type: reference.type,
              channelId: reference.channelId,
              members,
            };
          } else if (reference.type === 'approval.updated') {
            const [row] = await db
              .select({
                approval: schema.approvals,
                memberName: schema.user.name,
              })
              .from(schema.approvals)
              .leftJoin(
                schema.members,
                eq(schema.approvals.decidedByMemberId, schema.members.id),
              )
              .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
              .where(eq(schema.approvals.id, reference.approvalId));
            if (!row) throw new Error('Approval not found');
            const a = row.approval;
            event = {
              type: reference.type,
              approval: {
                id: a.id,
                runId: a.runId,
                agentId: a.agentId,
                channelId: a.channelId,
                title: a.title,
                detail: a.detail,
                status: a.status,
                decidedBy: a.decidedByMemberId
                  ? { id: a.decidedByMemberId, name: row.memberName ?? '' }
                  : null,
                expiresAt: a.expiresAt.toISOString(),
                createdAt: a.createdAt.toISOString(),
              },
            };
          } else if (reference.type === 'question.updated') {
            const [row] = await db
              .select({
                question: schema.agentQuestions,
                memberName: schema.user.name,
              })
              .from(schema.agentQuestions)
              .leftJoin(
                schema.members,
                eq(schema.agentQuestions.answeredByMemberId, schema.members.id),
              )
              .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
              .where(eq(schema.agentQuestions.id, reference.questionId));
            if (!row) throw new Error('Question not found');
            const q = row.question;
            event = {
              type: reference.type,
              question: {
                id: q.id,
                runId: q.runId,
                agentId: q.agentId,
                channelId: q.channelId,
                question: q.question,
                options: q.options,
                status: q.status,
                answer: q.answer,
                answeredBy: q.answeredByMemberId
                  ? { id: q.answeredByMemberId, name: row.memberName ?? '' }
                  : null,
                createdAt: q.createdAt.toISOString(),
              },
            };
          } else {
            return '';
          }
          return JSON.stringify(event);
        });
      });
    },
    {
      // Eventos podem ter se perdido durante a queda do LISTEN: fechar os
      // sockets com 1012 faz o navegador reconectar e recarregar (spec 05 R8).
      onReconnect: () => {
        for (const connection of sockets) {
          try {
            connection.socket.close(1012, 'realtime restarted');
          } catch {
            /* segue fechando os demais */
          }
        }
        sockets.clear();
      },
    },
  );

  const openInner = async (socket: Socket, request: Request) => {
    const orgId = new URL(request.url).searchParams.get('orgId');
    const session = await auth.api.getSession({ headers: request.headers });
    if (!pending.has(socket)) return;
    if (!orgId || !session) {
      pending.delete(socket);
      socket.close(1008, 'unauthorized');
      return;
    }
    const [member] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.orgId, orgId),
          eq(schema.members.userId, session.user.id),
        ),
      );
    if (!pending.has(socket)) return;
    if (!member) {
      pending.delete(socket);
      socket.close(1008, 'unauthorized');
      return;
    }
    pending.delete(socket);
    sockets.add({ socket, userId: session.user.id, orgId });
  };

  return {
    eventBus,
    ready,
    async open(socket: Socket, request: Request) {
      pending.add(socket);
      try {
        await openInner(socket, request);
      } catch {
        if (pending.has(socket)) socket.close(1011, 'internal error');
      } finally {
        pending.delete(socket);
      }
    },
    message(_socket: Socket, _message: string | ArrayBuffer | Uint8Array) {},
    close(socket: Socket) {
      pending.delete(socket);
      for (const connection of sockets)
        if (connection.socket === socket) sockets.delete(connection);
    },
    async publishDelta(event: Extract<EngineEvent, { type: 'run.delta' }>) {
      await enqueue(event.channelId, async () => {
        await sendToChannel(event.orgId, event.channelId, async () =>
          JSON.stringify({
            type: 'run.delta',
            runId: event.runId,
            channelId: event.channelId,
            text: event.text,
          }),
        );
      });
    },
    async publishStep(event: Extract<EngineEvent, { type: 'run.step' }>) {
      const [run] = await db
        .select({ orgId: schema.agentRuns.orgId })
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, event.step.runId));
      if (!run) return;
      await enqueue(event.step.channelId, async () => {
        await sendToChannel(run.orgId, event.step.channelId, async () =>
          JSON.stringify(event),
        );
      });
    },
    async closeAll() {
      try {
        await (await ready)();
      } catch {
        /* fecha os sockets mesmo se a assinatura falhou */
      }
      for (const socket of pending) {
        try {
          socket.close(1001, 'server shutdown');
        } catch {
          /* segue */
        }
      }
      for (const connection of sockets) {
        try {
          connection.socket.close(1001, 'server shutdown');
        } catch {
          // Continue closing remaining browser connections.
        }
      }
      sockets.clear();
      pending.clear();
    },
  };
}
