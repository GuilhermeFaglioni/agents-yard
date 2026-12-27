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
  TeamDTO,
} from '@agents-yard/engine';
import {
  approvalToolFields,
  loadConversation,
  redactActivity,
  TeamError,
} from '@agents-yard/engine';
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
  listChannels?(orgId: string, memberId: string): Promise<ChannelDTO[]>;
  listChannelMembers?(channelId: string): Promise<MemberRef[]>;
  loadTeam?(orgId: string, teamId: string): Promise<TeamDTO>;
};
type Socket = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
};
type Connection = { socket: Socket; userId: string; orgId: string };
const MAX_EARLY_SCREEN_RUN_ID_LENGTH = 256;

export function createBrowserRealtime({
  db,
  auth,
  engine,
  eventBus = createMemoryEventBus(),
  screen,
}: {
  db: Db;
  auth: Auth;
  engine: BrowserEngine;
  eventBus?: EventBus;
  /** Relay de tela (passo 10): liga `screen:<runId>` ao WebSocket do navegador. */
  screen?: import('../screen/relay').ScreenRelay;
}) {
  const sockets = new Set<Connection>();
  const pending = new Set<Socket>();
  const earlyScreenSubscriptions = new Map<Socket, string[]>();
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
    const [channel] = await db
      .select({ kind: schema.channels.kind })
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.id, channelId),
          eq(schema.channels.orgId, orgId),
        ),
      );
    if (!channel) return false;
    if (channel.kind === 'dm') {
      const participants = await db
        .select({
          agentId: schema.channelMembers.agentId,
          memberId: schema.channelMembers.memberId,
        })
        .from(schema.channelMembers)
        .where(eq(schema.channelMembers.channelId, channelId));
      const agentDm =
        participants.length === 2 &&
        participants.every(({ agentId, memberId }) => agentId && !memberId);
      if (agentDm) {
        const [orgMember] = await db
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(
              eq(schema.members.orgId, orgId),
              eq(schema.members.userId, connection.userId),
            ),
          );
        return Boolean(orgMember) && sockets.has(connection);
      }
    }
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

  const sendChannelCreatedToParticipants = async (
    orgId: string,
    channelId: string,
  ) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const recipients = await Promise.all(
      candidates.map(async (connection) => {
        if (!(await isAuthorized(connection, orgId, channelId))) return null;
        const [member] = await db
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(
              eq(schema.members.orgId, orgId),
              eq(schema.members.userId, connection.userId),
            ),
          );
        return member ? { connection, memberId: member.id } : null;
      }),
    );
    for (const recipient of recipients) {
      if (!recipient || !sockets.has(recipient.connection)) continue;
      const channelFromList = await ignoreMissing(async () =>
        engine.listChannels?.(orgId, recipient.memberId),
      );
      const channel =
        channelFromList?.find((item) => item.id === channelId) ??
        (await ignoreMissing(async () =>
          engine.loadChannel?.(orgId, channelId),
        ));
      if (!channel || !sockets.has(recipient.connection)) continue;
      try {
        recipient.connection.socket.send(
          JSON.stringify({ type: 'channel.created', channel }),
        );
      } catch {
        /* continue with other participants */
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

  const sendToOwners = async (
    orgId: string,
    serialize: () => Promise<string>,
  ) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const authorized = await Promise.all(
      candidates.map(async (connection) => {
        if (!(await isOrgAuthorized(connection, orgId))) return null;
        const [member] = await db
          .select({ role: schema.members.role })
          .from(schema.members)
          .where(
            and(
              eq(schema.members.orgId, orgId),
              eq(schema.members.userId, connection.userId),
            ),
          );
        return member?.role === 'owner' ? connection : null;
      }),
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
        /* continue with other owners */
      }
    }
  };

  const sendToMember = async (
    orgId: string,
    memberId: string,
    serialize: () => Promise<string>,
  ) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const authorized = await Promise.all(
      candidates.map(async (connection) => {
        if (!sockets.has(connection)) return null;
        const [member] = await db
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(
              eq(schema.members.orgId, orgId),
              eq(schema.members.userId, connection.userId),
            ),
          );
        return member?.id === memberId ? connection : null;
      }),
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
        /* continue with peers */
      }
    }
  };

  const canSeeTask = async (
    connection: Connection,
    orgId: string,
    taskId: string,
  ) => {
    if (!sockets.has(connection) || connection.orgId !== orgId) return false;
    const [row] = await db
      .select({
        task: schema.tasks,
        memberId: schema.members.id,
      })
      .from(schema.tasks)
      .innerJoin(schema.members, eq(schema.members.orgId, schema.tasks.orgId))
      .where(
        and(
          eq(schema.tasks.id, taskId),
          eq(schema.tasks.orgId, orgId),
          eq(schema.members.userId, connection.userId),
        ),
      );
    if (!row) return false;
    const task = row.task;
    if (!task.originChannelId) return true;
    if (
      task.createdByMemberId === row.memberId ||
      task.assigneeMemberId === row.memberId
    )
      return true;
    const [channelMember] = await db
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.channelId, task.originChannelId),
          eq(schema.channelMembers.memberId, row.memberId),
        ),
      );
    return Boolean(channelMember) && sockets.has(connection);
  };

  const sendToTask = async (
    orgId: string,
    taskId: string,
    serialize: () => Promise<string>,
  ) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const authorized = await Promise.all(
      candidates.map(async (connection) =>
        (await canSeeTask(connection, orgId, taskId)) ? connection : null,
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
        /* continue with peers */
      }
    }
  };

  const sendToTaskAndChannel = async (
    orgId: string,
    taskId: string,
    channelId: string | null,
    serialize: () => Promise<string>,
  ) => {
    const candidates = [...sockets].filter(
      (connection) => connection.orgId === orgId,
    );
    const authorized = await Promise.all(
      candidates.map(async (connection) => {
        const taskVisible = await canSeeTask(connection, orgId, taskId);
        const canSeeChannel = channelId
          ? await isAuthorized(connection, orgId, channelId)
          : false;
        return taskVisible || canSeeChannel ? connection : null;
      }),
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
        /* continue with peers */
      }
    }
  };

  const publishTaskRunsUpdated = async (
    orgId: string,
    taskId: string,
    runId: string,
  ) => {
    const [task] = await db
      .select({
        id: schema.tasks.id,
        rootTaskId: schema.tasks.rootTaskId,
      })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.orgId, orgId)));
    if (!task) return;
    const rootTaskId = task.rootTaskId ?? task.id;
    await eventBus.publish({
      type: 'task.runs.updated',
      orgId,
      rootTaskId,
      taskId,
      runId,
    });
  };

  const sendAgentToOrg = async (
    orgId: string,
    agent: AgentDTO,
    type: 'agent.activity' | 'agent.updated',
  ) => {
    for (const connection of sockets) {
      if (!(await isOrgAuthorized(connection, orgId))) continue;
      const { taskId, channelId } = agent.activity;
      const task = !taskId || (await canSeeTask(connection, orgId, taskId));
      const channel =
        !channelId || (await isAuthorized(connection, orgId, channelId));
      const viewerAgent =
        task && channel
          ? agent
          : {
              ...agent,
              activity: redactActivity(agent.activity, { task, channel }),
            };
      const payload =
        type === 'agent.activity'
          ? {
              type,
              agentId: agent.id,
              activity: viewerAgent.activity,
            }
          : { type, agent: viewerAgent };
      try {
        connection.socket.send(JSON.stringify(payload));
      } catch {
        /* continue with peers */
      }
    }
  };

  const ready = eventBus.subscribe(
    async (reference) => {
      if (reference.type === 'agent.files_migration_conflict') {
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOwners(reference.orgId, async () =>
            JSON.stringify({
              type: reference.type,
              agentId: reference.agentId,
              legacyPath: reference.legacyPath,
              activePath: reference.activePath,
            }),
          ),
        );
        return;
      }
      if (reference.type === 'channel.unread') {
        await enqueue(reference.channelId, async () =>
          sendToMember(reference.orgId, reference.memberId, async () =>
            JSON.stringify({
              type: reference.type,
              channelId: reference.channelId,
              unread: reference.unread,
            }),
          ),
        );
        return;
      }
      if (reference.type === 'notification') {
        if (reference.memberId === null) {
          await enqueue(reference.channelId, async () =>
            sendToChannel(reference.orgId, reference.channelId, async () =>
              JSON.stringify({
                type: reference.type,
                kind: reference.kind,
                channelId: reference.channelId,
                taskId: reference.taskId,
                title: reference.title,
              }),
            ),
          );
          return;
        }
        await enqueue(`member:${reference.memberId}`, async () =>
          sendToMember(reference.orgId, reference.memberId, async () =>
            reference.kind === 'dm'
              ? JSON.stringify({
                  type: reference.type,
                  kind: reference.kind,
                  channelId: reference.channelId,
                  from: reference.from,
                  preview: reference.preview,
                })
              : JSON.stringify({
                  type: reference.type,
                  kind: reference.kind,
                  channelId: reference.channelId,
                  taskId: reference.taskId,
                  title: reference.title,
                }),
          ),
        );
        return;
      }
      if (reference.type === 'channel.created') {
        await enqueue(reference.channelId, () =>
          sendChannelCreatedToParticipants(
            reference.orgId,
            reference.channelId,
          ),
        );
        return;
      }
      if (reference.type === 'file.changed') {
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOrg(reference.orgId, async () =>
            JSON.stringify({
              type: reference.type,
              root: reference.root,
              path: reference.path,
              action: reference.action,
            }),
          ),
        );
        return;
      }
      if (
        reference.type === 'routine.updated' ||
        reference.type === 'routine.run' ||
        reference.type === 'webhook.delivery'
      ) {
        // routine.run carrega taskId; a tarefa pode estar em canal privado, então o id não vai para a org.
        const { taskId: _taskId, ...orgSafe } =
          reference as typeof reference & { taskId?: string };
        await sendToOrg(reference.orgId, async () => JSON.stringify(orgSafe));
        return;
      }
      if (
        reference.type === 'models.updated' ||
        reference.type === 'mcp_server.updated' ||
        reference.type === 'mcp_server.deleted' ||
        reference.type === 'mcp_oauth.updated' ||
        reference.type === 'cli_tool.updated' ||
        reference.type === 'cli_tool.deleted'
      ) {
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOrg(reference.orgId, async () =>
            reference.type === 'models.updated'
              ? JSON.stringify({ type: reference.type, orgId: reference.orgId })
              : JSON.stringify(reference),
          ),
        );
        return;
      }
      if (
        reference.type === 'skill.updated' ||
        reference.type === 'skill.deleted'
      ) {
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOrg(reference.orgId, async () =>
            JSON.stringify({
              type: reference.type,
              skillId: reference.skillId,
            }),
          ),
        );
        return;
      }
      if (reference.type === 'agent.rule.updated') {
        // só ids: a web revalida a lista de regras do agente (R14)
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOrg(reference.orgId, async () =>
            JSON.stringify({
              type: reference.type,
              agentId: reference.agentId,
              ruleId: reference.ruleId,
            }),
          ),
        );
        return;
      }
      if (reference.type === 'whatsapp.updated') {
        // WhatsApp é o número pessoal do dono: o aviso vai só para donos e leva só ids.
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOwners(reference.orgId, async () =>
            JSON.stringify({
              type: reference.type,
              conversationId: reference.conversationId,
            }),
          ),
        );
        return;
      }
      if (reference.type === 'agent.goal.updated') {
        // GUI-29: só ids; a web revalida os objetivos do agente
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOrg(reference.orgId, async () =>
            JSON.stringify({
              type: reference.type,
              agentId: reference.agentId,
              goalId: reference.goalId,
            }),
          ),
        );
        return;
      }
      if (
        reference.type === 'team.updated' ||
        reference.type === 'team.deleted'
      ) {
        await enqueue(`org:${reference.orgId}`, async () =>
          sendToOrg(reference.orgId, async () => {
            if (reference.type === 'team.deleted')
              return JSON.stringify({
                type: reference.type,
                teamId: reference.teamId,
              });
            const team = await ignoreMissing(async () =>
              engine.loadTeam?.(reference.orgId, reference.teamId),
            );
            return team ? JSON.stringify({ type: reference.type, team }) : '';
          }),
        );
        return;
      }
      if (reference.type === 'screen.event') {
        const event = reference.event;
        const payload = JSON.stringify(event);
        if (
          event.type === 'desktop.session.started' ||
          event.type === 'desktop.session.ended' ||
          event.type === 'screen.permissions.changed' ||
          event.type === 'browser.profile.reset'
        ) {
          await enqueue(`org:${reference.orgId}`, async () => {
            for (const connection of sockets) {
              if (connection.orgId !== reference.orgId) continue;
              try {
                connection.socket.send(payload);
              } catch {
                /* continue with peers */
              }
            }
          });
          return;
        }
        if ('runId' in event) {
          const [run] = await db
            .select({
              channelId: schema.agentRuns.channelId,
              taskId: schema.agentRuns.taskId,
            })
            .from(schema.agentRuns)
            .where(eq(schema.agentRuns.id, event.runId));
          if (!run) return;
          const serialize = async () => payload;
          if (run.taskId) {
            const taskId = run.taskId;
            await enqueue(`task:${taskId}`, () =>
              sendToTaskAndChannel(
                reference.orgId,
                taskId,
                run.channelId,
                serialize,
              ),
            );
          } else if (run.channelId) {
            const channelId = run.channelId;
            await enqueue(channelId, () =>
              sendToChannel(reference.orgId, channelId, serialize),
            );
          }
        }
        return;
      }
      if (reference.type === 'agent.activity') {
        await enqueue(`org:${reference.orgId}`, async () =>
          (async () => {
            const agent = await ignoreMissing(async () =>
              engine.loadAgent?.(reference.orgId, reference.agentId),
            );
            if (agent)
              await sendAgentToOrg(reference.orgId, agent, reference.type);
          })(),
        );
        return;
      }
      if (
        reference.type === 'agent.updated' ||
        reference.type === 'agent.deleted'
      ) {
        await enqueue(`org:${reference.orgId}`, async () => {
          if (reference.type === 'agent.deleted') {
            await sendToOrg(reference.orgId, async () =>
              JSON.stringify({
                type: reference.type,
                agentId: reference.agentId,
              }),
            );
            return;
          }
          const agent = await ignoreMissing(async () =>
            engine.loadAgent?.(reference.orgId, reference.agentId),
          );
          if (agent)
            await sendAgentToOrg(reference.orgId, agent, reference.type);
        });
        return;
      }
      if (
        reference.type === 'task.updated' ||
        reference.type === 'task.overdue' ||
        reference.type === 'task.event'
      ) {
        await enqueue(`task:${reference.taskId}`, async () =>
          sendToTask(reference.orgId, reference.taskId, async () => {
            if (
              reference.type === 'task.updated' ||
              reference.type === 'task.overdue'
            ) {
              const task = await ignoreMissing(async () =>
                engine.loadTask?.(reference.orgId, reference.taskId),
              );
              return task ? JSON.stringify({ type: reference.type, task }) : '';
            }
            const event = await ignoreMissing(async () =>
              engine.loadTaskEvent?.(
                reference.orgId,
                reference.taskId,
                reference.eventId,
              ),
            );
            return event
              ? JSON.stringify({
                  type: reference.type,
                  taskId: reference.taskId,
                  event,
                })
              : '';
          }),
        );
        return;
      }
      if (reference.type === 'task.runs.updated') {
        await enqueue(`task:${reference.rootTaskId}`, async () =>
          sendToTask(reference.orgId, reference.rootTaskId, async () =>
            JSON.stringify({
              type: reference.type,
              rootTaskId: reference.rootTaskId,
              taskId: reference.taskId,
              runId: reference.runId,
            }),
          ),
        );
        return;
      }
      if (reference.type === 'message.created' && reference.taskId) {
        const taskId = reference.taskId;
        await enqueue(reference.channelId ?? `task:${taskId}`, async () =>
          sendToTaskAndChannel(
            reference.orgId,
            taskId,
            reference.channelId,
            async () => {
              const [task] = await db
                .select({
                  followUp: schema.tasks.followUp,
                  status: schema.tasks.status,
                })
                .from(schema.tasks)
                .where(
                  and(
                    eq(schema.tasks.id, taskId),
                    eq(schema.tasks.orgId, reference.orgId),
                  ),
                );
              const message = await engine.loadMessage(reference.messageId);
              if (!task || !message) return '';
              // espelha `hiddenByFollowUp` do web: checkups oculta só as mensagens do agente;
              // result_only oculta também os check-ups. Âncora, resultado e impedimento (sistema) passam.
              if (
                task.followUp === 'checkups' &&
                message.author.kind !== 'system'
              )
                return '';
              if (
                task.followUp === 'result_only' &&
                (message.author.kind !== 'system' ||
                  message.metadata?.checkup === true)
              )
                return '';
              return JSON.stringify({ type: reference.type, message });
            },
          ),
        );
        return;
      }
      if (reference.type === 'run.updated' && reference.taskId) {
        await publishTaskRunsUpdated(
          reference.orgId,
          reference.taskId,
          reference.runId,
        );
        return;
      }
      if (reference.type === 'approval.updated' && reference.taskId) {
        const taskId = reference.taskId;
        await enqueue(`task:${taskId}`, async () =>
          sendToTask(reference.orgId, taskId, async () => {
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
            if (!row) return '';
            const approval = row.approval;
            return JSON.stringify({
              type: reference.type,
              taskId,
              approval: {
                id: approval.id,
                runId: approval.runId,
                agentId: approval.agentId,
                channelId: approval.channelId,
                taskId,
                title: approval.title,
                detail: approval.detail,
                ...(await approvalToolFields(db, approval)),
                directory: approval.directory,
                reason: approval.reason,
                risk: approval.risk as 'low' | 'medium' | 'high' | null,
                status: approval.status,
                decidedBy: approval.decidedByMemberId
                  ? {
                      id: approval.decidedByMemberId,
                      name: row.memberName ?? '',
                    }
                  : null,
                expiresAt: approval.expiresAt.toISOString(),
                createdAt: approval.createdAt.toISOString(),
              },
            });
          }),
        );
        return;
      }
      if (reference.type === 'question.updated' && reference.taskId) {
        const taskId = reference.taskId;
        await enqueue(`task:${taskId}`, async () =>
          sendToTask(reference.orgId, taskId, async () => {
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
            if (!row) return '';
            const question = row.question;
            return JSON.stringify({
              type: reference.type,
              taskId,
              question: {
                id: question.id,
                runId: question.runId,
                agentId: question.agentId,
                channelId: question.channelId,
                taskId,
                question: question.question,
                options: question.options,
                status: question.status,
                answer: question.answer,
                answeredBy: question.answeredByMemberId
                  ? {
                      id: question.answeredByMemberId,
                      name: row.memberName ?? '',
                    }
                  : null,
                createdAt: question.createdAt.toISOString(),
              },
            });
          }),
        );
        return;
      }
      if (!('channelId' in reference) || !reference.channelId) return;
      if (reference.type === 'channel.members')
        await screen?.invalidateOrganization(reference.orgId);
      const channelId = reference.channelId;
      await enqueue(channelId, async () => {
        await sendToChannel(reference.orgId, channelId, async () => {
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
          else if (reference.type === 'conversation.updated') {
            const conversation = await ignoreMissing(
              async () =>
                (await loadConversation(
                  db,
                  reference.orgId,
                  reference.conversationId,
                )) ?? undefined,
            );
            if (!conversation) return '';
            event = { type: reference.type, conversation };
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
              taskId: reference.taskId,
              approval: {
                id: a.id,
                runId: a.runId,
                agentId: a.agentId,
                channelId: a.channelId,
                taskId: reference.taskId,
                title: a.title,
                detail: a.detail,
                ...(await approvalToolFields(db, a)),
                directory: a.directory,
                reason: a.reason,
                risk: a.risk as 'low' | 'medium' | 'high' | null,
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
              taskId: reference.taskId,
              question: {
                id: q.id,
                runId: q.runId,
                agentId: q.agentId,
                channelId: q.channelId,
                taskId: reference.taskId,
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

  const subscribeScreen = async (
    socket: Socket,
    connection: Connection,
    runId: string,
  ) => {
    if (!screen) return;
    const [member] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(
          eq(schema.members.orgId, connection.orgId),
          eq(schema.members.userId, connection.userId),
        ),
      );
    if (!member || !sockets.has(connection)) return;
    const result = await screen.subscribe({
      orgId: connection.orgId,
      runId,
      memberId: member.id,
      socket,
    });
    try {
      socket.send(
        JSON.stringify({
          type: 'screen.subscribed',
          runId,
          ...(result.ok ? { ok: true } : { ok: false, code: result.code }),
        }),
      );
    } catch {
      /* socket fechado */
    }
  };

  return {
    eventBus,
    ready,
    async open(socket: Socket, request: Request) {
      pending.add(socket);
      try {
        await openInner(socket, request);
        const runIds = earlyScreenSubscriptions.get(socket);
        earlyScreenSubscriptions.delete(socket);
        const connection = [...sockets].find((item) => item.socket === socket);
        if (runIds && connection)
          for (const runId of runIds)
            await subscribeScreen(socket, connection, runId);
      } catch {
        if (pending.has(socket)) socket.close(1011, 'internal error');
      } finally {
        pending.delete(socket);
        earlyScreenSubscriptions.delete(socket);
      }
    },
    async message(socket: Socket, message: string | ArrayBuffer | Uint8Array) {
      if (!screen) return;
      let value: Record<string, unknown>;
      try {
        const text =
          typeof message === 'string'
            ? message
            : new TextDecoder().decode(message);
        if (text.length > 16 * 1024) return;
        value = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return; // nunca registra o corpo (pode carregar teclas)
      }
      if (
        !value ||
        typeof value !== 'object' ||
        typeof value.runId !== 'string'
      )
        return;
      const connection = [...sockets].find((item) => item.socket === socket);
      if (!connection) {
        // Bun can deliver the first client frame before the async auth in `open` finishes.
        // The web client subscribes immediately on open, so retain this small, non-sensitive intent.
        if (pending.has(socket) && value.type === 'screen.subscribe') {
          const runIds = earlyScreenSubscriptions.get(socket) ?? [];
          if (
            value.runId.length <= MAX_EARLY_SCREEN_RUN_ID_LENGTH &&
            runIds.length < 8 &&
            !runIds.includes(value.runId)
          )
            earlyScreenSubscriptions.set(socket, [...runIds, value.runId]);
        }
        return;
      }
      if (value.type === 'screen.subscribe') {
        await subscribeScreen(socket, connection, value.runId);
        return;
      }
      const [member] = await db
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(
          and(
            eq(schema.members.orgId, connection.orgId),
            eq(schema.members.userId, connection.userId),
          ),
        );
      if (!member) return;
      const reply = (payload: Record<string, unknown>) => {
        try {
          socket.send(JSON.stringify(payload));
        } catch {
          /* socket fechado */
        }
      };
      if (value.type === 'screen.unsubscribe') {
        screen.unsubscribe(socket);
      } else if (
        value.type === 'screen.input' &&
        typeof value.sessionId === 'string' &&
        value.input &&
        typeof value.input === 'object'
      ) {
        try {
          await screen.input({
            orgId: connection.orgId,
            runId: value.runId,
            sessionId: value.sessionId,
            memberId: member.id,
            input: value.input as Record<string, unknown>,
          });
        } catch (error) {
          reply({
            type: 'screen.input.rejected',
            runId: value.runId,
            code: (error as { code?: string }).code ?? 'invalid_input',
          });
        }
      }
    },
    close(socket: Socket) {
      screen?.socketClosed(socket);
      earlyScreenSubscriptions.delete(socket);
      pending.delete(socket);
      for (const connection of sockets)
        if (connection.socket === socket) sockets.delete(connection);
    },
    async publishDelta(event: Extract<EngineEvent, { type: 'run.delta' }>) {
      if (event.taskId) return;
      const publish = async () =>
        JSON.stringify({
          type: 'run.delta',
          runId: event.runId,
          channelId: event.channelId,
          taskId: event.taskId,
          text: event.text,
        });
      const channelId = event.channelId;
      if (!channelId) return;
      await enqueue(channelId, async () =>
        sendToChannel(event.orgId, channelId, publish),
      );
    },
    async publishStep(event: Extract<EngineEvent, { type: 'run.step' }>) {
      const channelId = event.step.channelId;
      const [run] = await db
        .select({ orgId: schema.agentRuns.orgId })
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, event.step.runId));
      if (!run) return;
      const taskId = event.step.taskId;
      if (taskId) {
        await publishTaskRunsUpdated(run.orgId, taskId, event.step.runId);
        return;
      }
      if (!channelId) return;
      await enqueue(channelId, async () =>
        sendToChannel(run.orgId, channelId, async () => JSON.stringify(event)),
      );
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
      earlyScreenSubscriptions.clear();
    },
  };
}
