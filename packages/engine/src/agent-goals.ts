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
  progress: number;
  createdAt: string;
  updatedAt: string;
};

function toDTO(row: typeof schema.agentGoals.$inferSelect): AgentGoalDTO {
  return {
    id: row.id,
    agentId: row.agentId,
    text: row.text,
    status: row.status as AgentGoalStatus,
    progress: row.progress,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function cleanText(text: string) {
  const value = text.trim();
  if (value.length < 1 || value.length > GOAL_TEXT_MAX) {
    throw new TeamError(
      400,
      'invalid_goal',
      `Goal text must have 1 to ${GOAL_TEXT_MAX} characters`,
    );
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

function cleanProgress(progress: unknown) {
  if (
    typeof progress !== 'number' ||
    !Number.isInteger(progress) ||
    progress < 0 ||
    progress > 100
  )
    throw new TeamError(
      400,
      'invalid_goal',
      'Goal progress must be an integer from 0 to 100',
    );
  return progress;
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
  patch: {
    text?: string | undefined;
    status?: AgentGoalStatus | undefined;
    progress?: number | undefined;
  },
): Promise<AgentGoalDTO> {
  const set: Partial<typeof schema.agentGoals.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (patch.text !== undefined) set.text = cleanText(patch.text);
  if (patch.status !== undefined) {
    if (patch.status !== 'active' && patch.status !== 'done') {
      throw new TeamError(400, 'invalid_goal', 'Invalid goal status');
    }
    set.status = patch.status;
    if (patch.status === 'done' && patch.progress === undefined)
      set.progress = 100;
  }
  if (patch.progress !== undefined)
    set.progress = cleanProgress(patch.progress);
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
  if (rows.length === 0)
    throw new TeamError(404, 'not_found', 'Goal not found');
}

export const GOAL_TOOL_NAMES = ['update_goal'] as const;
export type GoalToolName = (typeof GOAL_TOOL_NAMES)[number];
export const isGoalTool = (name: string): name is GoalToolName =>
  (GOAL_TOOL_NAMES as readonly string[]).includes(name);

const GOAL_TOOL_KEYS = ['goalId', 'progress', 'status'];

/**
 * Executa `update_goal`: o agente muda só progresso e status de um objetivo do próprio agente.
 * Erros viram `isError: true`; nunca lançam para o gateway.
 */
export async function runAgentGoalTool(
  db: Db,
  actor: { orgId: string; agentId: string },
  name: GoalToolName,
  input: unknown,
): Promise<{ content: string; isError: boolean }> {
  if (
    name !== 'update_goal' ||
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  )
    return { content: 'Entrada inválida: envie um objeto.', isError: true };
  const extra = Object.keys(input).find((key) => !GOAL_TOOL_KEYS.includes(key));
  if (extra)
    return {
      content: `Campo não permitido: ${extra} (invalid_goal)`,
      isError: true,
    };
  const args = input as {
    goalId?: unknown;
    progress?: unknown;
    status?: unknown;
  };
  if (typeof args.goalId !== 'string')
    return { content: 'goalId é obrigatório (invalid_goal)', isError: true };
  try {
    const goal = await updateAgentGoal(
      db,
      actor.orgId,
      actor.agentId,
      args.goalId,
      {
        progress: args.progress as number | undefined,
        status: args.status as AgentGoalStatus | undefined,
      },
    );
    return { content: JSON.stringify(goal), isError: false };
  } catch (error) {
    if (error instanceof TeamError)
      return { content: `${error.message} (${error.code})`, isError: true };
    throw error;
  }
}
