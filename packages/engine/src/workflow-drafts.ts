/**
 * Rascunhos de workflow propostos pelo bot do workspace (GUI-61).
 * Spec: docs/specs/workflows/06-workflow-por-conversa.md. O bot só escreve rascunhos validados;
 * publicar é sempre uma chamada feita em nome de uma pessoa (rota do owner).
 */
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import {
  diffWorkflowDefinitions,
  WORKFLOW_NODE_CATALOG,
  type WorkflowDefinition,
  workflowLeadExample,
} from '@agents-yard/protocol';
import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm';
import type { EngineDeps } from './types';
import { EngineError } from './types';
import {
  assertAgents,
  assertDefinition,
  createWorkflow,
  publishWorkflowVersion,
} from './workflows';

type Deps = Pick<EngineDeps, 'db'>;
export type WorkflowDraftRow = typeof schema.workflowDrafts.$inferSelect;

export type WorkflowDraftCreate = {
  orgId: string;
  name: string;
  request: string;
  definition: unknown;
  /** Workflow existente: o rascunho é uma mudança e guarda a versão publicada como base. */
  workflowId?: string;
  agentId?: string;
  channelId?: string | null;
};

async function loadWorkflow(db: Db, orgId: string, workflowId: string) {
  const [workflow] = await db
    .select()
    .from(schema.workflows)
    .where(
      and(
        eq(schema.workflows.id, workflowId),
        eq(schema.workflows.orgId, orgId),
        isNull(schema.workflows.deletedAt),
      ),
    );
  return workflow ?? null;
}

async function versionDefinition(db: Db, versionId: string | null) {
  if (!versionId) return null;
  const [version] = await db
    .select({ definition: schema.workflowVersions.definition })
    .from(schema.workflowVersions)
    .where(eq(schema.workflowVersions.id, versionId));
  return (version?.definition as WorkflowDefinition | undefined) ?? null;
}

export async function createWorkflowDraft(
  deps: Deps,
  input: WorkflowDraftCreate,
  now = new Date(),
) {
  const definition = assertDefinition(input.definition);
  const name = input.name.trim();
  if (!name || name.length > 120)
    throw new EngineError('ValidationError', 'Invalid workflow name');
  const request = input.request.trim();
  if (!request || request.length > 4000)
    throw new EngineError('ValidationError', 'Invalid workflow request');
  await assertAgents(deps.db, input.orgId, definition);
  let baseVersionId: string | null = null;
  let current: WorkflowDefinition | null = null;
  if (input.workflowId) {
    const workflow = await loadWorkflow(deps.db, input.orgId, input.workflowId);
    if (!workflow) throw new EngineError('NotFound', 'Workflow not found');
    baseVersionId = workflow.publishedVersionId;
    current = await versionDefinition(deps.db, baseVersionId);
  }
  const [draft] = await deps.db
    .insert(schema.workflowDrafts)
    .values({
      id: newId(),
      orgId: input.orgId,
      workflowId: input.workflowId ?? null,
      baseVersionId,
      name,
      request,
      definition,
      proposedByAgentId: input.agentId ?? null,
      channelId: input.channelId ?? null,
      createdAt: now,
    })
    .returning();
  return { draft: draft!, diff: diffWorkflowDefinitions(current, definition) };
}

export async function listWorkflowDrafts(db: Db, orgId: string) {
  return db
    .select()
    .from(schema.workflowDrafts)
    .where(
      and(
        eq(schema.workflowDrafts.orgId, orgId),
        eq(schema.workflowDrafts.status, 'pending'),
      ),
    )
    .orderBy(desc(schema.workflowDrafts.createdAt));
}

/** Rascunho com a definição publicada agora (quando é mudança) e a diferença entre as duas. */
export async function getWorkflowDraft(db: Db, orgId: string, draftId: string) {
  const [draft] = await db
    .select()
    .from(schema.workflowDrafts)
    .where(
      and(
        eq(schema.workflowDrafts.id, draftId),
        eq(schema.workflowDrafts.orgId, orgId),
      ),
    );
  if (!draft) return null;
  const workflow = draft.workflowId
    ? await loadWorkflow(db, orgId, draft.workflowId)
    : null;
  const current = await versionDefinition(
    db,
    workflow?.publishedVersionId ?? null,
  );
  const definition = draft.definition as WorkflowDefinition;
  return {
    draft,
    current,
    diff: diffWorkflowDefinitions(current, definition),
    stale:
      !!draft.workflowId &&
      (workflow?.publishedVersionId ?? null) !== draft.baseVersionId,
  };
}

