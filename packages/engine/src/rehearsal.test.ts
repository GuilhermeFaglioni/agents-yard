/** GUI-53: modo ensaio. Spec: docs/specs/workflows/06-modo-ensaio.md */
import { afterEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import type { WorkflowDefinition } from '@agents-yard/protocol';
import { eq } from 'drizzle-orm';
import { createToolGateway, type TurnCtx } from './gateway/gateway';
import { classifyRehearsalTool, isReadOnlyBash } from './rehearsal';
import { createEngineFixture } from './test-utils';
import type { WorkflowMessageSender } from './types';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
const T0 = new Date('2026-12-21T12:00:00.000Z');

let fx: Fixture;
afterEach(async () => {
  await fx?.close();
});

async function drain(now: Date) {
  const seen = new Set<string>();
  for (let guard = 0; guard < 100; guard++) {
    const next = fx.queue.jobs.find(
      (job) =>
        job.name === 'workflow.step' &&
        !seen.has(job.jobKey) &&
        (!job.runAt || job.runAt <= now),
    );
    if (!next) return;
    seen.add(next.jobKey);
    await fx.engine.executeWorkflowStep(next.payload.stepId, now);
  }
  throw new Error('drain did not settle');
}

const gatewayFor = () =>
  createToolGateway({ db: fx.db, queue: fx.queue, events: { publish() {} } });

/** Põe a execução de agente da tarefa como ativa e devolve o contexto do turno. */
async function runCtx(taskId: string): Promise<TurnCtx> {
  const [run] = await fx.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.taskId, taskId));
  if (!run) throw new Error('Task run was not created');
  await fx.db
    .update(schema.agentRuns)
    .set({ status: 'running' })
    .where(eq(schema.agentRuns.id, run.id));
  return {
    orgId: fx.orgId,
    runId: run.id,
    agentId: run.agentId,
    channelId: run.channelId,
    triggerMemberId: fx.memberId,
    turnSeq: run.turnSeq,
  };
}

async function rehearsalTask(rehearsal = true) {
  const task = await fx.engine.createTask({
    orgId: fx.orgId,
    channelId: fx.channelId,
    author: { kind: 'member', memberId: fx.memberId },
    title: 'Responder o cliente',
    criteria: ['Cliente respondido'],
    assigneeAgentId: fx.yardieId,
    rehearsal,
  });
  return { task, ctx: await runCtx(task.id) };
}

const permissionReq = (tool: string, input: unknown) => ({
  tool,
  input,
  workdir: '/tmp/yard-work',
  home: '/tmp/yard-home',
});

describe('classificação (GUI-53)', () => {
  it('GUI-53 A2: ferramenta MCP sem classificação é escrita', () => {
    expect(classifyRehearsalTool('mcp__github__create_pull_request', {})).toBe(
      'write',
    );
    expect(classifyRehearsalTool('mcp__notion__search', {})).toBe('write');
  });

  it('GUI-53 A3: leituras do runner e Bash só de leitura são leitura', () => {
    expect(classifyRehearsalTool('Read', { file_path: '/a' })).toBe('read');
    expect(classifyRehearsalTool('Grep', { pattern: 'x' })).toBe('read');
    expect(isReadOnlyBash('cat README.md | grep yard')).toBe(true);
    expect(isReadOnlyBash('git status && git log -3')).toBe(true);
    expect(isReadOnlyBash('gh pr create --fill')).toBe(false);
    expect(isReadOnlyBash('cat a > b')).toBe(false);
    expect(isReadOnlyBash('echo $(rm -rf x)')).toBe(false);
    expect(isReadOnlyBash('find . -delete')).toBe(false);
    expect(isReadOnlyBash('git push')).toBe(false);
    expect(classifyRehearsalTool('Write', { file_path: '/a' })).toBe('write');
  });
});

