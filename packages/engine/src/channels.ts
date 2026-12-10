import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { TeamError } from './team-error';
import type { AgentDmDTO, ChannelDTO, MemberRef } from './types';

export type ChannelInput = { name: string; topic?: string };
export type ChannelPatch = {
  topic?: string;
  chiefAgentId?: string | null;
  agentsAlwaysReply?: boolean;
};

const toChannelDTO = (
  row: typeof schema.channels.$inferSelect,
  dmWith: MemberRef | null = null,
  unread = 0,
): ChannelDTO => ({
  id: row.id,
  name: row.name,
  kind: row.kind as ChannelDTO['kind'],
  dmWith,
  unread,
  topic: row.topic,
  chiefAgentId: row.chiefAgentId,
  agentsAlwaysReply: row.agentsAlwaysReply,
  createdAt: row.createdAt.toISOString(),
});

export async function listChannels(
  db: Db,
  orgId: string,
  memberId: string,
): Promise<ChannelDTO[]> {
  const rows = await db
    .select({ channel: schema.channels })
    .from(schema.channels)
    .innerJoin(
      schema.channelMembers,
      eq(schema.channelMembers.channelId, schema.channels.id),
    )
    .where(
      and(
        eq(schema.channels.orgId, orgId),
        eq(schema.channelMembers.memberId, memberId),
        isNull(schema.channels.deletedAt),
      ),
    )
    .orderBy(schema.channels.createdAt, schema.channels.id);
  return Promise.all(
    rows.map(async ({ channel }) => {
      const dmWith =
        channel.kind === 'dm'
          ? await otherDmParticipant(db, channel.id, memberId)
          : null;
      return toChannelDTO(
        channel,
        dmWith,
        await getUnreadCount(db, channel.id, memberId),
      );
    }),
  );
}

export async function loadChannel(
  db: Db,
  orgId: string,
  channelId: string,
): Promise<ChannelDTO> {
  const [row] = await db
    .select()
    .from(schema.channels)
    .where(
      and(
        eq(schema.channels.orgId, orgId),
        eq(schema.channels.id, channelId),
        isNull(schema.channels.deletedAt),
      ),
    );
  if (!row) throw new TeamError(404, 'not_found', 'Channel not found');
  return toChannelDTO(row);
}

export async function openDm(
  db: Db,
  orgId: string,
  memberId: string,
  ref: { kind: 'agent' | 'member'; id: string },
): Promise<{ channel: ChannelDTO; created: boolean }> {
  if (ref.kind === 'member' && ref.id === memberId)
    throw new TeamError(
      400,
      'self_dm',
      'Não é possível abrir uma DM consigo mesmo',
    );
  if (ref.kind === 'member') {
    const [target] = await db
      .select({ id: schema.members.id })
      .from(schema.members)
      .where(
        and(eq(schema.members.orgId, orgId), eq(schema.members.id, ref.id)),
      );
    if (!target) throw new TeamError(404, 'not_found', 'Member not found');
  } else {
    const [target] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.orgId, orgId),
          eq(schema.agents.id, ref.id),
          isNull(schema.agents.deletedAt),
        ),
      );
    if (!target) throw new TeamError(404, 'not_found', 'Agent not found');
  }
  const participants = [
    `m:${memberId}`,
    `${ref.kind === 'agent' ? 'a' : 'm'}:${ref.id}`,
  ].sort();
  const dmKey = participants.join('|');
  const channelId = newId();
  const channel = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(schema.channels)
      .values({
        id: channelId,
        orgId,
        name: `dm-${channelId.slice(-8)}`,
        kind: 'dm',
        dmKey,
      })
      .onConflictDoNothing({
        target: [schema.channels.orgId, schema.channels.dmKey],
        where: sql`${schema.channels.kind} = 'dm'`,
      })
      .returning();
    if (!inserted) {
      const [existing] = await tx
        .select({ channel: schema.channels })
        .from(schema.channels)
        .where(
          and(
            eq(schema.channels.orgId, orgId),
            eq(schema.channels.dmKey, dmKey),
            eq(schema.channels.kind, 'dm'),
          ),
        );
      if (!existing) throw new Error('Concurrent DM insert was not visible');
      return { row: existing.channel, created: false };
    }
    await tx.insert(schema.channelMembers).values([
      {
        id: newId(),
        orgId,
        channelId: inserted.id,
        memberId,
      },
      {
        id: newId(),
        orgId,
        channelId: inserted.id,
        ...(ref.kind === 'agent' ? { agentId: ref.id } : { memberId: ref.id }),
      },
    ]);
    return { row: inserted, created: true };
  });
  return {
    channel: toChannelDTO(
      channel.row,
      await otherDmParticipant(db, channel.row.id, memberId),
      await getUnreadCount(db, channel.row.id, memberId),
    ),
    created: channel.created,
  };
}