async function lockPending(tx: Db, orgId: string, draftId: string) {
  const [draft] = await tx
    .select()
    .from(schema.workflowDrafts)
    .where(
      and(
        eq(schema.workflowDrafts.id, draftId),
        eq(schema.workflowDrafts.orgId, orgId),
      ),
    )
    .for('update');
  if (!draft) throw new EngineError('NotFound', 'Workflow draft not found');
  if (draft.status !== 'pending')
    throw new EngineError('Conflict', 'Workflow draft is no longer pending');
  return draft;
}

export async function publishWorkflowDraft(
  deps: Deps,
  orgId: string,
  draftId: string,
  memberId: string,
  now = new Date(),
) {
  return deps.db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const draft = await lockPending(tx, orgId, draftId);
    let workflowId: string;
    let versionId: string;
    if (draft.workflowId) {
      const [workflow] = await tx
        .select()
        .from(schema.workflows)
        .where(
          and(
            eq(schema.workflows.id, draft.workflowId),
            eq(schema.workflows.orgId, orgId),
            isNull(schema.workflows.deletedAt),
          ),
        )
        .for('update');
      if (!workflow) throw new EngineError('NotFound', 'Workflow not found');
      if (workflow.publishedVersionId !== draft.baseVersionId)
        throw new EngineError(
          'Conflict',
          'Workflow changed after this draft was proposed',
        );
      const version = await publishWorkflowVersion(
        { db: tx },
        orgId,
        workflow.id,
        draft.definition,
        now,
      );
      workflowId = workflow.id;
      versionId = version.id;
    } else {
      const created = await createWorkflow(
        { db: tx },
        {
          orgId,
          name: draft.name,
          createdByMemberId: memberId,
          definition: draft.definition,
        },
        now,
      );
      workflowId = created.workflow.id;
      versionId = created.version.id;
    }
    const [updated] = await tx
      .update(schema.workflowDrafts)
      .set({
        status: 'published',
        workflowId,
        publishedVersionId: versionId,
        decidedByMemberId: memberId,
        decidedAt: now,
      })
      .where(eq(schema.workflowDrafts.id, draft.id))
      .returning();
    return { draft: updated!, workflowId, versionId };
  });
}

export async function discardWorkflowDraft(
  deps: Deps,
  orgId: string,
  draftId: string,
  memberId: string,
  now = new Date(),
) {
  return deps.db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const draft = await lockPending(tx, orgId, draftId);
    const [updated] = await tx
      .update(schema.workflowDrafts)
      .set({ status: 'discarded', decidedByMemberId: memberId, decidedAt: now })
      .where(eq(schema.workflowDrafts.id, draft.id))
      .returning();
    return updated!;
  });
}

/** O que o bot precisa saber para montar uma definição: catálogo, agentes, canais, conectores e workflows. */
export async function workflowContext(
  db: Db,
  orgId: string,
  workflowId?: string,
) {
  const agents = await db
    .select({
      id: schema.agents.id,
      name: schema.agents.name,
      handle: schema.agents.handle,
      description: schema.agents.description,
    })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        isNull(schema.agents.deletedAt),
        ne(schema.agents.role, 'workspace_bot'),
      ),
    )
    .orderBy(asc(schema.agents.name));
  const channels = await db
    .select({ id: schema.channels.id, name: schema.channels.name })
    .from(schema.channels)
    .where(
      and(
        eq(schema.channels.orgId, orgId),
        eq(schema.channels.kind, 'channel'),
        isNull(schema.channels.deletedAt),
      ),
    )
    .orderBy(asc(schema.channels.name));
  const connectors = await db
    .select({ name: schema.mcpServers.name })
    .from(schema.mcpServers)
    .where(eq(schema.mcpServers.orgId, orgId))
    .orderBy(asc(schema.mcpServers.name));
  const workflows = await db
    .select({ id: schema.workflows.id, name: schema.workflows.name })
    .from(schema.workflows)
    .where(
      and(
        eq(schema.workflows.orgId, orgId),
        isNull(schema.workflows.deletedAt),
      ),
    )
    .orderBy(asc(schema.workflows.name));
  let workflow: {
    id: string;
    name: string;
    definition: WorkflowDefinition;
  } | null = null;
  if (workflowId) {
    const row = await loadWorkflow(db, orgId, workflowId);
    if (!row) throw new EngineError('NotFound', 'Workflow not found');
    const definition = await versionDefinition(db, row.publishedVersionId);
    if (definition) workflow = { id: row.id, name: row.name, definition };
  }
  return {
    nodeTypes: WORKFLOW_NODE_CATALOG,
    agents,
    channels,
    connectors: connectors.map((c) => c.name),
    workflows,
    workflow,
    example: workflowLeadExample(agents[0]?.id ?? 'AGENT_ID'),
  };
}
