import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { TeamError } from './team-error';
import type { TeamDTO } from './types';

export type TeamInput = {
  name: string;
  description?: string;
  avatar?: unknown | null;
  leaderAgentId: string;
  kind?: 'general' | 'dev';
  envInstructions?: string;
  repoUrl?: string | null;
  baseBranch?: string | null;
  gitCredentialCliId?: string | null;
};
export type TeamPatch = Partial<Omit<TeamInput, 'kind'>>;

function validate(input: TeamInput | TeamPatch, creating = false) {
  const name = input.name?.trim();
  if (creating && (!name || name.length > 80))
    throw new TeamError(
      400,
      'invalid_body',
      'Team name must be 1–80 characters',
    );
  if (name !== undefined && (!name || name.length > 80))
    throw new TeamError(
      400,
      'invalid_body',
      'Team name must be 1–80 characters',
    );
  if (input.description !== undefined && input.description.length > 280)
    throw new TeamError(
      400,
      'invalid_body',
      'Team description must be at most 280 characters',
    );
  if (
    creating &&
    'kind' in input &&
    input.kind !== undefined &&
    !['general', 'dev'].includes(input.kind)
  )
    throw new TeamError(400, 'invalid_body', 'Invalid team kind');
  if (!creating && 'kind' in input)
    throw new TeamError(400, 'invalid_body', 'Team kind is immutable');
  if (
    input.envInstructions !== undefined &&
    input.envInstructions.length > 8000
  )
    throw new TeamError(
      400,
      'invalid_body',
      'Environment instructions are too long',
    );
  if (input.repoUrl !== undefined && input.repoUrl !== null) {
    try {
      const parsed = new URL(input.repoUrl);
      const sshUserAllowed =
        parsed.protocol === 'ssh:' && parsed.username === 'git';
      if (
        !['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol) ||
        parsed.password ||
        (parsed.username && !sshUserAllowed)
      )
        throw new Error();
    } catch {
      throw new TeamError(400, 'invalid_body', 'Invalid repository URL');
    }
  }
  if (creating && !input.leaderAgentId)
    throw new TeamError(400, 'invalid_body', 'A leader is required');
  if (!creating && Object.keys(input).length === 0)
    throw new TeamError(
      400,
      'invalid_body',
      'At least one team field is required',
    );
  return {
    ...(name !== undefined ? { name } : {}),
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    ...(input.avatar !== undefined ? { avatar: input.avatar } : {}),
    ...(input.leaderAgentId !== undefined
      ? { leaderAgentId: input.leaderAgentId }
      : {}),
    ...('kind' in input && input.kind !== undefined
      ? { kind: input.kind }
      : {}),
    ...(input.envInstructions !== undefined
      ? { envInstructions: input.envInstructions }
      : {}),
    ...(input.repoUrl !== undefined ? { repoUrl: input.repoUrl } : {}),
    ...(input.baseBranch !== undefined ? { baseBranch: input.baseBranch } : {}),
    ...(input.gitCredentialCliId !== undefined
      ? { gitCredentialCliId: input.gitCredentialCliId }
      : {}),
  };
}

async function activeAgent(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  orgId: string,
  agentId: string,
) {
  const [agent] = await tx
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        eq(schema.agents.id, agentId),
        isNull(schema.agents.deletedAt),
      ),
    )
    .for('share');
  if (!agent)
    throw new TeamError(
      400,
      'invalid_agent',
      'Team members must be active agents in the organization',
    );
}

async function validGitCredential(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  orgId: string,
  cliToolId: string | null | undefined,
) {
  if (!cliToolId) return;
  const [cli] = await tx
    .select({ id: schema.cliTools.id })
    .from(schema.cliTools)
    .where(
      and(eq(schema.cliTools.id, cliToolId), eq(schema.cliTools.orgId, orgId)),
    );
  if (!cli)
    throw new TeamError(
      400,
      'invalid_body',
      'Git credential CLI must belong to the organization',
    );
}

export async function loadTeam(
  db: Db,
  orgId: string,
  teamId: string,
): Promise<TeamDTO> {
  const [team] = await db
    .select()
    .from(schema.teams)
    .where(
      and(
        eq(schema.teams.orgId, orgId),
        eq(schema.teams.id, teamId),
        isNull(schema.teams.deletedAt),
      ),
    );
  if (!team) throw new TeamError(404, 'not_found', 'Team not found');
  const [leader] = await db
    .select({
      id: schema.agents.id,
      handle: schema.agents.handle,
      name: schema.agents.name,
    })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.id, team.leaderAgentId),
        eq(schema.agents.orgId, orgId),
        isNull(schema.agents.deletedAt),
      ),
    );
  if (!leader)
    throw new TeamError(409, 'team_leader_required', 'Team leader is inactive');
  const members = await db
    .select({
      id: schema.agents.id,
      handle: schema.agents.handle,
      name: schema.agents.name,
      avatar: schema.agents.avatar,
    })
    .from(schema.teamMembers)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.teamMembers.agentId))
    .where(
      and(
        eq(schema.teamMembers.teamId, team.id),
        isNull(schema.agents.deletedAt),
      ),
    )
    .orderBy(asc(schema.agents.handle));
  const [taskCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.assigneeTeamId, team.id),
        inArray(schema.tasks.status, [
          'open',
          'in_progress',
          'in_review',
          'blocked',
        ]),
      ),
    );
  return {
    id: team.id,
    kind: team.kind as TeamDTO['kind'],
    envInstructions: team.envInstructions,
    repoUrl: team.repoUrl,
    baseBranch: team.baseBranch,
    gitCredentialCliId: team.gitCredentialCliId,
    name: team.name,
    description: team.description,
    avatar: team.avatar,
    leader,
    members,
    activeTasks: taskCount?.count ?? 0,
  };
}