async function otherDmParticipant(
  db: Db,
  channelId: string,
  currentMemberId: string,
): Promise<MemberRef | null> {
  const [member] = await db
    .select({ id: schema.members.id, name: schema.user.name })
    .from(schema.channelMembers)
    .innerJoin(
      schema.members,
      eq(schema.channelMembers.memberId, schema.members.id),
    )
    .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
    .where(
      and(
        eq(schema.channelMembers.channelId, channelId),
        sql`${schema.channelMembers.memberId} <> ${currentMemberId}`,
      ),
    );
  if (member) return { kind: 'member', ...member };
  const [agent] = await db
    .select({
      id: schema.agents.id,
      handle: schema.agents.handle,
      name: schema.agents.name,
      role: schema.agents.role,
    })
    .from(schema.channelMembers)
    .innerJoin(
      schema.agents,
      eq(schema.channelMembers.agentId, schema.agents.id),
    )
    .where(eq(schema.channelMembers.channelId, channelId));
  if (!agent) return null;
  return {
    kind: 'agent',
    ...agent,
    role: agent.role as 'agent' | 'workspace_bot',
  };
}

export async function getUnreadCount(
  db: Db,
  channelId: string,
  memberId: string,
) {
  const [read] = await db
    .select({ lastReadMessageId: schema.channelReads.lastReadMessageId })
    .from(schema.channelReads)
    .where(
      and(
        eq(schema.channelReads.channelId, channelId),
        eq(schema.channelReads.memberId, memberId),
      ),
    );
  const [anchor] = read?.lastReadMessageId
    ? await db
        .select({
          createdAt: schema.messages.createdAt,
          id: schema.messages.id,
        })
        .from(schema.messages)
        .where(eq(schema.messages.id, read.lastReadMessageId))
    : [];
  const filters = [
    eq(schema.messages.channelId, channelId),
    sql`${schema.messages.authorMemberId} is distinct from ${memberId}`,
  ];
  if (anchor)
    filters.push(
      sql`(${schema.messages.createdAt}, ${schema.messages.id}) > (${anchor.createdAt}, ${anchor.id})`,
    );
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.messages)
    .where(and(...filters));
  return Number(row?.count ?? 0);
}

