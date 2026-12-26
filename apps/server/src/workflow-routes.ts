/**
 * Rotas de workflows (GUI-49). Spec: docs/specs/workflows/01-motor-duravel.md.
 * Leitura para qualquer membro da org; criar, publicar, disparar e sinalizar só o owner.
 * Rascunhos do bot (GUI-61, docs/specs/workflows/06-workflow-por-conversa.md): membro lê, owner publica ou descarta.
 */
import type { createEngine } from '@agents-yard/engine';
import { validateWorkflowDefinition } from '@agents-yard/protocol';
import type { Context, Hono } from 'hono';
import { z } from 'zod';

export type WorkflowEngine = Pick<
  ReturnType<typeof createEngine>,
  | 'createWorkflow'
  | 'publishWorkflowVersion'
  | 'listWorkflows'
  | 'getWorkflow'
  | 'listWorkflowRuns'
  | 'getWorkflowRun'
  | 'startWorkflowRun'
  | 'signalWorkflowEvent'
  | 'retryWorkflowStep'
  | 'listPendingWorkflowApprovals'
  | 'isWorkflowApproval'
  | 'decideWorkflowApproval'
  | 'getRehearsalReport'
  | 'listWorkflowDrafts'
  | 'getWorkflowDraft'
  | 'publishWorkflowDraft'
  | 'discardWorkflowDraft'
>;
type Kit = {
  engine: WorkflowEngine;
  requireOrg(
    orgId: string,
    userId: string,
  ): Promise<{ id: string; role: string }>;
  requireOwner(
    orgId: string,
    userId: string,
  ): Promise<{ id: string; role: string }>;
  HttpError: new (status: number, code: string, message: string) => Error;
};

const createInput = z
  .object({ name: z.string().trim().min(1).max(120), definition: z.unknown() })
  .strict();
const versionInput = z.object({ definition: z.unknown() }).strict();
const runInput = z
  .object({
    input: z.record(z.string(), z.unknown()).optional(),
    rehearsal: z.boolean().optional(),
  })
  .strict();
const eventInput = z
  .object({
    event: z.string().trim().min(1).max(120),
    payload: z.unknown().optional(),
  })
  .strict();

// biome-ignore lint/suspicious/noExplicitAny: o app usa variáveis de contexto próprias.
type AnyContext = Context<any>;
const userOf = (c: AnyContext) =>
  (c.get('session') as { user: { id: string } }).user.id;

function invalidDefinition(c: AnyContext, definition: unknown) {
  const result = validateWorkflowDefinition(definition);
  if (result.ok) return null;
  return c.json(
    {
      error: {
        code: 'invalid_workflow',
        message: 'Invalid workflow',
        details: result.errors,
      },
    },
    400,
  );
}

