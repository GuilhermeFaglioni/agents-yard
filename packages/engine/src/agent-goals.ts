import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { TeamError } from './team-error';

export const GOAL_TEXT_MAX = 500;
export type AgentGoalStatus = 'active' | 'done';
export type AgentGoalDTO = {
  id: string;
  agentId: string;
  text: string;
  status: AgentGoalStatus;
  createdAt: string;
  updatedAt: string;
};

function toDTO(row: typeof schema.agentGoals.$inferSelect): AgentGoalDTO {
  return {
    id: row.id,
    agentId: row.agentId,
    text: row.text,
    status: row.status as AgentGoalStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function cleanText(text: string) {
  const value = text.trim();
  if (value.length < 1 || value.length > GOAL_TEXT_MAX) {
    throw new TeamError(400, 'invalid_goal', `Goal text must have 1 to ${GOAL_TEXT_MAX} characters`);
  }
  return value;
}

async function requireAgent(db: Db, orgId: string, agentId: string) {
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
}

function scope(orgId: string, agentId: string) {
  return and(
    eq(schema.agentGoals.orgId, orgId),
    eq(schema.agentGoals.agentId, agentId),
  );
}

export async function listAgentGoals(
  db: Db,
  orgId: string,
  agentId: string,
): Promise<AgentGoalDTO[]> {
  const rows = await db
    .select()
    .from(schema.agentGoals)
    .where(scope(orgId, agentId))
    .orderBy(asc(schema.agentGoals.createdAt), asc(schema.agentGoals.id));
  return rows.map(toDTO);
}

export async function addAgentGoal(
  db: Db,
  orgId: string,
  agentId: string,
  text: string,
): Promise<AgentGoalDTO> {
  const value = cleanText(text);
  await requireAgent(db, orgId, agentId);
  const [row] = await db
    .insert(schema.agentGoals)
    .values({ id: newId(), orgId, agentId, text: value })
    .returning();
  return toDTO(row as typeof schema.agentGoals.$inferSelect);
}

export async function updateAgentGoal(
  db: Db,
  orgId: string,
  agentId: string,
  goalId: string,
  patch: { text?: string | undefined; status?: AgentGoalStatus | undefined },
): Promise<AgentGoalDTO> {
  const set: Partial<typeof schema.agentGoals.$inferInsert> = { updatedAt: new Date() };
  if (patch.text !== undefined) set.text = cleanText(patch.text);
  if (patch.status !== undefined) {
    if (patch.status !== 'active' && patch.status !== 'done') {
      throw new TeamError(400, 'invalid_goal', 'Invalid goal status');
    }
    set.status = patch.status;
  }
  const [row] = await db
    .update(schema.agentGoals)
    .set(set)
    .where(and(scope(orgId, agentId), eq(schema.agentGoals.id, goalId)))
    .returning();
  if (!row) throw new TeamError(404, 'not_found', 'Goal not found');
  return toDTO(row);
}

export async function removeAgentGoal(
  db: Db,
  orgId: string,
  agentId: string,
  goalId: string,
): Promise<void> {
  const rows = await db
    .delete(schema.agentGoals)
    .where(and(scope(orgId, agentId), eq(schema.agentGoals.id, goalId)))
    .returning({ id: schema.agentGoals.id });
  if (rows.length === 0) throw new TeamError(404, 'not_found', 'Goal not found');
}
