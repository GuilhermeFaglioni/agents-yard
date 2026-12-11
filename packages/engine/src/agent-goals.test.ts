import { afterEach, expect, it } from 'bun:test';
import {
  addAgentGoal,
  listAgentGoals,
  removeAgentGoal,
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
  const a = await addAgentGoal(f.db, f.orgId, f.yardieId, '  Publicar o relatório  ');
  const b = await addAgentGoal(f.db, f.orgId, f.yardieId, 'Zerar a fila de bugs');
  expect(a.text).toBe('Publicar o relatório');
  expect(a.status).toBe('active');
  expect((await listAgentGoals(f.db, f.orgId, f.yardieId)).map((g) => g.id)).toEqual([a.id, b.id]);

  const updated = await updateAgentGoal(f.db, f.orgId, f.yardieId, a.id, { status: 'done', text: 'Relatório publicado' });
  expect(updated).toMatchObject({ id: a.id, status: 'done', text: 'Relatório publicado' });

  await removeAgentGoal(f.db, f.orgId, f.yardieId, b.id);
  expect((await listAgentGoals(f.db, f.orgId, f.yardieId)).map((g) => g.id)).toEqual([a.id]);
});

it('A3: rejeita texto em branco ou acima de 500 caracteres', async () => {
  const f = await setup();
  await expect(addAgentGoal(f.db, f.orgId, f.yardieId, '   ')).rejects.toMatchObject({ status: 400 });
  await expect(addAgentGoal(f.db, f.orgId, f.yardieId, 'x'.repeat(501))).rejects.toMatchObject({ status: 400 });
});

it('A4: agente de outra org não aceita objetivo e a listagem vem vazia', async () => {
  const f = await setup();
  await expect(addAgentGoal(f.db, f.otherOrgId, f.yardieId, 'Meta')).rejects.toMatchObject({ status: 404 });
  expect(await listAgentGoals(f.db, f.otherOrgId, f.yardieId)).toEqual([]);
  const goal = await addAgentGoal(f.db, f.orgId, f.yardieId, 'Meta');
  await expect(removeAgentGoal(f.db, f.otherOrgId, f.yardieId, goal.id)).rejects.toMatchObject({ status: 404 });
});
