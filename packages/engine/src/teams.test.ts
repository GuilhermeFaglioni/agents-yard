import { afterEach, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from './test-utils';

const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

it('keeps team kind immutable at the engine boundary and requires dev repository before a root task', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const team = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Dev',
    leaderAgentId: fixture.yardieId,
    kind: 'dev',
    envInstructions: 'Use Bun',
  });
  expect(team).toMatchObject({
    kind: 'dev',
    envInstructions: 'Use Bun',
    repoUrl: null,
    baseBranch: null,
    gitCredentialCliId: null,
  });
  await expect(
    fixture.engine.createTask({
      orgId: fixture.orgId,
      author: { kind: 'member', memberId: fixture.memberId },
      title: 'Requires repository',
      criteria: ['Run safely'],
      assignee: { kind: 'team', id: team.id },
      verifierAgentId: fixture.outsiderAgentId,
    }),
  ).rejects.toMatchObject({ status: 409, code: 'team_repository_required' });
  const configured = await fixture.engine.updateTeam(fixture.orgId, team.id, {
    repoUrl: 'https://example.test/team/repo.git',
    baseBranch: 'main',
  });
  expect(configured).toMatchObject({
    kind: 'dev',
    repoUrl: 'https://example.test/team/repo.git',
    baseBranch: 'main',
  });
});

it('keeps the leader in the team and returns 409 if the leader is removed', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const team = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Dev',
    description: 'Builds the product',
    leaderAgentId: fixture.yardieId,
  });
  expect(team).toMatchObject({
    name: 'Dev',
    leader: { id: fixture.yardieId },
    members: [{ id: fixture.yardieId }],
  });
  await expect(
    fixture.engine.removeTeamMember(fixture.orgId, team.id, fixture.yardieId),
  ).rejects.toMatchObject({ status: 409, code: 'team_leader_required' });

  const changed = await fixture.engine.updateTeam(fixture.orgId, team.id, {
    leaderAgentId: fixture.outsiderAgentId,
  });
  expect(changed.leader.id).toBe(fixture.outsiderAgentId);
  expect(changed.members.map(({ id }) => id)).toContain(
    fixture.outsiderAgentId,
  );
  await fixture.engine.removeTeamMember(
    fixture.orgId,
    team.id,
    fixture.yardieId,
  );
  expect(
    (await fixture.engine.loadTeam(fixture.orgId, team.id)).members.map(
      ({ id }) => id,
    ),
  ).not.toContain(fixture.yardieId);
});

it('hides deleted teams from selectors while retaining their historical task reference', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const team = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Archive',
    leaderAgentId: fixture.yardieId,
  });
  await fixture.engine.deleteTeam(fixture.orgId, team.id);
  expect(await fixture.engine.listTeams(fixture.orgId)).toEqual([]);
  await expect(
    fixture.engine.loadTeam(fixture.orgId, team.id),
  ).rejects.toMatchObject({
    status: 404,
    code: 'not_found',
  });
  const [row] = await fixture.db
    .select()
    .from(schema.teams)
    .where(eq(schema.teams.id, team.id));
  expect(row?.deletedAt).toBeInstanceOf(Date);
});

it('includes team tasks in agent workload and leader activity', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const team = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Dev',
    leaderAgentId: fixture.yardieId,
  });
  await fixture.engine.addTeamMember(
    fixture.orgId,
    team.id,
    fixture.outsiderAgentId,
  );
  const task = await fixture.engine.createTask({
    orgId: fixture.orgId,
    author: { kind: 'member', memberId: fixture.memberId },
    title: 'Team work',
    criteria: ['The team delivers'],
    assignee: { kind: 'team', id: team.id },
    verifierAgentId: fixture.yardieId,
  });

  const agents = await fixture.engine.listAgents(fixture.orgId);
  const leader = agents.find(({ id }) => id === fixture.yardieId);
  const teammate = agents.find(({ id }) => id === fixture.outsiderAgentId);
  expect(leader).toMatchObject({
    teams: [{ id: team.id, name: 'Dev' }],
    activity: { state: 'working', taskId: task.id },
    openTasks: 1,
  });
  expect(teammate).toMatchObject({
    teams: [{ id: team.id, name: 'Dev' }],
    openTasks: 1,
  });
});

it('updates agent avatars and includes refreshed activity in the returned DTO', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const avatar = { type: 'emoji', value: '🦊' };
  const updated = await fixture.engine.updateAgent(
    fixture.orgId,
    fixture.yardieId,
    { avatar },
  );
  expect(updated.avatar).toEqual(avatar);
  expect(updated).toHaveProperty('activity.state');
});

