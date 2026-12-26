import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { assertProviderServes } from './model-providers';
import { TeamError } from './team-error';
import {
  type AgentActivity,
  type AgentDTO,
  TOOL_NAMES,
  type ToolName,
} from './types';

export type AgentInput = {
  handle: string;
  name: string;
  description?: string;
  instructions: string;
  model?: string | null;
  modelProviderMode?: AgentDTO['modelProviderMode'];
  modelProviderId?: string | null;
  effort?: AgentDTO['effort'];
  avatar?: unknown | null;
  channelIds?: string[];
  tools?: ToolName[];
  defaultFollowUp?: 'live' | 'checkups' | 'result_only';
  defaultFollowUpInterval?: 5 | 15 | 30 | 60;
  yolo?: boolean;
};

export type AgentPatch = Partial<Omit<AgentInput, 'channelIds'>> & {
  avatar?: unknown | null;
  tools?: ToolName[];
};

function validTools(tools: readonly string[]) {
  return (
    tools.length <= TOOL_NAMES.length &&
    tools.every((tool) => TOOL_NAMES.includes(tool as ToolName)) &&
    new Set(tools).size === tools.length
  );
}

/** Escolha de provedor do agente, conferida contra a org; `{}` quando o pedido não mexe nisso. */
async function providerChoice(
  db: Db,
  orgId: string,
  input: Pick<AgentInput, 'modelProviderMode' | 'modelProviderId'>,
) {
  if (input.modelProviderMode === undefined) {
    if (input.modelProviderId !== undefined)
      throw new TeamError(400, 'invalid_provider', 'Provider mode is required');
    return {};
  }
  if (input.modelProviderMode !== 'provider')
    return {
      modelProviderMode: input.modelProviderMode,
      modelProviderId: null,
    };
  const row = await assertProviderServes(
    db,
    orgId,
    input.modelProviderId,
    'agents',
  );
  return { modelProviderMode: 'provider', modelProviderId: row.id };
}

const toAgentDTO = (row: typeof schema.agents.$inferSelect): AgentDTO => ({
  id: row.id,
  ownerMemberId: row.ownerMemberId,
  handle: row.handle,
  name: row.name,
  description: row.description,
  instructions: row.instructions,
  tools: (row.tools ?? [...TOOL_NAMES.slice(0, 6)]) as ToolName[],
  model: row.model,
  modelProviderMode: row.modelProviderMode as AgentDTO['modelProviderMode'],
  modelProviderId: row.modelProviderId,
  effort: row.effort as AgentDTO['effort'],
  defaultFollowUp: row.defaultFollowUp as AgentDTO['defaultFollowUp'],
  defaultFollowUpInterval:
    row.defaultFollowUpInterval as AgentDTO['defaultFollowUpInterval'],
  browserEnabled: row.browserEnabled,
  desktopEnabled: row.desktopEnabled,
  role: row.role as AgentDTO['role'],
  yolo: row.yolo,
  avatar: row.avatar,
  machineId: row.machineId,
  createdAt: row.createdAt.toISOString(),
  budgetPaused: row.budgetPausedAt !== null,
  teams: [],
  activity: { state: row.machineId ? 'idle' : 'offline' },
  openTasks: 0,
  mcpServerIds: [],
  cliToolIds: [],
});

const RUN_DETAIL: Record<string, AgentActivity['detail']> = {
  queued: 'queued',
  waiting_approval: 'approval',
  waiting_input: 'question',
  waiting_agents: 'agents',
  waiting_human: 'blocked',
};

