import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { TeamError } from './team-error';
import type { AgentDTO } from './types';

export type AgentInput = {
  handle: string;
  name: string;
  description?: string;
  instructions: string;
  model?: string | null;
  effort?: AgentDTO['effort'];
  channelIds?: string[];
};

export type AgentPatch = Partial<Omit<AgentInput, 'channelIds'>>;

const toAgentDTO = (row: typeof schema.agents.$inferSelect): AgentDTO => ({
  id: row.id,
  handle: row.handle,
  name: row.name,
  description: row.description,
  instructions: row.instructions,
  model: row.model,
  effort: row.effort as AgentDTO['effort'],
  role: row.role as AgentDTO['role'],
  avatar: row.avatar,
  machineId: row.machineId,
  createdAt: row.createdAt.toISOString(),
});

export async function listAgents(db: Db, orgId: string): Promise<AgentDTO[]> {
  const rows = await db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, orgId), isNull(schema.agents.deletedAt)))
    .orderBy(schema.agents.createdAt, schema.agents.id);
  return rows.map(toAgentDTO);
}

export async function loadAgent(
  db: Db,
  orgId: string,
  agentId: string,
): Promise<AgentDTO> {
  const [row] = await db
    .select()
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        eq(schema.agents.id, agentId),
        isNull(schema.agents.deletedAt),
      ),
    );
  if (!row) throw new TeamError(404, 'not_found', 'Agent not found');
  return toAgentDTO(row);
}

export async function createAgent(
  db: Db,
  orgId: string,
  input: AgentInput,
): Promise<AgentDTO> {
  const [duplicate] = await db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        eq(schema.agents.handle, input.handle),
      ),
    );
  if (duplicate)
    throw new TeamError(409, 'handle_taken', 'Agent handle is already taken');

  const channelIds = [...new Set(input.channelIds ?? [])];
  const agentId = newId();
  try {
    return await db.transaction(async (tx) => {
      if (channelIds.length > 0) {
        const channels = await tx
          .select({ id: schema.channels.id })
          .from(schema.channels)
          .where(
            and(
              eq(schema.channels.orgId, orgId),
              inArray(schema.channels.id, channelIds),
            ),
          );
        if (channels.length !== channelIds.length)
          throw new TeamError(400, 'invalid_body', 'Invalid channelIds');
      }
      const machines = await tx
        .select({ id: schema.machines.id })
        .from(schema.machines)
        .where(eq(schema.machines.orgId, orgId))
        .limit(2);
      const [row] = await tx
        .insert(schema.agents)
        .values({
          id: agentId,
          orgId,
          handle: input.handle,
          name: input.name,
          description: input.description ?? '',
          instructions: input.instructions,
          brain: 'claude_code',
          model: input.model ?? null,
          effort: input.effort ?? null,
          machineId: machines.length === 1 ? (machines[0]?.id ?? null) : null,
        })
        .returning();
      if (!row) throw new Error('Agent insert returned no row');
      if (channelIds.length > 0)
        await tx.insert(schema.channelMembers).values(
          channelIds.map((channelId) => ({
            id: newId(),
            orgId,
            channelId,
            agentId,
          })),
        );
      return toAgentDTO(row);
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new TeamError(409, 'handle_taken', 'Agent handle is already taken');
    throw error;
  }
}

export async function updateAgent(
  db: Db,
  orgId: string,
  agentId: string,
  patch: AgentPatch,
): Promise<AgentDTO> {
  const [existing] = await db
    .select()
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        eq(schema.agents.id, agentId),
        isNull(schema.agents.deletedAt),
      ),
    );
  if (!existing) throw new TeamError(404, 'not_found', 'Agent not found');

  if (patch.handle && patch.handle !== existing.handle) {
    const [duplicate] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.orgId, orgId),
          eq(schema.agents.handle, patch.handle),
        ),
      );
    if (duplicate)
      throw new TeamError(409, 'handle_taken', 'Agent handle is already taken');
  }

  try {
    const [updated] = await db
      .update(schema.agents)
      .set({
        ...(patch.handle === undefined ? {} : { handle: patch.handle }),
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.description === undefined
          ? {}
          : { description: patch.description }),
        ...(patch.instructions === undefined
          ? {}
          : { instructions: patch.instructions }),
        ...(patch.model === undefined ? {} : { model: patch.model }),
        ...(patch.effort === undefined ? {} : { effort: patch.effort }),
      })
      .where(
        and(eq(schema.agents.id, agentId), isNull(schema.agents.deletedAt)),
      )
      .returning();
    if (!updated) throw new TeamError(404, 'not_found', 'Agent not found');
    return toAgentDTO(updated);
  } catch (error) {
    if (isUniqueViolation(error))
      throw new TeamError(409, 'handle_taken', 'Agent handle is already taken');
    throw error;
  }
}

export async function deleteAgent(
  db: Db,
  orgId: string,
  agentId: string,
): Promise<{ affectedChannelIds: string[] }> {
  return db.transaction(async (tx) => {
    const [agent] = await tx
      .select()
      .from(schema.agents)
      .where(
        and(
          eq(schema.agents.orgId, orgId),
          eq(schema.agents.id, agentId),
          isNull(schema.agents.deletedAt),
        ),
      )
      .for('update');
    if (!agent) throw new TeamError(404, 'not_found', 'Agent not found');
    if (agent.role === 'workspace_bot')
      throw new TeamError(
        409,
        'workspace_bot',
        'The workspace bot cannot be deleted',
      );

    const [activeRun] = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.orgId, orgId),
          eq(schema.agentRuns.agentId, agentId),
          inArray(schema.agentRuns.status, [
            'queued',
            'running',
            'waiting_approval',
            'waiting_input',
            'waiting_agents',
          ]),
        ),
      )
      .limit(1);
    if (activeRun)
      throw new TeamError(409, 'agent_busy', 'Agent has an active run');

    const memberships = await tx
      .delete(schema.channelMembers)
      .where(eq(schema.channelMembers.agentId, agentId))
      .returning({ channelId: schema.channelMembers.channelId });
    await tx
      .update(schema.channels)
      .set({ chiefAgentId: null })
      .where(
        and(
          eq(schema.channels.orgId, orgId),
          eq(schema.channels.chiefAgentId, agentId),
        ),
      );
    await tx
      .update(schema.agents)
      .set({ deletedAt: new Date() })
      .where(eq(schema.agents.id, agentId));
    return {
      affectedChannelIds: [...new Set(memberships.map((m) => m.channelId))],
    };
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
