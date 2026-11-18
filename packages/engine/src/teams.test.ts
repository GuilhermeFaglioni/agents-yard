import { afterEach, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from './test-utils';

const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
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