/** Ferramenta aberta: o último `tool_call` sem `tool_result` do mesmo `toolUseId`. */
async function openTool(db: Db, runId: string): Promise<string | undefined> {
  const steps = await db
    .select({
      kind: schema.agentRunSteps.kind,
      data: schema.agentRunSteps.data,
    })
    .from(schema.agentRunSteps)
    .where(
      and(
        eq(schema.agentRunSteps.runId, runId),
        inArray(schema.agentRunSteps.kind, ['tool_call', 'tool_result']),
      ),
    )
    .orderBy(desc(schema.agentRunSteps.seq))
    .limit(50);
  const closed = new Set<string>();
  for (const step of steps) {
    const data = (step.data ?? {}) as { toolUseId?: unknown; name?: unknown };
    const id = typeof data.toolUseId === 'string' ? data.toolUseId : '';
    if (step.kind === 'tool_result') {
      closed.add(id);
      continue;
    }
    if (closed.has(id)) return undefined;
    return typeof data.name === 'string' && data.name ? data.name : undefined;
  }
  return undefined;
}

/** GUI-24 R1: estado vivo de uma run aberta (state continua compatível com clientes antigos). */
async function runActivity(
  db: Db,
  run: typeof schema.agentRuns.$inferSelect,
): Promise<AgentActivity> {
  const waiting = [
    'waiting_approval',
    'waiting_input',
    'waiting_agents',
    'waiting_human',
  ].includes(run.status);
  const base: AgentActivity = {
    state: waiting ? 'waiting' : 'working',
    runId: run.id,
    ...(run.taskId ? { taskId: run.taskId } : {}),
  };
  if (run.status === 'running') {
    const tool = await openTool(db, run.id);
    return tool
      ? { ...base, detail: 'tool', tool }
      : { ...base, detail: 'thinking' };
  }
  const detail = RUN_DETAIL[run.status];
  if (detail === 'blocked' && run.channelId)
    return { ...base, detail, channelId: run.channelId };
  return detail ? { ...base, detail } : base;
}

/**
 * GUI-24 R2: o que cada pessoa pode ver da atividade. Sem a tarefa, some `taskId` e a ferramenta;
 * sem o canal, some `channelId` e a ferramenta. Estado e detalhe seguem públicos na org.
 */
export function redactActivity(
  activity: AgentActivity,
  visible: { task: boolean; channel: boolean },
): AgentActivity {
  const out: AgentActivity = { ...activity };
  if (!visible.task) {
    delete out.taskId;
    delete out.tool;
  }
  if (!visible.channel) {
    delete out.channelId;
    delete out.tool;
  }
  return out;
}

async function withActivity(
  db: Db,
  row: typeof schema.agents.$inferSelect,
): Promise<AgentDTO> {
  const teamRows = await db
    .select({ id: schema.teams.id, name: schema.teams.name })
    .from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(
      and(
        eq(schema.teamMembers.agentId, row.id),
        isNull(schema.teams.deletedAt),
      ),
    );
  const [mcpLinks, cliLinks] = await Promise.all([
    db
      .select({ id: schema.agentMcpServers.mcpServerId })
      .from(schema.agentMcpServers)
      .where(eq(schema.agentMcpServers.agentId, row.id)),
    db
      .select({ id: schema.agentCliTools.cliToolId })
      .from(schema.agentCliTools)
      .where(eq(schema.agentCliTools.agentId, row.id)),
  ]);
  const taskRows = await db
    .select({
      id: schema.tasks.id,
      status: schema.tasks.status,
      assigneeAgentId: schema.tasks.assigneeAgentId,
      updatedAt: schema.tasks.updatedAt,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.orgId, row.orgId),
        inArray(schema.tasks.status, [
          'open',
          'in_progress',
          'in_review',
          'blocked',
        ]),
        or(
          and(
            eq(schema.tasks.assigneeKind, 'agent'),
            eq(schema.tasks.assigneeAgentId, row.id),
          ),
          teamRows.length
            ? inArray(
                schema.tasks.assigneeTeamId,
                teamRows.map(({ id }) => id),
              )
            : undefined,
        ),
      ),
    );
  const [run] = await db
    .select()
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.agentId, row.id),
        inArray(schema.agentRuns.status, [
          'queued',
          'running',
          'waiting_approval',
          'waiting_input',
          'waiting_agents',
          'waiting_human',
        ]),
      ),
    )
    .orderBy(desc(schema.agentRuns.createdAt), desc(schema.agentRuns.id))
    .limit(1);
  const [machine] = row.machineId
    ? await db
        .select({ online: schema.machines.online })
        .from(schema.machines)
        .where(eq(schema.machines.id, row.machineId))
    : [];
  const blockedTask = taskRows
    .filter((t) => t.status === 'blocked' && t.assigneeAgentId === row.id)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
  const activity: AgentActivity = run
    ? await runActivity(db, run)
    : blockedTask
      ? { state: 'waiting', taskId: blockedTask.id, detail: 'blocked' }
      : { state: machine?.online ? 'idle' : 'offline' };
  return {
    ...toAgentDTO(row),
    teams: teamRows,
    activity,
    openTasks: taskRows.length,
    mcpServerIds: mcpLinks.map(({ id }) => id).sort(),
    cliToolIds: cliLinks.map(({ id }) => id).sort(),
  };
}

