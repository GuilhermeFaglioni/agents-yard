import { afterEach, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import {
  createEngine,
  createToolGateway,
  MemoryJobQueue,
} from '@agents-yard/engine';
import { createApp } from './app';
import { createAuth } from './auth';
import { createEngineEvents, createMemoryEventBus } from './realtime/events';
import { createTestSession } from './test-auth';

// Workflows · 01 · motor durável (GUI-49): rotas.
const dbs: Awaited<ReturnType<typeof createTestDb>>[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.$client.close();
});

async function fixture() {
  const db = await createTestDb();
  dbs.push(db);
  const auth = createAuth({
    db,
    secret: 'test-secret-that-is-at-least-32-characters-long',
    baseURL: 'http://localhost:3000',
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: false,
  });
  const eventBus = createMemoryEventBus();
  const queue = new MemoryJobQueue();
  const engine = createEngine({
    db,
    queue,
    brainFor: () => ({ kind: 'claude_code' as const, async *run() {} }),
    events: createEngineEvents(eventBus, () => {}),
  });
  const gateway = createToolGateway({ db, queue, events: { publish() {} } });
  const app = createApp({
    db,
    auth,
    engine: { ...engine, gateway },
    eventBus,
    trustedOrigins: ['http://localhost:3000'],
  });
  const owner = await createTestSession(db);
  const member = await createTestSession(db);
  const orgId = newId();
  const agentId = newId();
  await db
    .insert(schema.organizations)
    .values({ id: orgId, name: 'Org', slug: orgId });
  await db.insert(schema.members).values([
    { id: newId(), orgId, userId: owner.user.id, role: 'owner' },
    { id: newId(), orgId, userId: member.user.id, role: 'member' },
  ]);
  await db.insert(schema.agents).values({
    id: agentId,
    orgId,
    name: 'Yardie',
    handle: 'yardie',
    instructions: 'help',
    brain: 'claude_code',
  });
  const call = (
    who: 'owner' | 'member',
    method: string,
    path: string,
    body?: unknown,
  ) =>
    app.request(`/api/orgs/${orgId}${path}`, {
      method,
      headers: {
        cookie: (who === 'owner' ? owner : member).cookie,
        origin: 'http://localhost:3000',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, agentId, engine, queue, orgId };
}

const definition = (agentId: string, title = 'Pesquisar') => ({
  version: 1,
  trigger: { kind: 'manual' },
  start: 'aprovacao',
  nodes: [
    { id: 'aprovacao', type: 'wait', mode: 'event', event: 'aprovado' },
    { id: 'pesquisa', type: 'agent', agentId, title, criteria: ['Feito'] },
  ],
  edges: [{ from: 'aprovacao', to: 'pesquisa' }],
});

it('A12: owner cria, publica, dispara, sinaliza e lê os passos; membro só lê', async () => {
  const { call, agentId, engine, queue } = await fixture();
  const invalid = await call('owner', 'POST', '/workflows', {
    name: 'X',
    definition: { version: 1, nodes: [] },
  });
  expect(invalid.status).toBe(400);
  const invalidBody = (await invalid.json()) as {
    error: { code: string; details: string[] };
  };
  expect(invalidBody.error.code).toBe('invalid_workflow');
  expect(invalidBody.error.details.length).toBeGreaterThan(0);

  expect(
    (
      await call('member', 'POST', '/workflows', {
        name: 'X',
        definition: definition(agentId),
      })
    ).status,
  ).toBe(403);
  const created = await call('owner', 'POST', '/workflows', {
    name: 'Cotação',
    definition: definition(agentId),
  });
  expect(created.status).toBe(201);
  const { workflow } = (await created.json()) as { workflow: { id: string } };

  const listed = (await (await call('member', 'GET', '/workflows')).json()) as {
    workflows: { id: string }[];
  };
  expect(listed.workflows.map(({ id }) => id)).toEqual([workflow.id]);

  expect(
    (
      await call('member', 'POST', `/workflows/${workflow.id}/versions`, {
        definition: definition(agentId),
      })
    ).status,
  ).toBe(403);
  const published = await call(
    'owner',
    'POST',
    `/workflows/${workflow.id}/versions`,
    { definition: definition(agentId, 'v2') },
  );
  expect(published.status).toBe(201);
  const detail = (await (
    await call('member', 'GET', `/workflows/${workflow.id}`)
  ).json()) as {
    version: { version: number; definition: { nodes: { title?: string }[] } };
  };
  expect(detail.version.version).toBe(2);
  expect(detail.version.definition.nodes[1]?.title).toBe('v2');

  expect(
    (await call('member', 'POST', `/workflows/${workflow.id}/runs`, {})).status,
  ).toBe(403);
  const started = await call(
    'owner',
    'POST',
    `/workflows/${workflow.id}/runs`,
    { input: { a: 1 } },
  );
  expect(started.status).toBe(202);
  const { run } = (await started.json()) as {
    run: { id: string; status: string };
  };
  expect(run.status).toBe('running');
  for (const job of queue.jobs.filter((item) => item.name === 'workflow.step'))
    await engine.executeWorkflowStep(job.payload.stepId);

  expect(
    (
      await call('member', 'POST', `/workflow-runs/${run.id}/events`, {
        event: 'aprovado',
      })
    ).status,
  ).toBe(403);
  const signaled = await call(
    'owner',
    'POST',
    `/workflow-runs/${run.id}/events`,
    { event: 'aprovado', payload: { ok: true } },
  );
  expect(signaled.status).toBe(200);
  expect(await signaled.json()).toEqual({ resumed: 1 });

  const runs = (await (
    await call('member', 'GET', `/workflows/${workflow.id}/runs`)
  ).json()) as { runs: { id: string }[] };
  expect(runs.runs.map(({ id }) => id)).toEqual([run.id]);
  const runDetail = (await (
    await call('member', 'GET', `/workflow-runs/${run.id}`)
  ).json()) as {
    steps: { nodeId: string; status: string; output: unknown }[];
  };
  expect(runDetail.steps.map(({ nodeId, status }) => [nodeId, status])).toEqual(
    [
      ['aprovacao', 'succeeded'],
      ['pesquisa', 'pending'],
    ],
  );
  expect(runDetail.steps[0]?.output).toEqual({
    event: 'aprovado',
    payload: { ok: true },
  });
  expect((await call('owner', 'GET', '/workflow-runs/nada')).status).toBe(404);
  expect((await call('owner', 'GET', '/workflows/nada')).status).toBe(404);

  // GUI-51 A5: reexecutar um passo; execução ainda ativa responde 409 run_active.
  const first = (
    runDetail as unknown as { steps: { id: string; input: unknown }[] }
  ).steps[0];
  expect(first?.input).toEqual({ a: 1 });
  const retryPath = `/workflow-runs/${run.id}/steps/${first?.id}/retry`;
  expect((await call('member', 'POST', retryPath, {})).status).toBe(403);
  const active = await call('owner', 'POST', retryPath, {});
  expect(active.status).toBe(409);
  expect(
    ((await active.json()) as { error: { code: string } }).error.code,
  ).toBe('run_active');
  expect(
    (
      await call(
        'owner',
        'POST',
        `/workflow-runs/${run.id}/steps/nada/retry`,
        {},
      )
    ).status,
  ).toBe(404);
});

it('GUI-68 A8: aprovação de workflow aparece nos pendentes e é decidida pela rota de aprovações', async () => {
  const { call, engine, queue } = await fixture();
  const created = await call('owner', 'POST', '/workflows', {
    name: 'Proposta',
    definition: {
      version: 1,
      trigger: { kind: 'manual' },
      start: 'aprova',
      nodes: [
        { id: 'aprova', type: 'approval', title: 'Enviar proposta?' },
        { id: 'depois', type: 'wait', mode: 'duration', seconds: 60 },
      ],
      edges: [{ from: 'aprova', to: 'depois', branch: 'approved' }],
    },
  });
  expect(created.status).toBe(201);
  const { workflow } = (await created.json()) as { workflow: { id: string } };
  const started = await call(
    'owner',
    'POST',
    `/workflows/${workflow.id}/runs`,
    {},
  );
  const { run } = (await started.json()) as { run: { id: string } };
  for (const job of queue.jobs.filter((item) => item.name === 'workflow.step'))
    await engine.executeWorkflowStep(job.payload.stepId);

  const pending = (await (
    await call('owner', 'GET', '/approvals/pending')
  ).json()) as { approvals: Record<string, unknown>[] };
  expect(pending.approvals).toHaveLength(1);
  const [approval] = pending.approvals;
  expect(approval).toMatchObject({
    kind: 'workflow',
    title: 'Enviar proposta?',
    channelId: null,
    agent: null,
    workflow: { id: workflow.id, name: 'Proposta', runId: run.id },
  });
  const memberPending = (await (
    await call('member', 'GET', '/approvals/pending')
  ).json()) as { approvals: unknown[] };
  expect(memberPending.approvals).toEqual([]);

  const path = `/approvals/${approval!.id}/decision`;
  expect(
    (await call('member', 'POST', path, { decision: 'approve' })).status,
  ).toBe(403);
  expect(
    (
      await call('owner', 'POST', path, {
        decision: 'approve',
        validity: '1h',
      })
    ).status,
  ).toBe(400);
  const decided = await call('owner', 'POST', path, { decision: 'approve' });
  expect(decided.status).toBe(200);
  expect(await decided.json()).toMatchObject({
    approval: { id: approval!.id, status: 'approved' },
  });
  expect((await call('owner', 'POST', path, { decision: 'deny' })).status).toBe(
    409,
  );
  const detail = (await (
    await call('owner', 'GET', `/workflow-runs/${run.id}`)
  ).json()) as { steps: { nodeId: string; status: string }[] };
  expect(detail.steps.map(({ nodeId, status }) => [nodeId, status])).toEqual([
    ['aprova', 'succeeded'],
    ['depois', 'pending'],
  ]);
});

it('GUI-53 A6: dispara em ensaio com payload de exemplo e lê o relatório', async () => {
  const { call } = await fixture();
  const created = await call('owner', 'POST', '/workflows', {
    name: 'Aviso',
    definition: {
      version: 1,
      trigger: { kind: 'manual' },
      start: 'm',
      nodes: [
        {
          id: 'm',
          type: 'message',
          channel: 'whatsapp',
          to: '5531999990000',
          text: 'Oi {{ input.nome }}',
        },
      ],
      edges: [],
    },
  });
  expect(created.status).toBe(201);
  const { workflow } = (await created.json()) as { workflow: { id: string } };
  expect(
    (
      await call('member', 'POST', `/workflows/${workflow.id}/runs`, {
        rehearsal: true,
      })
    ).status,
  ).toBe(403);
  const started = await call(
    'owner',
    'POST',
    `/workflows/${workflow.id}/runs`,
    {
      input: { nome: 'Ana' },
      rehearsal: true,
    },
  );
  expect(started.status).toBe(202);
  const { run } = (await started.json()) as {
    run: { id: string; rehearsal: boolean };
  };
  expect(run.rehearsal).toBe(true);
  const report = await call(
    'member',
    'GET',
    `/workflow-runs/${run.id}/rehearsal`,
  );
  expect(report.status).toBe(200);
  expect(await report.json()).toEqual({ writes: [] });
  const normal = await call(
    'owner',
    'POST',
    `/workflows/${workflow.id}/runs`,
    {},
  );
  const { run: normalRun } = (await normal.json()) as {
    run: { rehearsal: boolean };
  };
  expect(normalRun.rehearsal).toBe(false);
});

// Workflows · 06 · workflow por conversa (GUI-61): rascunhos.
it('A10: membro lê rascunhos; só owner publica e descarta; publicado não volta', async () => {
  const { call, agentId, engine, orgId } = await fixture();
  const { draft } = await engine.createWorkflowDraft({
    orgId,
    name: 'Leads',
    request: 'monta o fluxo de leads',
    definition: definition(agentId),
  });
  const other = await engine.createWorkflowDraft({
    orgId,
    name: 'Outro',
    request: 'outro fluxo',
    definition: definition(agentId),
  });

  const list = await call('member', 'GET', '/workflow-drafts');
  expect(list.status).toBe(200);
  const listed = (await list.json()) as { drafts: { id: string }[] };
  expect(listed.drafts.map((d) => d.id).sort()).toEqual(
    [draft.id, other.draft.id].sort(),
  );
  const read = await call('member', 'GET', `/workflow-drafts/${draft.id}`);
  expect(read.status).toBe(200);
  const body = (await read.json()) as {
    draft: { id: string; definition: { start: string } };
    current: unknown;
    diff: { addedNodes: unknown[] };
    stale: boolean;
  };
  expect(body.draft.definition.start).toBe('aprovacao');
  expect(body.current).toBeNull();
  expect(body.diff.addedNodes).toHaveLength(2);
  expect(body.stale).toBe(false);

  expect(
    (await call('member', 'POST', `/workflow-drafts/${draft.id}/publish`))
      .status,
  ).toBe(403);
  expect(
    (await call('member', 'POST', `/workflow-drafts/${draft.id}/discard`))
      .status,
  ).toBe(403);

  const published = await call(
    'owner',
    'POST',
    `/workflow-drafts/${draft.id}/publish`,
  );
  expect(published.status).toBe(201);
  const result = (await published.json()) as { workflowId: string };
  const workflow = await call(
    'member',
    'GET',
    `/workflows/${result.workflowId}`,
  );
  expect(workflow.status).toBe(200);
  expect(
    (await call('owner', 'POST', `/workflow-drafts/${draft.id}/publish`))
      .status,
  ).toBe(409);

  const discarded = await call(
    'owner',
    'POST',
    `/workflow-drafts/${other.draft.id}/discard`,
  );
  expect(discarded.status).toBe(200);
  const after = (await (
    await call('member', 'GET', '/workflow-drafts')
  ).json()) as { drafts: unknown[] };
  expect(after.drafts).toEqual([]);
  expect(
    (await call('member', 'GET', '/workflow-drafts/nao-existe')).status,
  ).toBe(404);
});
