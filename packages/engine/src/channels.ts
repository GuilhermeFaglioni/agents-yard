import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, eq, isNull } from 'drizzle-orm';
import { TeamError } from './team-error';
import type { ChannelDTO, MemberRef } from './types';

export type ChannelInput = { name: string; topic?: string };
export type ChannelPatch = {
  topic?: string;
  chiefAgentId?: string | null;
  agentsAlwaysReply?: boolean;
};

const toChannelDTO = (
  row: typeof schema.channels.$inferSelect,
): ChannelDTO => ({
  id: row.id,
  name: row.name,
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
      ),
    )
    .orderBy(schema.channels.createdAt, schema.channels.id);
  return rows.map(({ channel }) => toChannelDTO(channel));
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
      and(eq(schema.channels.orgId, orgId), eq(schema.channels.id, channelId)),
    );
  if (!row) throw new TeamError(404, 'not_found', 'Channel not found');
  return toChannelDTO(row);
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
        ),
      );
    if (!channel) throw new TeamError(404, 'not_found', 'Channel not found');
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
    const [channel] = await tx
      .update(schema.channels)
      .set({ chiefAgentId: null })
      .where(
        and(
          eq(schema.channels.id, channelId),
          eq(schema.channels.chiefAgentId, id),
        ),
      )
      .returning({ id: schema.channels.id });
    return { chiefCleared: Boolean(channel) };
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
