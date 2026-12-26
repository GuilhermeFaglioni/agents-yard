import { newId, schema } from '@agents-yard/db';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import {
  type AttachmentUpload,
  attachmentNote,
  insertAttachments,
  inspectAttachments,
} from './attachments';
import { getUnreadCount } from './channels';
import { loadMessage, loadRun } from './dto';
import { type EngineDeps, EngineError, type EngineEvent } from './types';

export function createPostMessage({
  db,
  queue,
  events,
}: Pick<EngineDeps, 'db' | 'queue' | 'events'>) {
  return async function postMessage(input: {
    orgId: string;
    channelId: string;
    author: { kind: 'member'; memberId: string };
    body: string;
    clientId?: string;
    attachments?: AttachmentUpload[];
  }) {
    const body = input.body.trim();
    const files = inspectAttachments(input.attachments ?? []);
    if ((!body && !files.length) || body.length > 20000)
      throw new EngineError('ValidationError', 'Message body is invalid');
    if (
      input.clientId !== undefined &&
      (input.clientId.length === 0 || input.clientId.length > 64)
    )
      throw new EngineError('ValidationError', 'clientId is invalid');
    const emitted: EngineEvent[] = [];
    const result = await db.transaction(async (tx) => {
      const [channel] = await tx
        .select()
        .from(schema.channels)
        .where(
          and(
            eq(schema.channels.id, input.channelId),
            eq(schema.channels.orgId, input.orgId),
            isNull(schema.channels.deletedAt),
          ),
        );
      if (!channel) throw new EngineError('NotFound', 'Channel not found');
      const [membership] = await tx
        .select()
        .from(schema.channelMembers)
        .where(
          and(
            eq(schema.channelMembers.channelId, input.channelId),
            eq(schema.channelMembers.memberId, input.author.memberId),
          ),
        );
      if (!membership)
        throw new EngineError('Forbidden', 'Author is not a channel member');
      if (input.clientId !== undefined) {
        const [old] = await tx
          .select({ id: schema.messages.id })
          .from(schema.messages)
          .where(
            and(
              eq(schema.messages.channelId, input.channelId),
              eq(schema.messages.clientId, input.clientId),
            ),
          );
        if (old)
          return {
            messageId: old.id,
            runIds: [] as string[],
            created: false,
            unreadMemberIds: [] as string[],
            dmAuthor: null,
          };
      }
      const id = newId();
      const [inserted] = await tx
        .insert(schema.messages)
        .values({
          id,
          orgId: input.orgId,
          channelId: input.channelId,
          authorKind: 'member',
          authorMemberId: input.author.memberId,
          clientId: input.clientId ?? null,
          body,
          hop: 0,
        })
        .onConflictDoNothing({
          target: [schema.messages.channelId, schema.messages.clientId],
          where: isNotNull(schema.messages.clientId),
        })
        .returning({ id: schema.messages.id });
      if (!inserted) {
        const clientId = input.clientId;
        if (clientId === undefined)
          throw new Error('Conflicting message has no clientId');
        const [old] = await tx
          .select({ id: schema.messages.id })
          .from(schema.messages)
          .where(
            and(
              eq(schema.messages.channelId, input.channelId),
              eq(schema.messages.clientId, clientId),
            ),
          );
        if (!old) throw new Error('Conflicting message was not found');
        return {
          messageId: old.id,
          runIds: [] as string[],
          created: false,
          unreadMemberIds: [] as string[],
          dmAuthor: null,
        };
      }
      await insertAttachments(tx, id, files);
      const mentionHandles = [
        ...new Set(
          [
            ...body.matchAll(
              /(?:^|[^A-Za-z0-9_.@-])@([a-z0-9_]{2,32})(?=$|[^A-Za-z0-9_])/gi,
            ),
          ].flatMap((m) => (m[1] ? [m[1].toLowerCase()] : [])),
        ),
      ];
      const runIds: string[] = [];
      let targets: Array<{
        agentId: string;
        reason: 'mention' | 'chief' | 'dm';
      }> = [];
      if (channel.kind === 'dm') {
        const dmAgents = await tx
          .select({ id: schema.agents.id })
          .from(schema.agents)
          .innerJoin(
            schema.channelMembers,
            eq(schema.channelMembers.agentId, schema.agents.id),
          )
          .where(
            and(
              eq(schema.agents.orgId, input.orgId),
              eq(schema.channelMembers.channelId, input.channelId),
              isNull(schema.agents.deletedAt),
            ),
          )
          .for('share', { of: schema.agents });
        targets = dmAgents.map(({ id }) => ({ agentId: id, reason: 'dm' }));
      } else {
        const mentionedAgents = mentionHandles.length
          ? await tx
              .select({ id: schema.agents.id, handle: schema.agents.handle })
              .from(schema.agents)
              .where(
                and(
                  eq(schema.agents.orgId, input.orgId),
                  inArray(schema.agents.handle, mentionHandles),
                  isNull(schema.agents.deletedAt),
                ),
              )
              .for('share')
          : [];
        const activeMentionedAgents = mentionedAgents.length
          ? await tx
              .select({ agent: schema.agents })
              .from(schema.agents)
              .innerJoin(
                schema.channelMembers,
                eq(schema.channelMembers.agentId, schema.agents.id),
              )
              .where(
                and(
                  eq(schema.agents.orgId, input.orgId),
                  eq(schema.channelMembers.channelId, input.channelId),
                  isNull(schema.agents.deletedAt),
                  inArray(schema.agents.handle, mentionHandles),
                ),
              )
              .for('share', { of: schema.agents })
          : [];
        targets = activeMentionedAgents.map(({ agent }) => ({
          agentId: agent.id,
          reason: 'mention',
        }));
        if (!mentionedAgents.length && channel.agentsAlwaysReply) {
          let chief: { id: string } | undefined;
          if (channel.chiefAgentId) {
            const [memberChief] = await tx
              .select({ id: schema.agents.id })
              .from(schema.agents)
              .innerJoin(
                schema.channelMembers,
                eq(schema.channelMembers.agentId, schema.agents.id),
              )
              .where(
                and(
                  eq(schema.agents.id, channel.chiefAgentId),
                  eq(schema.agents.orgId, input.orgId),
                  eq(schema.channelMembers.channelId, input.channelId),
                  isNull(schema.agents.deletedAt),
                ),
              )
              .for('share', { of: schema.agents });
            chief = memberChief;
          }
          if (!chief) {
            const [workspaceBot] = await tx
              .select({ id: schema.agents.id })
              .from(schema.agents)
              .where(
                and(
                  eq(schema.agents.orgId, input.orgId),
                  eq(schema.agents.role, 'workspace_bot'),
                  isNull(schema.agents.deletedAt),
                ),
              )
              .for('share');
            chief = workspaceBot;
          }
          if (chief) targets.push({ agentId: chief.id, reason: 'chief' });
        }
      }
      for (const { agentId, reason } of targets) {
        const runId = newId();
        await tx.insert(schema.agentRuns).values({
          id: runId,
          orgId: input.orgId,
          agentId,
          channelId: input.channelId,
          triggerMessageId: id,
          status: 'queued',
          turnSeq: 1,
          hop: 0,
          eventDepth: 0,
          reason,
          transcript: { version: 1, turns: [] },
        });
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId },
          jobKey: `run:${runId}:1`,
          priority: 0,
        });
        runIds.push(runId);
      }
      emitted.push({
        type: 'message.created',
        orgId: input.orgId,
        channelId: input.channelId,
        messageId: id,
      });
      for (const runId of runIds)
        emitted.push({
          type: 'run.updated',
          orgId: input.orgId,
          channelId: input.channelId,
          runId,
        });
      const unreadMemberIds =
        channel.kind === 'dm'
          ? (
              await tx
                .select({ memberId: schema.channelMembers.memberId })
                .from(schema.channelMembers)
                .where(
                  and(
                    eq(schema.channelMembers.channelId, input.channelId),
                    isNotNull(schema.channelMembers.memberId),
                  ),
                )
            )
              .map(({ memberId }) => memberId)
              .filter(
                (memberId): memberId is string =>
                  Boolean(memberId) && memberId !== input.author.memberId,
              )
          : [];
      let dmAuthor: { id: string; name: string } | null = null;
      if (channel.kind === 'dm' && unreadMemberIds.length > 0) {
        const [author] = await tx
          .select({ id: schema.members.id, name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
          .where(
            and(
              eq(schema.members.orgId, input.orgId),
              eq(schema.members.id, input.author.memberId),
            ),
          );
        dmAuthor = author ?? null;
      }
      return {
        messageId: id,
        runIds,
        created: true,
        unreadMemberIds,
        dmAuthor,
      };
    });
    if (result.created) {
      for (const memberId of result.unreadMemberIds)
        emitted.push({
          type: 'channel.unread',
          orgId: input.orgId,
          channelId: input.channelId,
          memberId,
          unread: await getUnreadCount(db, input.channelId, memberId),
        });
      if (result.dmAuthor)
        for (const memberId of result.unreadMemberIds)
          emitted.push({
            type: 'notification',
            orgId: input.orgId,
            memberId,
            kind: 'dm',
            channelId: input.channelId,
            from: { kind: 'member', ...result.dmAuthor },
            preview: Array.from(`${body}${attachmentNote(files)}`.trim())
              .slice(0, 160)
              .join(''),
          });
    }
    for (const ev of emitted) await events.publish(ev);
    return {
      message: await loadMessage(db, result.messageId),
      runs: await Promise.all(result.runIds.map((id) => loadRun(db, id))),
      created: result.created,
    };
  };
}