describe('gateway em ensaio (GUI-53)', () => {
  it('GUI-53 A2: MCP de servidor confiável continua negado e vira escrita no relatório', async () => {
    fx = await createEngineFixture();
    const { task, ctx } = await rehearsalTask();
    const result = await gatewayFor().permission(
      { ...ctx, trustedMcpServers: [{ id: 's1', name: 'github' }] },
      permissionReq('mcp__github__create_pull_request', { title: 'x' }),
    );
    expect(result).toMatchObject({ behavior: 'deny' });
    expect(String((result as { message?: string }).message)).toContain(
      'Modo ensaio',
    );
    const report = await fx.engine.getRehearsalReport(fx.orgId, {
      taskId: task.id,
    });
    expect(report).toMatchObject([
      {
        source: 'tool',
        tool: 'mcp__github__create_pull_request',
        summary: 'Chamaria create_pull_request no conector github',
      },
    ]);
  });

  it('GUI-53 A3: leitura segue o fluxo normal e não entra no relatório', async () => {
    fx = await createEngineFixture();
    const { task, ctx } = await rehearsalTask();
    const result = await gatewayFor().permission(
      ctx,
      permissionReq('Bash', { command: 'cat /tmp/yard-work/README.md' }),
    );
    expect((result as { message?: string }).message ?? '').not.toContain(
      'Modo ensaio',
    );
    expect(
      await fx.engine.getRehearsalReport(fx.orgId, { taskId: task.id }),
    ).toEqual([]);
  });

  it('GUI-53 A3: records_query segue real', async () => {
    fx = await createEngineFixture();
    const { task, ctx } = await rehearsalTask();
    const result = await gatewayFor().call(ctx, {
      name: 'records_query',
      input: { table: 'inexistente' },
    });
    expect(result.content).not.toContain('Modo ensaio');
    expect(
      await fx.engine.getRehearsalReport(fx.orgId, { taskId: task.id }),
    ).toEqual([]);
  });

  it('GUI-53 A4: escritas do Yard devolvem sucesso simulado e não gravam nada', async () => {
    fx = await createEngineFixture();
    const { task, ctx } = await rehearsalTask();
    const gateway = gatewayFor();
    const sent = await gateway.call(ctx, {
      name: 'send_message',
      input: { text: 'Olá, cliente' },
    });
    const created = await gateway.call(ctx, {
      name: 'mcp__yard__create_task',
      input: { title: 'Abrir chamado', criteria: ['feito'] },
    });
    const whatsapp = await gateway.call(ctx, {
      name: 'whatsapp_send_text',
      input: { conversation_id: 'c1', text: 'Oi João' },
    });
    for (const result of [sent, created, whatsapp])
      expect(result).toMatchObject({
        isError: false,
        content: expect.stringContaining('Modo ensaio'),
      });
    const tasks = await fx.db.select().from(schema.tasks);
    expect(tasks).toHaveLength(1);
    const messages = await fx.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.authorKind, 'agent'));
    expect(messages).toHaveLength(0);
    expect(await fx.db.select().from(schema.whatsappOutbox)).toHaveLength(0);
    const report = await fx.engine.getRehearsalReport(fx.orgId, {
      taskId: task.id,
    });
    expect(report.map((w) => w.summary)).toEqual([
      'Enviaria a mensagem: Olá, cliente',
      'Criaria a tarefa "Abrir chamado"',
      'Enviaria no WhatsApp: Oi João',
    ]);
  });

  it('GUI-53 A6: tarefa normal não muda', async () => {
    fx = await createEngineFixture();
    const { task, ctx } = await rehearsalTask(false);
    const result = await gatewayFor().permission(
      ctx,
      permissionReq('mcp__github__create_pull_request', { title: 'x' }),
    );
    expect((result as { message?: string }).message ?? '').not.toContain(
      'Modo ensaio',
    );
    expect(
      await fx.engine.getRehearsalReport(fx.orgId, { taskId: task.id }),
    ).toEqual([]);
  });
});

