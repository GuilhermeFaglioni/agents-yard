import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { redactActivity } from './agents';
import { createEngineFixture } from './test-utils';

// Spec: docs/specs/passo-12/09-presenca-viva.md (GUI-24)

const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

async function setup() {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const messageId = newId();
  await fixture.db.insert(schema.messages).values({
    id: messageId,
    orgId: fixture.orgId,
    channelId: fixture.channelId,
    authorKind: 'member',
    authorMemberId: fixture.memberId,
    body: 'oi @yardie',
    hop: 0,
  });
  const runId = newId();
  const addRun = async (status: string, taskId?: string) => {
    await fixture.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: fixture.orgId,
      agentId: fixture.yardieId,
      channelId: fixture.channelId,
      triggerMessageId: messageId,
      status,
      hop: 0,
      transcript: { version: 1, turns: [] },
      ...(taskId ? { taskId } : {}),
    });
  };
  let seq = 0;
  const addStep = async (kind: string, data: Record<string, unknown>) => {
    seq += 1;
    await fixture.db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: fixture.orgId,
      runId,
      seq,
      kind,
      data,
    });
  };
  const activity = async () =>
    (await fixture.engine.loadAgent(fixture.orgId, fixture.yardieId)).activity;
  const setStatus = (status: string) =>
    fixture.db
      .update(schema.agentRuns)
      .set({ status })
      .where(eq(schema.agentRuns.id, runId));
  return { fixture, runId, addRun, addStep, activity, setStatus };
}

describe('presença viva no engine', () => {
  it('A1: run queued vira detail queued; running sem passos vira thinking', async () => {
    const t = await setup();
    await t.addRun('queued');
    expect(await t.activity()).toMatchObject({
      state: 'working',
      runId: t.runId,
      detail: 'queued',
    });
    await t.setStatus('running');
    const running = await t.activity();
    expect(running).toMatchObject({ state: 'working', detail: 'thinking' });
    expect(running.tool).toBeUndefined();
  });

  it('A2: tool_call aberto vira detail tool com o nome; o tool_result fecha e volta a thinking', async () => {
    const t = await setup();
    await t.addRun('running');
    await t.addStep('tool_call', { toolUseId: 'u1', name: 'Read', input: {} });
    await t.addStep('tool_result', { toolUseId: 'u1', ok: true, output: '' });
    await t.addStep('tool_call', { toolUseId: 'u2', name: 'Bash', input: {} });
    expect(await t.activity()).toMatchObject({
      state: 'working',
      detail: 'tool',
      tool: 'Bash',
    });
    await t.addStep('tool_result', { toolUseId: 'u2', ok: true, output: '' });
    const after = await t.activity();
    expect(after.detail).toBe('thinking');
    expect(after.tool).toBeUndefined();
  });

  it('A3: waiting_approval, waiting_input e waiting_agents viram approval, question e agents', async () => {
    const t = await setup();
    await t.addRun('waiting_approval');
    expect(await t.activity()).toMatchObject({
      state: 'waiting',
      detail: 'approval',
    });
    await t.setStatus('waiting_input');
    expect((await t.activity()).detail).toBe('question');
    await t.setStatus('waiting_agents');
    expect((await t.activity()).detail).toBe('agents');
  });

  it('A4: waiting_human vira blocked com o canal da run', async () => {
    const t = await setup();
    await t.addRun('waiting_human');
    expect(await t.activity()).toMatchObject({
      state: 'waiting',
      detail: 'blocked',
      runId: t.runId,
      channelId: t.fixture.channelId,
    });
  });

  it('A5: sem run aberta, tarefa atribuída em blocked vira waiting/blocked com taskId; run aberta vence', async () => {
    const t = await setup();
    const task = await t.fixture.engine.createTask({
      orgId: t.fixture.orgId,
      author: { kind: 'member', memberId: t.fixture.memberId },
      title: 'Precisa de ajuda',
      criteria: ['Feito'],
      assignee: { kind: 'agent', id: t.fixture.yardieId },
    });
    await t.fixture.db
      .update(schema.tasks)
      .set({
        status: 'blocked',
        blocker: { reason: 'sem acesso', needs: 'a chave', by: 'agent' },
      })
      .where(eq(schema.tasks.id, task.id));
    // createTask pode ter enfileirado uma run; o teste quer o caso sem run aberta
    await t.fixture.db
      .update(schema.agentRuns)
      .set({ status: 'done' })
      .where(eq(schema.agentRuns.agentId, t.fixture.yardieId));
    const blocked = await t.activity();
    expect(blocked).toMatchObject({
      state: 'waiting',
      detail: 'blocked',
      taskId: task.id,
    });
    expect(blocked.runId).toBeUndefined();
    await t.addRun('running');
    expect(await t.activity()).toMatchObject({
      state: 'working',
      detail: 'thinking',
      runId: t.runId,
    });
  });
});

describe('redactActivity', () => {
  it('A6: sem tarefa visível tira taskId e tool; sem canal visível tira channelId e tool', () => {
    const activity = {
      state: 'working' as const,
      runId: 'r1',
      taskId: 't1',
      detail: 'tool' as const,
      tool: 'Bash',
    };
    expect(redactActivity(activity, { task: false, channel: true })).toEqual({
      state: 'working',
      runId: 'r1',
      detail: 'tool',
    });
    expect(redactActivity(activity, { task: true, channel: true })).toEqual(
      activity,
    );
    const blocked = {
      state: 'waiting' as const,
      runId: 'r1',
      detail: 'blocked' as const,
      channelId: 'c1',
    };
    expect(redactActivity(blocked, { task: true, channel: false })).toEqual({
      state: 'waiting',
      runId: 'r1',
      detail: 'blocked',
    });
  });
});
