import { afterEach, expect, it } from 'bun:test';
import {
  addAgentGoal,
  listAgentGoals,
  removeAgentGoal,
  runAgentGoalTool,
  updateAgentGoal,
} from './agent-goals';
import { createEngineFixture } from './test-utils';

const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});
async function setup() {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  return fixture;
}

it('A3: adiciona, lista em ordem, atualiza e remove objetivos', async () => {
  const f = await setup();
  const a = await addAgentGoal(
    f.db,
    f.orgId,
    f.yardieId,
    '  Publicar o relatório  ',
  );
  const b = await addAgentGoal(
    f.db,
    f.orgId,
    f.yardieId,
    'Zerar a fila de bugs',
  );
  expect(a.text).toBe('Publicar o relatório');
  expect(a.status).toBe('active');
  expect(
    (await listAgentGoals(f.db, f.orgId, f.yardieId)).map((g) => g.id),
  ).toEqual([a.id, b.id]);

  const updated = await updateAgentGoal(f.db, f.orgId, f.yardieId, a.id, {
    status: 'done',
    text: 'Relatório publicado',
  });
  expect(updated).toMatchObject({
    id: a.id,
    status: 'done',
    text: 'Relatório publicado',
  });

  await removeAgentGoal(f.db, f.orgId, f.yardieId, b.id);
  expect(
    (await listAgentGoals(f.db, f.orgId, f.yardieId)).map((g) => g.id),
  ).toEqual([a.id]);
});

it('A3: rejeita texto em branco ou acima de 500 caracteres', async () => {
  const f = await setup();
  await expect(
    addAgentGoal(f.db, f.orgId, f.yardieId, '   '),
  ).rejects.toMatchObject({ status: 400 });
  await expect(
    addAgentGoal(f.db, f.orgId, f.yardieId, 'x'.repeat(501)),
  ).rejects.toMatchObject({ status: 400 });
});

it('A4: agente de outra org não aceita objetivo e a listagem vem vazia', async () => {
  const f = await setup();
  await expect(
    addAgentGoal(f.db, f.otherOrgId, f.yardieId, 'Meta'),
  ).rejects.toMatchObject({ status: 404 });
  expect(await listAgentGoals(f.db, f.otherOrgId, f.yardieId)).toEqual([]);
  const goal = await addAgentGoal(f.db, f.orgId, f.yardieId, 'Meta');
  await expect(
    removeAgentGoal(f.db, f.otherOrgId, f.yardieId, goal.id),
  ).rejects.toMatchObject({ status: 404 });
});

it('A2 (fatia 2): progresso é gravado, done sem progresso vira 100 e valor fora de 0–100 é rejeitado', async () => {
  const f = await setup();
  const goal = await addAgentGoal(
    f.db,
    f.orgId,
    f.yardieId,
    'Publicar o relatório',
  );
  expect(goal.progress).toBe(0);
  const half = await updateAgentGoal(f.db, f.orgId, f.yardieId, goal.id, {
    progress: 50,
  });
  expect(half.progress).toBe(50);
  const done = await updateAgentGoal(f.db, f.orgId, f.yardieId, goal.id, {
    status: 'done',
  });
  expect(done).toMatchObject({ status: 'done', progress: 100 });
  await expect(
    updateAgentGoal(f.db, f.orgId, f.yardieId, goal.id, { progress: 150 }),
  ).rejects.toMatchObject({ status: 400, code: 'invalid_goal' });
  await expect(
    updateAgentGoal(f.db, f.orgId, f.yardieId, goal.id, { progress: 12.5 }),
  ).rejects.toMatchObject({ status: 400, code: 'invalid_goal' });
  expect((await listAgentGoals(f.db, f.orgId, f.yardieId))[0]?.progress).toBe(
    100,
  );
});

it('A3 (fatia 2): update_goal muda progresso e status do próprio agente', async () => {
  const f = await setup();
  const goal = await addAgentGoal(f.db, f.orgId, f.yardieId, 'Zerar a fila');
  const result = await runAgentGoalTool(
    f.db,
    { orgId: f.orgId, agentId: f.yardieId },
    'update_goal',
    { goalId: goal.id, progress: 30 },
  );
  expect(result.isError).toBe(false);
  expect(JSON.parse(result.content)).toMatchObject({
    id: goal.id,
    progress: 30,
    status: 'active',
  });
  const finished = await runAgentGoalTool(
    f.db,
    { orgId: f.orgId, agentId: f.yardieId },
    'update_goal',
    { goalId: goal.id, status: 'done' },
  );
  expect(JSON.parse(finished.content)).toMatchObject({
    status: 'done',
    progress: 100,
  });
});

it('A3 (fatia 2): update_goal de outro agente dá not_found e texto na entrada é rejeitado', async () => {
  const f = await setup();
  const goal = await addAgentGoal(f.db, f.orgId, f.yardieId, 'Meta do Yardie');
  const other = await runAgentGoalTool(
    f.db,
    { orgId: f.orgId, agentId: 'agente-inexistente' },
    'update_goal',
    { goalId: goal.id, progress: 10 },
  );
  expect(other.isError).toBe(true);
  expect(other.content).toContain('not_found');
  const withText = await runAgentGoalTool(
    f.db,
    { orgId: f.orgId, agentId: f.yardieId },
    'update_goal',
    { goalId: goal.id, text: 'novo texto' },
  );
  expect(withText.isError).toBe(true);
  expect((await listAgentGoals(f.db, f.orgId, f.yardieId))[0]).toMatchObject({
    text: 'Meta do Yardie',
    progress: 0,
  });
});
