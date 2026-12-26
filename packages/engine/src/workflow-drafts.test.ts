import { describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { workflowLeadExample } from '@agents-yard/protocol';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from './test-utils';

const T0 = new Date('2026-12-21T12:00:00.000Z');
const REQUEST =
  'Quando chegar lead no WhatsApp, classifica, se for quente me pede aprovação e responde, se não, volta em dois dias';

describe('rascunhos de workflow (GUI-61)', () => {
  it('A2: o exemplo do lead vira rascunho pendente e não cria workflow', async () => {
    const fx = await createEngineFixture();
    const { draft, diff } = await fx.engine.createWorkflowDraft(
      {
        orgId: fx.orgId,
        name: 'Leads do WhatsApp',
        request: REQUEST,
        definition: workflowLeadExample(fx.yardieId),
        agentId: fx.yardieId,
        channelId: fx.channelId,
      },
      T0,
    );
    expect(draft.status).toBe('pending');
    expect(draft.workflowId).toBeNull();
    expect(diff.addedNodes.map((n) => n.type).sort()).toEqual([
      'agent',
      'agent',
      'approval',
      'decide',
      'wait',
    ]);
    expect(await fx.engine.listWorkflows(fx.orgId)).toHaveLength(0);
    const pending = await fx.engine.listWorkflowDrafts(fx.orgId);
    expect(pending.map((d) => d.id)).toEqual([draft.id]);
  });

  it('A3: definição inválida ou agente de outra org não grava nada', async () => {
    const fx = await createEngineFixture();
    const broken = { ...workflowLeadExample(fx.yardieId), start: 'nada' };
    await expect(
      fx.engine.createWorkflowDraft({
        orgId: fx.orgId,
        name: 'Quebrado',
        request: REQUEST,
        definition: broken,
      }),
    ).rejects.toThrow(/start node not found/);
    await expect(
      fx.engine.createWorkflowDraft({
        orgId: fx.orgId,
        name: 'Agente estranho',
        request: REQUEST,
        definition: workflowLeadExample(newId()),
      }),
    ).rejects.toThrow(/Unknown agent/);
    expect(await fx.engine.listWorkflowDrafts(fx.orgId)).toHaveLength(0);
  });

  it('A6: publicar rascunho novo cria o workflow e não publica duas vezes', async () => {
    const fx = await createEngineFixture();
    const { draft } = await fx.engine.createWorkflowDraft({
      orgId: fx.orgId,
      name: 'Leads do WhatsApp',
      request: REQUEST,
      definition: workflowLeadExample(fx.yardieId),
    });
    const published = await fx.engine.publishWorkflowDraft(
      fx.orgId,
      draft.id,
      fx.memberId,
      T0,
    );
    expect(published.draft.status).toBe('published');
    const found = await fx.engine.getWorkflow(fx.orgId, published.workflowId);
    expect(found?.workflow.name).toBe('Leads do WhatsApp');
    expect(found?.workflow.createdByMemberId).toBe(fx.memberId);
    expect(found?.version?.version).toBe(1);
    await expect(
      fx.engine.publishWorkflowDraft(fx.orgId, draft.id, fx.memberId),
    ).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('A5/A6: mudança guarda a base, mostra a diferença e publica a versão seguinte', async () => {
    const fx = await createEngineFixture();
    const { workflow, version } = await fx.engine.createWorkflow({
      orgId: fx.orgId,
      name: 'Leads',
      createdByMemberId: fx.memberId,
      definition: workflowLeadExample(fx.yardieId),
    });
    const current = workflowLeadExample(fx.yardieId);
    const proposal = {
      ...current,
      nodes: [
        ...current.nodes,
        {
          id: 'avisar',
          type: 'message' as const,
          channel: 'app' as const,
          to: fx.channelId,
          text: 'Lead quente respondido: {{ input.contact }}',
        },
      ],
      edges: [...current.edges, { from: 'responder', to: 'avisar' }],
    };
    const { draft, diff } = await fx.engine.createWorkflowDraft({
      orgId: fx.orgId,
      workflowId: workflow.id,
      name: 'Leads',
      request: 'Adiciona um passo que avisa no canal geral',
      definition: proposal,
    });
    expect(draft.baseVersionId).toBe(version.id);
    expect(diff.addedNodes.map((n) => n.id)).toEqual(['avisar']);
    expect(diff.addedEdges).toEqual([{ from: 'responder', to: 'avisar' }]);
    expect(diff.removedNodes).toEqual([]);
    const before = await fx.engine.getWorkflow(fx.orgId, workflow.id);
    expect(before?.version?.id).toBe(version.id);

    const read = await fx.engine.getWorkflowDraft(fx.orgId, draft.id);
    expect(read?.current?.nodes).toHaveLength(current.nodes.length);
    expect(read?.diff.addedNodes.map((n) => n.id)).toEqual(['avisar']);

    const published = await fx.engine.publishWorkflowDraft(
      fx.orgId,
      draft.id,
      fx.memberId,
    );
    const after = await fx.engine.getWorkflow(fx.orgId, workflow.id);
    expect(after?.version?.version).toBe(2);
    expect(after?.version?.id).toBe(published.versionId);
  });

  it('A8: mudança com base desatualizada não publica', async () => {
    const fx = await createEngineFixture();
    const def = workflowLeadExample(fx.yardieId);
    const { workflow } = await fx.engine.createWorkflow({
      orgId: fx.orgId,
      name: 'Leads',
      createdByMemberId: fx.memberId,
      definition: def,
    });
    const { draft } = await fx.engine.createWorkflowDraft({
      orgId: fx.orgId,
      workflowId: workflow.id,
      name: 'Leads',
      request: 'Muda a espera para três dias',
      definition: {
        ...def,
        nodes: def.nodes.map((n) =>
          n.id === 'esperar' ? { ...n, seconds: 3 * 86400 } : n,
        ),
      },
    });
    await fx.engine.publishWorkflowVersion(fx.orgId, workflow.id, def);
    await expect(
      fx.engine.publishWorkflowDraft(fx.orgId, draft.id, fx.memberId),
    ).rejects.toMatchObject({ code: 'Conflict' });
    const [row] = await fx.db
      .select()
      .from(schema.workflowDrafts)
      .where(eq(schema.workflowDrafts.id, draft.id));
    expect(row?.status).toBe('pending');
  });

  it('A7: descartar tira o rascunho da lista', async () => {
    const fx = await createEngineFixture();
    const { draft } = await fx.engine.createWorkflowDraft({
      orgId: fx.orgId,
      name: 'Leads',
      request: REQUEST,
      definition: workflowLeadExample(fx.yardieId),
    });
    const discarded = await fx.engine.discardWorkflowDraft(
      fx.orgId,
      draft.id,
      fx.memberId,
    );
    expect(discarded.status).toBe('discarded');
    expect(await fx.engine.listWorkflowDrafts(fx.orgId)).toHaveLength(0);
    await expect(
      fx.engine.publishWorkflowDraft(fx.orgId, draft.id, fx.memberId),
    ).rejects.toMatchObject({ code: 'Conflict' });
  });

  it('A9: contexto traz catálogo, agentes, canais e a definição pedida', async () => {
    const fx = await createEngineFixture();
    const { workflow } = await fx.engine.createWorkflow({
      orgId: fx.orgId,
      name: 'Leads',
      createdByMemberId: fx.memberId,
      definition: workflowLeadExample(fx.yardieId),
    });
    const context = await fx.engine.workflowContext(fx.orgId, workflow.id);
    expect(context.nodeTypes.map((n) => n.type)).toContain('decide');
    expect(context.agents.map((a) => a.id)).toContain(fx.yardieId);
    expect(context.channels.map((c) => c.id)).toContain(fx.channelId);
    expect(context.workflows.map((w) => w.id)).toEqual([workflow.id]);
    expect(context.workflow?.definition.start).toBe('classificar');
    expect(context.example.start).toBe('classificar');
  });
});