// biome-ignore lint/suspicious/noExplicitAny: o app usa variáveis de contexto próprias.
export function registerWorkflowRoutes(app: Hono<any>, kit: Kit) {
  const { engine, requireOrg, requireOwner, HttpError } = kit;
  const body = async <T>(c: AnyContext, schema: z.ZodType<T>) => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      throw new HttpError(400, 'invalid_body', 'Invalid body');
    return parsed.data;
  };

  app.get('/api/orgs/:orgId/workflows', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    return c.json({ workflows: await engine.listWorkflows(orgId) });
  });
  app.post('/api/orgs/:orgId/workflows', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOwner(orgId, userOf(c));
    const input = await body(c, createInput);
    const invalid = invalidDefinition(c, input.definition);
    if (invalid) return invalid;
    const created = await engine.createWorkflow({
      orgId,
      name: input.name,
      createdByMemberId: member.id,
      definition: input.definition,
    });
    return c.json(created, 201);
  });
  app.get('/api/orgs/:orgId/workflows/:workflowId', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    const found = await engine.getWorkflow(orgId, c.req.param('workflowId'));
    if (!found) throw new HttpError(404, 'not_found', 'Workflow not found');
    return c.json(found);
  });
  app.post('/api/orgs/:orgId/workflows/:workflowId/versions', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, userOf(c));
    const input = await body(c, versionInput);
    const invalid = invalidDefinition(c, input.definition);
    if (invalid) return invalid;
    const version = await engine.publishWorkflowVersion(
      orgId,
      c.req.param('workflowId'),
      input.definition,
    );
    return c.json({ version }, 201);
  });
  app.post('/api/orgs/:orgId/workflows/:workflowId/runs', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, userOf(c));
    const input = await body(c, runInput);
    const run = await engine.startWorkflowRun({
      orgId,
      workflowId: c.req.param('workflowId'),
      ...(input.input ? { input: input.input } : {}),
      ...(input.rehearsal ? { rehearsal: true } : {}),
    });
    return c.json({ run }, 202);
  });
  app.get('/api/orgs/:orgId/workflows/:workflowId/runs', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    const found = await engine.getWorkflow(orgId, c.req.param('workflowId'));
    if (!found) throw new HttpError(404, 'not_found', 'Workflow not found');
    return c.json({
      runs: await engine.listWorkflowRuns(orgId, found.workflow.id),
    });
  });
  app.get('/api/orgs/:orgId/workflow-runs/:runId', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    const found = await engine.getWorkflowRun(orgId, c.req.param('runId'));
    if (!found) throw new HttpError(404, 'not_found', 'Workflow run not found');
    return c.json(found);
  });
  app.get('/api/orgs/:orgId/workflow-runs/:runId/rehearsal', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    const found = await engine.getWorkflowRun(orgId, c.req.param('runId'));
    if (!found) throw new HttpError(404, 'not_found', 'Workflow run not found');
    return c.json({
      writes: await engine.getRehearsalReport(orgId, {
        workflowRunId: found.run.id,
      }),
    });
  });
  app.post('/api/orgs/:orgId/workflow-runs/:runId/events', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, userOf(c));
    const input = await body(c, eventInput);
    const found = await engine.getWorkflowRun(orgId, c.req.param('runId'));
    if (!found) throw new HttpError(404, 'not_found', 'Workflow run not found');
    const resumed = await engine.signalWorkflowEvent({
      orgId,
      runId: found.run.id,
      event: input.event,
      payload: input.payload,
    });
    return c.json({ resumed });
  });
  app.get('/api/orgs/:orgId/workflow-drafts', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    return c.json({ drafts: await engine.listWorkflowDrafts(orgId) });
  });
  app.get('/api/orgs/:orgId/workflow-drafts/:draftId', async (c) => {
    const orgId = c.req.param('orgId');
    await requireOrg(orgId, userOf(c));
    const found = await engine.getWorkflowDraft(orgId, c.req.param('draftId'));
    if (!found)
      throw new HttpError(404, 'not_found', 'Workflow draft not found');
    return c.json(found);
  });
  app.post('/api/orgs/:orgId/workflow-drafts/:draftId/publish', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOwner(orgId, userOf(c));
    const published = await engine.publishWorkflowDraft(
      orgId,
      c.req.param('draftId'),
      member.id,
    );
    return c.json(published, 201);
  });
  app.post('/api/orgs/:orgId/workflow-drafts/:draftId/discard', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOwner(orgId, userOf(c));
    const draft = await engine.discardWorkflowDraft(
      orgId,
      c.req.param('draftId'),
      member.id,
    );
    return c.json({ draft });
  });
  app.post(
    '/api/orgs/:orgId/workflow-runs/:runId/steps/:stepId/retry',
    async (c) => {
      const orgId = c.req.param('orgId');
      await requireOwner(orgId, userOf(c));
      const found = await engine.getWorkflowRun(orgId, c.req.param('runId'));
      const step = found?.steps.find((s) => s.id === c.req.param('stepId'));
      if (!found || !step)
        throw new HttpError(404, 'not_found', 'Workflow step not found');
      if (found.run.status === 'running')
        throw new HttpError(409, 'run_active', 'Workflow run is still running');
      const run = await engine.retryWorkflowStep(orgId, found.run.id, step.id);
      return c.json({ run }, 202);
    },
  );
}