export async function markChannelRead(
  db: Db,
  orgId: string,
  channelId: string,
  memberId: string,
  messageId: string,
) {
  await db.transaction(async (tx) => {
    const [channel] = await tx
      .select({ id: schema.channels.id, kind: schema.channels.kind })
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.orgId, orgId),
          eq(schema.channels.id, channelId),
        ),
      );
    if (!channel) throw new TeamError(404, 'not_found', 'Channel not found');
    const [membership] = await tx
      .select({ id: schema.channelMembers.id })
      .from(schema.channelMembers)
      .where(
        and(
          eq(schema.channelMembers.channelId, channelId),
          eq(schema.channelMembers.memberId, memberId),
        ),
      );
    if (!membership && channel.kind !== 'dm')
      throw new TeamError(403, 'not_member', 'Not a member of this channel');
    if (!membership && channel.kind === 'dm') {
      const [person] = await tx
        .select({ id: schema.channelMembers.id })
        .from(schema.channelMembers)
        .where(
          and(
            eq(schema.channelMembers.channelId, channelId),
            sql`${schema.channelMembers.memberId} is not null`,
          ),
        );
      if (person) throw new TeamError(404, 'not_found', 'Channel not found');
    }
    const [message] = await tx
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.channelId, channelId),
          eq(schema.messages.id, messageId),
        ),
      );
    if (!message)
      throw new TeamError(404, 'not_found', 'Message not found in channel');
    await tx.execute(sql`
      insert into channel_reads (channel_id, member_id, last_read_message_id)
      values (${channelId}, ${memberId}, ${messageId})
      on conflict (channel_id, member_id) do update
      set last_read_message_id = excluded.last_read_message_id,
          updated_at = now()
      where channel_reads.last_read_message_id is null
        or exists (
          select 1
          from messages current_read, messages requested_read
          where current_read.id = channel_reads.last_read_message_id
            and requested_read.id = excluded.last_read_message_id
            and (current_read.created_at, current_read.id)
                <= (requested_read.created_at, requested_read.id)
        )
    `);
  });
  return getUnreadCount(db, channelId, memberId);
}

export async function listAgentDms(
  db: Db,
  orgId: string,
  agentId: string,
): Promise<AgentDmDTO[]> {
  const [agent] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        eq(schema.agents.id, agentId),
        isNull(schema.agents.deletedAt),
      ),
    );
  if (!agent) throw new TeamError(404, 'not_found', 'Agent not found');
  const channels = await db
    .select({ channel: schema.channels })
    .from(schema.channels)
    .innerJoin(
      schema.channelMembers,
      eq(schema.channelMembers.channelId, schema.channels.id),
    )
    .where(
      and(
        eq(schema.channels.orgId, orgId),
        eq(schema.channels.kind, 'dm'),
        eq(schema.channelMembers.agentId, agentId),
      ),
    );
  const dms = await Promise.all(
    channels.map(async ({ channel }): Promise<AgentDmDTO | null> => {
      const [otherAgent] = await db
        .select({
          id: schema.agents.id,
          handle: schema.agents.handle,
          name: schema.agents.name,
          role: schema.agents.role,
          avatar: schema.agents.avatar,
        })
        .from(schema.channelMembers)
        .innerJoin(
          schema.agents,
          eq(schema.channelMembers.agentId, schema.agents.id),
        )
        .where(
          and(
            eq(schema.channelMembers.channelId, channel.id),
            sql`${schema.agents.id} <> ${agentId}`,
            isNull(schema.agents.deletedAt),
          ),
        );
      if (!otherAgent) return null;
      const [activity] = await db
        .select({
          count: sql<number>`count(*)`,
          lastAt: sql<Date | null>`max(${schema.messages.createdAt})`,
        })
        .from(schema.messages)
        .where(eq(schema.messages.channelId, channel.id));
      return {
        channelId: channel.id,
        with: {
          kind: 'agent',
          ...otherAgent,
          role: otherAgent.role as 'agent' | 'workspace_bot',
          avatar: otherAgent.avatar,
        },
        messageCount: Number(activity?.count ?? 0),
        lastAt: activity?.lastAt
          ? new Date(activity.lastAt).toISOString()
          : null,
      };
    }),
  );
  return dms
    .filter((dm): dm is AgentDmDTO => dm !== null)
    .sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? ''));
}

export async function createChannel(
  db: Db,
  orgId: string,
  memberId: string,
  input: ChannelInput,
): Promise<ChannelDTO> {
  const [existing] = await db
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(
      and(
        eq(schema.channels.orgId, orgId),
        eq(schema.channels.name, input.name),
        isNull(schema.channels.deletedAt),
      ),
    );
  if (existing)
    throw new TeamError(409, 'channel_taken', 'Channel name is already taken');
  const channelId = newId();
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.channels)
        .values({
          id: channelId,
          orgId,
          name: input.name,
          topic: input.topic ?? '',
        })
        .returning();
      if (!row) throw new Error('Channel insert returned no row');
      await tx.insert(schema.channelMembers).values({
        id: newId(),
        orgId,
        channelId,
        memberId,
      });
      return toChannelDTO(row);
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new TeamError(
        409,
        'channel_taken',
        'Channel name is already taken',
      );
    throw error;
  }
}