it('prevents deleting an active team leader and removes deleted agents from membership', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const team = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Dev',
    leaderAgentId: fixture.yardieId,
  });
  await fixture.engine.addTeamMember(
    fixture.orgId,
    team.id,
    fixture.outsiderAgentId,
  );

  await expect(
    fixture.engine.deleteAgent(fixture.orgId, fixture.yardieId),
  ).rejects.toMatchObject({ status: 409, code: 'team_leader_required' });
  expect(
    (await fixture.engine.loadTeam(fixture.orgId, team.id)).members.map(
      ({ id }) => id,
    ),
  ).toContain(fixture.yardieId);

  await fixture.engine.deleteAgent(fixture.orgId, fixture.outsiderAgentId);
  expect(
    (await fixture.engine.loadTeam(fixture.orgId, team.id)).members.map(
      ({ id }) => id,
    ),
  ).not.toContain(fixture.outsiderAgentId);
});

it('serializes team validation against concurrent agent deletion', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const team = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Concurrent team',
    leaderAgentId: fixture.yardieId,
  });

  const [createResult, createDeleteResult] = await Promise.allSettled([
    fixture.engine.createTeam(fixture.orgId, {
      name: 'Concurrent create',
      leaderAgentId: fixture.outsiderAgentId,
    }),
    fixture.engine.deleteAgent(fixture.orgId, fixture.outsiderAgentId),
  ]);
  expect(
    createResult.status === 'fulfilled' ||
      createDeleteResult.status === 'fulfilled',
  ).toBe(true);
  const [outsider] = await fixture.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, fixture.outsiderAgentId));
  const activeTeams = await fixture.engine.listTeams(fixture.orgId);
  expect(
    activeTeams.some(
      ({ leader }) =>
        leader.id === fixture.outsiderAgentId && outsider?.deletedAt,
    ),
  ).toBe(false);

  const thirdAgentId = 'concurrent-third-agent';
  await fixture.db.insert(schema.agents).values({
    id: thirdAgentId,
    orgId: fixture.orgId,
    name: 'Third agent',
    handle: 'third_agent',
    instructions: '',
    brain: 'claude_code',
  });
  const [updateResult, updateDeleteResult] = await Promise.allSettled([
    fixture.engine.updateTeam(fixture.orgId, team.id, {
      leaderAgentId: thirdAgentId,
    }),
    fixture.engine.deleteAgent(fixture.orgId, thirdAgentId),
  ]);
  expect(
    updateResult.status === 'fulfilled' ||
      updateDeleteResult.status === 'fulfilled',
  ).toBe(true);
  const updatedTeams = await fixture.engine.listTeams(fixture.orgId);
  const [thirdAgent] = await fixture.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, thirdAgentId));
  expect(
    updatedTeams.some(
      ({ leader }) => leader.id === thirdAgentId && thirdAgent?.deletedAt,
    ),
  ).toBe(false);

  const memberAgentId = 'concurrent-member-agent';
  await fixture.db.insert(schema.agents).values({
    id: memberAgentId,
    orgId: fixture.orgId,
    name: 'Member agent',
    handle: 'member_agent',
    instructions: '',
    brain: 'claude_code',
  });
  const [addResult, addDeleteResult] = await Promise.allSettled([
    fixture.engine.addTeamMember(fixture.orgId, team.id, memberAgentId),
    fixture.engine.deleteAgent(fixture.orgId, memberAgentId),
  ]);
  expect(
    addResult.status === 'fulfilled' || addDeleteResult.status === 'fulfilled',
  ).toBe(true);
  const [memberAgent] = await fixture.db
    .select()
    .from(schema.agents)
    .where(eq(schema.agents.id, memberAgentId));
  if (memberAgent?.deletedAt)
    expect(
      await fixture.db
        .select()
        .from(schema.teamMembers)
        .where(eq(schema.teamMembers.agentId, memberAgentId)),
    ).toEqual([]);
});

it('allows reusing a team name after soft deletion', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const deleted = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Reusable',
    leaderAgentId: fixture.yardieId,
  });
  await fixture.engine.deleteTeam(fixture.orgId, deleted.id);
  const replacement = await fixture.engine.createTeam(fixture.orgId, {
    name: 'Reusable',
    leaderAgentId: fixture.yardieId,
  });
  expect(replacement.name).toBe('Reusable');
});

it('removing an agent disables routines it owns or is assigned to', async () => {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  {
    const routine = await fixture.engine.createRoutine({
      name: 'Owned by outsider',
      owner: { kind: 'agent', id: fixture.outsiderAgentId },
      createdByMemberId: fixture.memberId,
      scheduleKind: 'cron',
      cronExpression: '0 9 * * *',
      taskTitle: 'Do it',
      taskCriteria: ['Done'],
      assignee: { kind: 'agent', id: fixture.outsiderAgentId },
    });
    await fixture.engine.deleteAgent(fixture.orgId, fixture.outsiderAgentId);
    const [row] = await fixture.db
      .select()
      .from(schema.routines)
      .where(eq(schema.routines.id, routine.id));
    expect(row?.enabled).toBe(false);
  }
});
