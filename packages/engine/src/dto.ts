import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { messageAttachmentDTOs } from './attachments';
import type { TaskRefDTO } from './types';
import { EngineError, type MessageDTO, type RunDTO } from './types';

export async function loadMessage(db: Db, id: string): Promise<MessageDTO> {
  const [row] = await db
    .select({
      message: schema.messages,
      memberName: schema.user.name,
      agent: schema.agents,
      sentByTask: schema.tasks,
    })
    .from(schema.messages)
    .leftJoin(
      schema.members,
      eq(schema.messages.authorMemberId, schema.members.id),
    )
    .leftJoin(schema.user, eq(schema.members.userId, schema.user.id))
    .leftJoin(
      schema.agents,
      eq(schema.messages.authorAgentId, schema.agents.id),
    )
    .leftJoin(schema.tasks, eq(schema.messages.sentByTaskId, schema.tasks.id))
    .where(eq(schema.messages.id, id));
  if (!row) throw new EngineError('NotFound', 'Message not found');
  let author: MessageDTO['author'];
  if (row.message.authorKind === 'member' && row.message.authorMemberId) {
    author = {
      kind: 'member',
      id: row.message.authorMemberId,
      name: row.memberName ?? '',
    };
  } else if (row.message.authorKind === 'agent' && row.agent) {
    author = {
      kind: 'agent',
      id: row.agent.id,
      name: row.agent.name,
      handle: row.agent.handle,
      avatar: row.agent.avatar,
    };
  } else if (row.message.authorKind === 'system') {
    author = { kind: 'system' };
  } else {
    throw new EngineError('NotFound', 'Message author not found');
  }
  const attachments = await messageAttachmentDTOs(db, id);
  return {
    id: row.message.id,
    channelId: row.message.channelId,
    body: row.message.body,
    ...(Object.keys(row.message.metadata ?? {}).length
      ? { metadata: row.message.metadata }
      : {}),
    hop: row.message.hop,
    createdAt: row.message.createdAt.toISOString(),
    clientId: row.message.clientId,
    rootMessageId: row.message.rootMessageId,
    taskId: row.message.taskId,
    taskRef:
      row.message.taskId && row.message.taskRefStatus
        ? {
            id: row.message.taskId,
            status: row.message.taskRefStatus as TaskRefDTO['status'],
          }
        : null,
    sentByTask: row.sentByTask
      ? { id: row.sentByTask.id, title: row.sentByTask.title }
      : null,
    author,
    runId: row.message.runId,
    ...(attachments.length ? { attachments } : {}),
  };
}

export async function resolveRunStarter(
  db: Db,
  run: { taskId: string | null; triggerMessageId: string },
): Promise<{
  starterId: string | null;
  task: typeof schema.tasks.$inferSelect | undefined;
}> {
  if (run.taskId) {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, run.taskId));
    return {
      starterId: task?.createdByMemberId ?? task?.assigneeMemberId ?? null,
      task,
    };
  }
  const [trigger] = await db
    .select({ authorMemberId: schema.messages.authorMemberId })
    .from(schema.messages)
    .where(eq(schema.messages.id, run.triggerMessageId));
  return { starterId: trigger?.authorMemberId ?? null, task: undefined };
}

export async function loadRun(db: Db, id: string): Promise<RunDTO> {
  const [r] = await db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, id));
  if (!r) throw new EngineError('NotFound', 'Run not found');
  const { starterId } = await resolveRunStarter(db, r);
  return {
    id: r.id,
    agentId: r.agentId,
    channelId: r.channelId,
    triggerMessageId: r.triggerMessageId,
    status: r.status as RunDTO['status'],
    errorCode: r.errorCode as RunDTO['errorCode'],
    reason: r.reason as RunDTO['reason'],
    taskId: r.taskId,
    parentRunId: r.parentRunId,
    task: r.task,
    startedByMemberId: starterId,
    updatedAt: new Date(
      Math.max(
        r.finishedAt?.getTime() ?? 0,
        r.heartbeatAt?.getTime() ?? 0,
        r.startedAt?.getTime() ?? 0,
        r.createdAt.getTime(),
      ),
    ).toISOString(),
  };
}