export async function listAgents(db: Db, orgId: string): Promise<AgentDTO[]> {
  const rows = await db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, orgId), isNull(schema.agents.deletedAt)))
    .orderBy(schema.agents.createdAt, schema.agents.id);
  return Promise.all(rows.map((row) => withActivity(db, row)));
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
  return withActivity(db, row);
}

export async function createAgent(
  db: Db,
  orgId: string,
  input: AgentInput,
): Promise<AgentDTO> {
  if (input.tools && !validTools(input.tools))
    throw new TeamError(400, 'invalid_body', 'Invalid tools');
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

  const provider = await providerChoice(db, orgId, input);
  const channelIds = [...new Set(input.channelIds ?? [])];
  const agentId = newId();
  try {
    const row = await db.transaction(async (tx) => {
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
          tools: input.tools ?? [...TOOL_NAMES.slice(0, 6)],
          brain: 'claude_code',
          model: input.model ?? null,
          ...provider,
          effort: input.effort ?? null,
          defaultFollowUp: input.defaultFollowUp ?? 'live',
          defaultFollowUpInterval: input.defaultFollowUpInterval ?? 15,
          avatar: input.avatar ?? null,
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
      return row;
    });
    return withActivity(db, row);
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
  if (patch.tools && !validTools(patch.tools))
    throw new TeamError(400, 'invalid_body', 'Invalid tools');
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

  const provider = await providerChoice(db, orgId, patch);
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
        ...provider,
        ...(patch.effort === undefined ? {} : { effort: patch.effort }),
        ...(patch.avatar === undefined ? {} : { avatar: patch.avatar }),
        ...(patch.tools === undefined ? {} : { tools: patch.tools }),
        ...(patch.defaultFollowUp === undefined
          ? {}
          : { defaultFollowUp: patch.defaultFollowUp }),
        ...(patch.defaultFollowUpInterval === undefined
          ? {}
          : { defaultFollowUpInterval: patch.defaultFollowUpInterval }),
        ...(patch.yolo === undefined ? {} : { yolo: patch.yolo }),
      })
      .where(
        and(eq(schema.agents.id, agentId), isNull(schema.agents.deletedAt)),
      )
      .returning();
    if (!updated) throw new TeamError(404, 'not_found', 'Agent not found');
    return withActivity(db, updated);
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

    const [ledTeam] = await tx
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.orgId, orgId),
          eq(schema.teams.leaderAgentId, agentId),
          isNull(schema.teams.deletedAt),
        ),
      )
      .limit(1);
    if (ledTeam)
      throw new TeamError(
        409,
        'team_leader_required',
        'Choose another leader before deleting this agent',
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
            'waiting_human',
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
      .delete(schema.teamMembers)
      .where(eq(schema.teamMembers.agentId, agentId));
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
    // Rotinas cujo dono ou responsável é o agente removido param de disparar.
    await tx
      .update(schema.routines)
      .set({ enabled: false, updatedAt: new Date() })
      .where(
        and(
          eq(schema.routines.orgId, orgId),
          or(
            eq(schema.routines.ownerAgentId, agentId),
            eq(schema.routines.assigneeAgentId, agentId),
          ),
        ),
      );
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