export async function updateChannel(
  db: Db,
  orgId: string,
  channelId: string,
  patch: ChannelPatch,
): Promise<ChannelDTO> {
  return db.transaction(async (tx) => {
    const [channel] = await tx
      .select()
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.orgId, orgId),
          eq(schema.channels.id, channelId),
          isNull(schema.channels.deletedAt),
        ),
      );
    if (!channel) throw new TeamError(404, 'not_found', 'Channel not found');
    if (channel.kind === 'dm')
      throw new TeamError(409, 'dm_fixed', 'DM settings cannot be changed');
    if (patch.chiefAgentId) {
      const [chief] = await tx
        .select({ id: schema.agents.id })
        .from(schema.channelMembers)
        .innerJoin(
          schema.agents,
          eq(schema.channelMembers.agentId, schema.agents.id),
        )
        .where(
          and(
            eq(schema.channelMembers.channelId, channelId),
            eq(schema.agents.orgId, orgId),
            eq(schema.agents.id, patch.chiefAgentId),
            isNull(schema.agents.deletedAt),
          ),
        );
      if (!chief)
        throw new TeamError(
          400,
          'chief_not_member',
          'Chief agent must be an active channel member',
        );
    }
    const [updated] = await tx
      .update(schema.channels)
      .set({
        ...(patch.topic === undefined ? {} : { topic: patch.topic }),
        ...(patch.chiefAgentId === undefined
          ? {}
          : { chiefAgentId: patch.chiefAgentId }),
        ...(patch.agentsAlwaysReply === undefined
          ? {}
          : { agentsAlwaysReply: patch.agentsAlwaysReply }),
      })
      .where(eq(schema.channels.id, channelId))
      .returning();
    if (!updated) throw new TeamError(404, 'not_found', 'Channel not found');
    return toChannelDTO(updated);
  });
}

export async function listChannelMembers(
  db: Db,
  channelId: string,
): Promise<MemberRef[]> {
  const members = await db
    .select({ id: schema.members.id, name: schema.user.name })
    .from(schema.channelMembers)
    .innerJoin(
      schema.members,
      eq(schema.channelMembers.memberId, schema.members.id),
    )
    .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
    .where(eq(schema.channelMembers.channelId, channelId))
    .orderBy(schema.channelMembers.createdAt, schema.members.id);
  const agents = await db
    .select({
      id: schema.agents.id,
      handle: schema.agents.handle,
      name: schema.agents.name,
      role: schema.agents.role,
    })
    .from(schema.channelMembers)
    .innerJoin(
      schema.agents,
      eq(schema.channelMembers.agentId, schema.agents.id),
    )
    .where(
      and(
        eq(schema.channelMembers.channelId, channelId),
        isNull(schema.agents.deletedAt),
      ),
    )
    .orderBy(schema.channelMembers.createdAt, schema.agents.id);
  return [
    ...members.map((member): MemberRef => ({ kind: 'member', ...member })),
    ...agents.map(
      (agent): MemberRef => ({
        kind: 'agent',
        ...agent,
        role: agent.role as 'agent' | 'workspace_bot',
      }),
    ),
  ];
}