describe('workflow em ensaio (GUI-53)', () => {
  it('GUI-53 A1/A5: WhatsApp e PR não saem e os dois aparecem no relatório', async () => {
    const calls: unknown[] = [];
    const sender: WorkflowMessageSender = {
      async send(message) {
        calls.push(message);
        return { status: 'sent', externalId: 'wa-1' };
      },
    };
    fx = await createEngineFixture(undefined, { messaging: sender });
    const definition: WorkflowDefinition = {
      version: 1,
      trigger: { kind: 'manual' },
      start: 'avisar',
      nodes: [
        {
          id: 'avisar',
          type: 'message',
          channel: 'whatsapp',
          to: '5531999990000',
          text: 'Pedido de {{ input.nome }} recebido',
        },
        {
          id: 'ok',
          type: 'approval',
          title: 'Abrir o PR?',
        },
        {
          id: 'pr',
          type: 'tool',
          agentId: fx.yardieId,
          tool: 'gh',
          instructions: 'Abra o PR da correção.',
        },
      ],
      edges: [
        { from: 'avisar', to: 'ok' },
        { from: 'ok', to: 'pr', branch: 'approved' },
      ],
    };
    const { workflow } = await fx.engine.createWorkflow(
      {
        orgId: fx.orgId,
        name: 'Correção',
        createdByMemberId: fx.memberId,
        definition,
      },
      T0,
    );
    const run = await fx.engine.startWorkflowRun(
      {
        orgId: fx.orgId,
        workflowId: workflow.id,
        input: { nome: 'Ana' },
        rehearsal: true,
      },
      T0,
    );
    expect(run.rehearsal).toBe(true);
    await drain(T0);
    expect(calls).toEqual([]);
    const approvals = await fx.db.select().from(schema.approvals);
    expect(approvals).toHaveLength(0);
    const [task] = await fx.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.originKind, 'workflow'));
    expect(task?.rehearsal).toBe(true);
    const ctx = await runCtx(task!.id);
    const denied = await gatewayFor().permission(
      ctx,
      permissionReq('Bash', { command: 'gh pr create --fill' }),
    );
    expect(denied).toMatchObject({ behavior: 'deny' });
    const report = await fx.engine.getRehearsalReport(fx.orgId, {
      workflowRunId: run.id,
    });
    expect(report.map((w) => w.summary)).toEqual([
      'Enviaria no WhatsApp para 5531999990000: Pedido de Ana recebido',
      'Pediria aprovação: Abrir o PR?',
      'Rodaria o comando: gh pr create --fill',
    ]);
  });

  it('GUI-53 A5: execução filha herda o ensaio', async () => {
    fx = await createEngineFixture();
    const child = await fx.engine.createWorkflow(
      {
        orgId: fx.orgId,
        name: 'Filha',
        createdByMemberId: fx.memberId,
        definition: {
          version: 1,
          trigger: { kind: 'manual' },
          start: 'm',
          nodes: [
            {
              id: 'm',
              type: 'message',
              channel: 'app',
              to: fx.channelId,
              text: 'oi',
            },
          ],
          edges: [],
        },
      },
      T0,
    );
    const parent = await fx.engine.createWorkflow(
      {
        orgId: fx.orgId,
        name: 'Pai',
        createdByMemberId: fx.memberId,
        definition: {
          version: 1,
          trigger: { kind: 'manual' },
          start: 's',
          nodes: [
            { id: 's', type: 'subworkflow', workflowId: child.workflow.id },
          ],
          edges: [],
        },
      },
      T0,
    );
    const run = await fx.engine.startWorkflowRun(
      { orgId: fx.orgId, workflowId: parent.workflow.id, rehearsal: true },
      T0,
    );
    await drain(T0);
    const runs = await fx.db.select().from(schema.workflowRuns);
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => r.rehearsal)).toBe(true);
    const posted = await fx.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.authorKind, 'system'));
    expect(posted.filter((m) => m.body === 'oi')).toHaveLength(0);
    const report = await fx.engine.getRehearsalReport(fx.orgId, {
      workflowRunId: run.id,
    });
    expect(report.map((w) => w.tool)).toEqual(['message:app']);
    void newId;
  });
});
