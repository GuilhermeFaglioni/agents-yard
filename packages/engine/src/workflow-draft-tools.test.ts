import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { workflowLeadExample } from '@agents-yard/protocol';
import { createToolGateway } from './gateway/gateway';
import { createEngineFixture } from './test-utils';

// GUI-61 · A2–A5, A9: ferramentas de rascunho de workflow do bot do workspace.
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const WORKFLOW_TOOLS = [
  'workflow_context',
  'workflow_draft',
  'workflow_propose_change',
];

async function setup(role: 'workspace_bot' | 'agent', reason?: 'verify') {
  const f = await createEngineFixture();
  fixtures.push(f);
  let agentId = f.yardieId;
  if (role === 'workspace_bot') {
    agentId = newId();
    await f.db.insert(schema.agents).values({
      id: agentId,
      orgId: f.orgId,
      name: 'Yard',
      handle: 'yard',
      instructions: 'Bot do workspace.',
      brain: 'claude_code',
      role: 'workspace_bot',
    });
  }
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body: 'monta um workflow de leads',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status: 'running',
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
    ...(reason ? { reason } : {}),
  });
  const ctx = {
    orgId: f.orgId,
    runId,
    agentId,
    channelId: f.channelId,
    triggerMemberId: f.memberId,
    turnSeq: 1,
  };
  const gateway = createToolGateway({
    db: f.db,
    queue: f.queue,
    events: { publish: () => {} },
  });
  return { ...f, ctx, gateway };
}
const names = async (s: Awaited<ReturnType<typeof setup>>) =>
  (await s.gateway.listTools(s.ctx)).map((t) => t.name);
const call = (
  s: Awaited<ReturnType<typeof setup>>,
  name: string,
  input: unknown,
) => s.gateway.call(s.ctx, { name, input });

describe('ferramentas de workflow do bot (GUI-61)', () => {
  it('A4: aparecem só para o bot do workspace e nunca em verify', async () => {
    const bot = await setup('workspace_bot');
    expect(await names(bot)).toEqual(expect.arrayContaining(WORKFLOW_TOOLS));
    const agent = await setup('agent');
    for (const tool of WORKFLOW_TOOLS)
      expect(await names(agent)).not.toContain(tool);
    const verify = await setup('workspace_bot', 'verify');
    for (const tool of WORKFLOW_TOOLS)
      expect(await names(verify)).not.toContain(tool);
  });

  it('A4: agente comum que chama a ferramenta recebe erro e nada é gravado', async () => {
    const s = await setup('agent');
    const result = await call(s, 'workflow_draft', {
      name: 'Leads',
      request: 'leads',
      definition: workflowLeadExample(s.yardieId),
    });
    expect(result.isError).toBe(true);
    expect(await s.db.select().from(schema.workflowDrafts)).toHaveLength(0);
  });

  it('A2: o exemplo do lead vira rascunho com link e nada é publicado', async () => {
    const s = await setup('workspace_bot');
    const result = await call(s, 'workflow_draft', {
      name: 'Leads do WhatsApp',
      request:
        'Quando chegar lead no WhatsApp, classifica, se for quente me pede aprovação e responde, se não, volta em dois dias',
      definition: workflowLeadExample(s.yardieId),
    });
    expect(result.isError).toBe(false);
    const [draft] = await s.db.select().from(schema.workflowDrafts);
    expect(draft?.status).toBe('pending');
    expect(draft?.proposedByAgentId).toBe(s.ctx.agentId);
    expect(draft?.channelId).toBe(s.channelId);
    expect(result.content).toContain(`/workflows/drafts/${draft!.id}`);
    expect(result.content).toMatch(/não está publicado/i);
    expect(await s.db.select().from(schema.workflows)).toHaveLength(0);
  });

  it('A3: definição inválida devolve os motivos para o bot corrigir', async () => {
    const s = await setup('workspace_bot');
    const result = await call(s, 'workflow_draft', {
      name: 'Leads',
      request: 'leads',
      definition: { ...workflowLeadExample(s.yardieId), start: 'nada' },
    });
    expect(result.isError).toBe(true);
    expect(result.content).toContain('start node not found');
    expect(await s.db.select().from(schema.workflowDrafts)).toHaveLength(0);
  });

  it('A5: mudança por conversa devolve a diferença e não toca na versão publicada', async () => {
    const s = await setup('workspace_bot');
    const def = workflowLeadExample(s.yardieId);
    const { workflow, version } = await s.engine.createWorkflow({
      orgId: s.orgId,
      name: 'Leads',
      createdByMemberId: s.memberId,
      definition: def,
    });
    const result = await call(s, 'workflow_propose_change', {
      workflowId: workflow.id,
      request: 'Adiciona um passo que avisa no canal geral',
      definition: {
        ...def,
        nodes: [
          ...def.nodes,
          {
            id: 'avisar',
            type: 'message',
            channel: 'app',
            to: s.channelId,
            text: 'Lead respondido',
          },
        ],
        edges: [...def.edges, { from: 'responder', to: 'avisar' }],
      },
    });
    expect(result.isError).toBe(false);
    expect(result.content).toContain('+ nó avisar (message)');
    expect(result.content).toContain('+ ligação responder → avisar');
    const found = await s.engine.getWorkflow(s.orgId, workflow.id);
    expect(found?.version?.id).toBe(version.id);
    const [draft] = await s.db.select().from(schema.workflowDrafts);
    expect(draft?.workflowId).toBe(workflow.id);
    expect(draft?.baseVersionId).toBe(version.id);
  });

  it('A9: o contexto traz catálogo, agentes e a definição pedida', async () => {
    const s = await setup('workspace_bot');
    const result = await call(s, 'workflow_context', {});
    expect(result.isError).toBe(false);
    const parsed = JSON.parse(result.content) as {
      nodeTypes: { type: string }[];
      agents: { id: string }[];
    };
    expect(parsed.nodeTypes.map((n) => n.type)).toContain('approval');
    expect(parsed.agents.map((a) => a.id)).toContain(s.yardieId);
    expect(parsed.agents.map((a) => a.id)).not.toContain(s.ctx.agentId);
  });
});