export async function listTeams(db: Db, orgId: string): Promise<TeamDTO[]> {
  const rows = await db
    .select({ id: schema.teams.id })
    .from(schema.teams)
    .where(and(eq(schema.teams.orgId, orgId), isNull(schema.teams.deletedAt)))
    .orderBy(asc(schema.teams.name), asc(schema.teams.id));
  return Promise.all(rows.map(({ id }) => loadTeam(db, orgId, id)));
}

export async function createTeam(
  db: Db,
  orgId: string,
  input: TeamInput,
): Promise<TeamDTO> {
  validate(input, true);
  const id = newId();
  try {
    await db.transaction(async (tx) => {
      await activeAgent(tx, orgId, input.leaderAgentId);
      await validGitCredential(tx, orgId, input.gitCredentialCliId);
      await tx.insert(schema.teams).values({
        id,
        orgId,
        name: input.name.trim(),
        description: input.description ?? '',
        avatar: input.avatar ?? null,
        leaderAgentId: input.leaderAgentId,
        kind: input.kind ?? 'general',
        envInstructions: input.envInstructions ?? '',
        repoUrl: input.repoUrl ?? null,
        baseBranch: input.baseBranch ?? null,
        gitCredentialCliId: input.gitCredentialCliId ?? null,
      });
      await tx
        .insert(schema.teamMembers)
        .values({ teamId: id, agentId: input.leaderAgentId });
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new TeamError(
        409,
        'team_name_taken',
        'Team name is already in use',
      );
    throw error;
  }
  return loadTeam(db, orgId, id);
}

export async function updateTeam(
  db: Db,
  orgId: string,
  teamId: string,
  input: TeamPatch,
): Promise<TeamDTO> {
  const patch = validate(input);
  try {
    await db.transaction(async (tx) => {
      const [team] = await tx
        .select()
        .from(schema.teams)
        .where(
          and(
            eq(schema.teams.id, teamId),
            eq(schema.teams.orgId, orgId),
            isNull(schema.teams.deletedAt),
          ),
        )
        .for('update');
      if (!team) throw new TeamError(404, 'not_found', 'Team not found');
      await validGitCredential(tx, orgId, patch.gitCredentialCliId);
      if (patch.leaderAgentId) {
        await activeAgent(tx, orgId, patch.leaderAgentId);
      }
      if (patch.leaderAgentId && patch.leaderAgentId !== team.leaderAgentId) {
        await tx
          .insert(schema.teamMembers)
          .values({ teamId, agentId: patch.leaderAgentId })
          .onConflictDoNothing();
      }
      await tx
        .update(schema.teams)
        .set(patch)
        .where(and(eq(schema.teams.id, teamId), eq(schema.teams.orgId, orgId)));
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw new TeamError(
        409,
        'team_name_taken',
        'Team name is already in use',
      );
    throw error;
  }
  return loadTeam(db, orgId, teamId);
}

export async function deleteTeam(
  db: Db,
  orgId: string,
  teamId: string,
): Promise<void> {
  const [row] = await db
    .update(schema.teams)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(schema.teams.id, teamId),
        eq(schema.teams.orgId, orgId),
        isNull(schema.teams.deletedAt),
      ),
    )
    .returning({ id: schema.teams.id });
  if (!row) throw new TeamError(404, 'not_found', 'Team not found');
  // Rotinas cujo dono ou responsável é o time removido param de disparar.
  await db
    .update(schema.routines)
    .set({ enabled: false, updatedAt: new Date() })
    .where(
      and(
        eq(schema.routines.orgId, orgId),
        sql`(${schema.routines.ownerTeamId} = ${teamId} or ${schema.routines.assigneeTeamId} = ${teamId})`,
      ),
    );
}

export async function addTeamMember(
  db: Db,
  orgId: string,
  teamId: string,
  agentId: string,
): Promise<TeamDTO> {
  await db.transaction(async (tx) => {
    const [team] = await tx
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.id, teamId),
          eq(schema.teams.orgId, orgId),
          isNull(schema.teams.deletedAt),
        ),
      )
      .for('update');
    if (!team) throw new TeamError(404, 'not_found', 'Team not found');
    await activeAgent(tx, orgId, agentId);
    await tx
      .insert(schema.teamMembers)
      .values({ teamId, agentId })
      .onConflictDoNothing();
  });
  return loadTeam(db, orgId, teamId);
}

export async function removeTeamMember(
  db: Db,
  orgId: string,
  teamId: string,
  agentId: string,
): Promise<TeamDTO> {
  await db.transaction(async (tx) => {
    const [team] = await tx
      .select()
      .from(schema.teams)
      .where(
        and(
          eq(schema.teams.id, teamId),
          eq(schema.teams.orgId, orgId),
          isNull(schema.teams.deletedAt),
        ),
      )
      .for('update');
    if (!team) throw new TeamError(404, 'not_found', 'Team not found');
    if (team.leaderAgentId === agentId)
      throw new TeamError(
        409,
        'team_leader_required',
        'Choose another leader before removing the current leader',
      );
    await tx
      .delete(schema.teamMembers)
      .where(
        and(
          eq(schema.teamMembers.teamId, teamId),
          eq(schema.teamMembers.agentId, agentId),
        ),
      );
  });
  return loadTeam(db, orgId, teamId);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}