export async function addChannelMember(
  db: Db,
  orgId: string,
  channelId: string,
  ref: { kind: 'agent' | 'member'; id: string },
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const [channel] = await tx
        .select({ kind: schema.channels.kind })
        .from(schema.channels)
        .where(
          and(
            eq(schema.channels.orgId, orgId),
            eq(schema.channels.id, channelId),
          ),
        );
      if (!channel) throw new TeamError(404, 'not_found', 'Channel not found');
      if (channel.kind === 'dm')
        throw new TeamError(409, 'dm_fixed', 'DM members cannot be changed');
      if (ref.kind === 'agent') {
        const [agent] = await tx
          .select({ id: schema.agents.id })
          .from(schema.agents)
          .where(
            and(
              eq(schema.agents.orgId, orgId),
              eq(schema.agents.id, ref.id),
              isNull(schema.agents.deletedAt),
            ),
          );
        if (!agent) throw new TeamError(404, 'not_found', 'Agent not found');
      } else {
        const [member] = await tx
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(eq(schema.members.orgId, orgId), eq(schema.members.id, ref.id)),
          );
        if (!member) throw new TeamError(404, 'not_found', 'Member not found');
      }
      const where =
        ref.kind === 'agent'
          ? and(
              eq(schema.channelMembers.channelId, channelId),
              eq(schema.channelMembers.agentId, ref.id),
            )
          : and(
              eq(schema.channelMembers.channelId, channelId),
              eq(schema.channelMembers.memberId, ref.id),
            );
      const [existing] = await tx
        .select({ id: schema.channelMembers.id })
        .from(schema.channelMembers)
        .where(where);
      if (existing)
        throw new TeamError(409, 'already_member', 'Already a channel member');
      await tx.insert(schema.channelMembers).values({
        id: newId(),
        orgId,
        channelId,
        ...(ref.kind === 'agent' ? { agentId: ref.id } : { memberId: ref.id }),
      });
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new TeamError(409, 'already_member', 'Already a channel member');
    throw error;
  }
}

export async function removeChannelMember(
  db: Db,
  channelId: string,
  kind: 'agent' | 'member',
  id: string,
): Promise<{ chiefCleared: boolean }> {
  return db.transaction(async (tx) => {
    const [channel] = await tx
      .select({ kind: schema.channels.kind })
      .from(schema.channels)
      .where(eq(schema.channels.id, channelId));
    if (!channel) throw new TeamError(404, 'not_found', 'Channel not found');
    if (channel.kind === 'dm')
      throw new TeamError(409, 'dm_fixed', 'DM members cannot be changed');
    const where =
      kind === 'agent'
        ? and(
            eq(schema.channelMembers.channelId, channelId),
            eq(schema.channelMembers.agentId, id),
          )
        : and(
            eq(schema.channelMembers.channelId, channelId),
            eq(schema.channelMembers.memberId, id),
          );
    const [removed] = await tx
      .delete(schema.channelMembers)
      .where(where)
      .returning({ id: schema.channelMembers.id });
    if (!removed)
      throw new TeamError(404, 'not_found', 'Channel member not found');
    if (kind !== 'agent') return { chiefCleared: false };
    const [chiefChannel] = await tx
      .update(schema.channels)
      .set({ chiefAgentId: null })
      .where(
        and(
          eq(schema.channels.id, channelId),
          eq(schema.channels.chiefAgentId, id),
        ),
      )
      .returning({ id: schema.channels.id });
    return { chiefCleared: Boolean(chiefChannel) };
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

/**
 * Apaga o canal logicamente (`deleted_at`): o histórico de mensagens, tarefas e runs continua
 * referenciando o canal. Canais apagados saem da lista e não aceitam mensagens. O canal padrão
 * `geral` e as DMs não podem ser apagados.
 */
export async function deleteChannel(
  db: Db,
  orgId: string,
  channelId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [channel] = await tx
      .select()
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.orgId, orgId),
          eq(schema.channels.id, channelId),
          isNull(schema.channels.deletedAt),
        ),
      )
      .for('update');
    if (!channel) throw new TeamError(404, 'not_found', 'Channel not found');
    if (channel.kind === 'dm')
      throw new TeamError(409, 'dm_fixed', 'DM cannot be deleted');
    if (channel.name === 'geral')
      throw new TeamError(
        409,
        'default_channel',
        'The default channel cannot be deleted',
      );
    await tx
      .update(schema.channels)
      .set({ deletedAt: new Date() })
      .where(eq(schema.channels.id, channelId));
  });
}
