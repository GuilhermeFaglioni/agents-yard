/** GUI-68: Decidir com IA, Ferramenta, Aprovação humana e Mensagem. Spec: docs/specs/workflows/05-nos-ia-ferramenta-aprovacao-mensagem.md */
import { afterEach, describe, expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import type { WorkflowDefinition, WorkflowNode } from '@agents-yard/protocol';
import { eq } from 'drizzle-orm';
import { insertTaskEvent } from './tasks';
import { createEngineFixture } from './test-utils';
import type { WorkflowMessageSender } from './types';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;

const T0 = new Date('2026-12-19T12:00:00.000Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const HOUR = 60 * 60_000;

let fx: Fixture;
afterEach(async () => {
  await fx?.close();
});

const done = new WeakMap<object, Set<string>>();
async function drain(now: Date) {
  const seen = done.get(fx.queue) ?? new Set<string>();
  done.set(fx.queue, seen);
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

/** Tick + fila: o que o servidor faz a cada rodada de manutenção. */
async function settle(now: Date) {
  await drain(now);
  await fx.engine.processWorkflowTimers(now);
  await drain(now);
}

async function finishTask(taskId: string, summary: string) {
  await fx.db.transaction(async (tx) => {
    await tx
      .update(schema.tasks)
      .set({ status: 'done', completedAt: T0 })
      .where(eq(schema.tasks.id, taskId));
    await insertTaskEvent(tx, {
      taskId,
      orgId: fx.orgId,
      kind: 'submitted',
      actor: { kind: 'agent', id: fx.yardieId },
      data: { summary, evidence: [] },
    });
  });
}

const steps = (runId: string) =>
  fx.db
    .select()
    .from(schema.workflowRunSteps)
    .where(eq(schema.workflowRunSteps.runId, runId))
    .orderBy(schema.workflowRunSteps.seq);

const workflowTasks = () =>
  fx.db
    .select()
    .from(schema.tasks)
    .where(eq(schema.tasks.originKind, 'workflow'));

async function runStatus(runId: string) {
  const [row] = await fx.db
    .select()
    .from(schema.workflowRuns)
    .where(eq(schema.workflowRuns.id, runId));
  return row?.status;
}

const wait = (id: string): WorkflowNode => ({
  id,
  type: 'wait',
  mode: 'duration',
  seconds: 60,
});

async function start(
  build: (fx: Fixture) => Pick<WorkflowDefinition, 'start' | 'nodes' | 'edges'>,
  input: Record<string, unknown> = {},
  messaging?: WorkflowMessageSender,
) {
  fx = await createEngineFixture(undefined, messaging ? { messaging } : {});
  const { workflow } = await fx.engine.createWorkflow(
    {
      orgId: fx.orgId,
      name: 'Atendimento',
      createdByMemberId: fx.memberId,
      definition: { version: 1, trigger: { kind: 'manual' }, ...build(fx) },
    },
    T0,
  );
  const run = await fx.engine.startWorkflowRun(
    { orgId: fx.orgId, workflowId: workflow.id, input },
    T0,
  );
  await drain(T0);
  return { workflow, run };
}

const decideFlow = (f: Fixture) => ({
  start: 'decide',
  nodes: [
    {
      id: 'decide',
      type: 'decide',
      agentId: f.yardieId,
      question: 'O pedido é urgente?',
      options: [
        { id: 'rapido', label: 'Responder hoje' },
        { id: 'normal', label: 'Responder na semana' },
      ],
      input: 'input.pedido',
    },
    wait('r'),
    wait('n'),
  ] as WorkflowNode[],
  edges: [
    { from: 'decide', to: 'r', branch: 'rapido' },
    { from: 'decide', to: 'n', branch: 'normal' },
  ],
});

describe('Decidir com IA e Ferramenta (GUI-68)', () => {
  it('GUI-68 A2: Decidir cria tarefa com as opções e segue pela opção escolhida', async () => {
    const { run } = await start(decideFlow, { pedido: 'Servidor caiu' });
    const [task] = await workflowTasks();
    expect(task?.title).toBe('Decidir: O pedido é urgente?');
    expect(task?.description).toContain('rapido: Responder hoje');
    expect(task?.description).toContain('normal: Responder na semana');
    expect(task?.description).toContain('Servidor caiu');
    expect(task?.description).toContain('DECISAO: <id>');

    await finishTask(task!.id, 'Parece grave.\nDECISAO: rapido');
    await settle(later(60_000));
    const rows = await steps(run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['decide', 'succeeded'],
      ['r', 'waiting'],
    ]);
    expect(rows[0]!.output).toEqual({
      decision: 'rapido',
      taskId: task!.id,
      summary: 'Parece grave.\nDECISAO: rapido',
    });
  });

  it('GUI-68 A2: resumo sem opção válida falha com invalid_decision', async () => {
    const { run } = await start(decideFlow, { pedido: 'x' });
    const [task] = await workflowTasks();
    await finishTask(task!.id, 'Não sei.\nDECISAO: talvez');
    await settle(later(60_000));
    const rows = await steps(run.id);
    expect(rows[0]).toMatchObject({
      status: 'failed',
      errorCode: 'invalid_decision',
    });
    expect(await runStatus(run.id)).toBe('failed');
  });

  it('GUI-68 A3: Ferramenta cria tarefa com a ferramenta e a entrada e devolve o resultado', async () => {
    const { run } = await start(
      (f) => ({
        start: 'busca',
        nodes: [
          {
            id: 'busca',
            type: 'tool',
            agentId: f.yardieId,
            tool: 'github',
            input: 'input.repo',
            instructions: 'Liste as issues abertas',
          },
        ],
        edges: [],
      }),
      { repo: { owner: 'ana', name: 'loja' } },
    );
    const [task] = await workflowTasks();
    expect(task?.title).toBe('Usar a ferramenta github');
    expect(task?.description).toContain('Liste as issues abertas');
    // jsonb guarda as chaves em outra ordem: confere cada uma.
    expect(task?.description).toContain('"owner":"ana"');
    expect(task?.description).toContain('"name":"loja"');
    expect(task?.assigneeAgentId).toBe(fx.yardieId);

    await finishTask(task!.id, '3 issues abertas');
    await settle(later(60_000));
    const [step] = await steps(run.id);
    expect(step?.output).toEqual({
      tool: 'github',
      taskId: task!.id,
      status: 'done',
      summary: '3 issues abertas',
    });
    expect(await runStatus(run.id)).toBe('succeeded');
  });
});

const approvalFlow = () => ({
  start: 'aprova',
  nodes: [
    {
      id: 'aprova',
      type: 'approval',
      title: 'Enviar proposta?',
      detail: 'Cliente {{ input.nome }}',
      timeoutSeconds: 3600,
    },
    wait('sim'),
    wait('nao'),
  ] as WorkflowNode[],
  edges: [
    { from: 'aprova', to: 'sim', branch: 'approved' },
    { from: 'aprova', to: 'nao', branch: 'denied' },
  ],
});

describe('Aprovação humana (GUI-68)', () => {
  it('GUI-68 A4: espera, aparece nos pendentes, só quem pode decide e segue por approved', async () => {
    const { workflow, run } = await start(approvalFlow, { nome: 'Ana' });
    const [step] = await steps(run.id);
    expect(step?.status).toBe('waiting');

    const owner = { id: fx.memberId, role: 'owner' };
    const pending = await fx.engine.listPendingWorkflowApprovals(
      fx.orgId,
      owner,
      later(1000),
    );
    expect(pending).toEqual([
      {
        id: step!.id,
        title: 'Enviar proposta?',
        detail: 'Cliente Ana',
        expiresAt: later(HOUR).toISOString(),
        workflow: { id: workflow.id, name: 'Atendimento', runId: run.id },
      },
    ]);
    expect(
      await fx.engine.listPendingWorkflowApprovals(
        fx.orgId,
        { id: fx.outsiderMemberId, role: 'member' },
        later(1000),
      ),
    ).toEqual([]);

    await expect(
      fx.engine.decideWorkflowApproval(
        {
          orgId: fx.orgId,
          approvalId: step!.id,
          member: { id: fx.outsiderMemberId, role: 'member' },
          decision: 'approve',
        },
        later(1000),
      ),
    ).rejects.toMatchObject({ code: 'Forbidden' });

    const decided = await fx.engine.decideWorkflowApproval(
      {
        orgId: fx.orgId,
        approvalId: step!.id,
        member: owner,
        decision: 'approve',
      },
      later(2000),
    );
    expect(decided).toMatchObject({ id: step!.id, status: 'approved' });
    await drain(later(2000));
    const rows = await steps(run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['aprova', 'succeeded'],
      ['sim', 'waiting'],
    ]);
    expect(rows[0]!.output).toEqual({
      decision: 'approved',
      decidedByMemberId: fx.memberId,
      decidedAt: later(2000).toISOString(),
    });

    await expect(
      fx.engine.decideWorkflowApproval(
        {
          orgId: fx.orgId,
          approvalId: step!.id,
          member: owner,
          decision: 'deny',
        },
        later(3000),
      ),
    ).rejects.toMatchObject({ code: 'Conflict', message: 'already_decided' });
  });

  it('GUI-68 A5: sem decisão, vence no prazo e segue por denied', async () => {
    const { run } = await start(approvalFlow, { nome: 'Ana' });
    const [step] = await steps(run.id);
    await settle(later(HOUR + 1000));
    const rows = await steps(run.id);
    expect(rows.map((row) => [row.nodeId, row.status])).toEqual([
      ['aprova', 'succeeded'],
      ['nao', 'waiting'],
    ]);
    expect(rows[0]!.output).toMatchObject({ decision: 'expired' });
    await expect(
      fx.engine.decideWorkflowApproval(
        {
          orgId: fx.orgId,
          approvalId: step!.id,
          member: { id: fx.memberId, role: 'owner' },
          decision: 'approve',
        },
        later(HOUR + 2000),
      ),
    ).rejects.toMatchObject({ code: 'Conflict', message: 'expired' });
  });

  it('GUI-68 A5: decidir depois do prazo, antes do tick, dá expired', async () => {
    const { run } = await start(approvalFlow, { nome: 'Ana' });
    const [step] = await steps(run.id);
    await expect(
      fx.engine.decideWorkflowApproval(
        {
          orgId: fx.orgId,
          approvalId: step!.id,
          member: { id: fx.memberId, role: 'owner' },
          decision: 'approve',
        },
        later(HOUR + 1),
      ),
    ).rejects.toMatchObject({ code: 'Conflict', message: 'expired' });
  });
});

describe('Mensagem (GUI-68)', () => {
  const messageFlow =
    (channel: 'app' | 'whatsapp', to: (f: Fixture) => string) =>
    (f: Fixture) => ({
      start: 'avisa',
      nodes: [
        {
          id: 'avisa',
          type: 'message',
          channel,
          to: to(f),
          text: 'Pedido de {{ input.nome }} aprovado',
        },
      ] as WorkflowNode[],
      edges: [],
    });

  it('GUI-68 A6: canal interno recebe mensagem de sistema com o texto interpolado', async () => {
    const { run } = await start(
      messageFlow('app', (f) => f.channelId),
      { nome: 'Ana' },
    );
    const [step] = await steps(run.id);
    expect(step?.status).toBe('succeeded');
    const [message] = await fx.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.channelId, fx.channelId));
    expect(message).toMatchObject({
      authorKind: 'system',
      body: 'Pedido de Ana aprovado',
    });
    expect(step?.output).toEqual({
      channel: 'app',
      to: fx.channelId,
      messageId: message!.id,
    });
    expect(
      fx.events.some(
        (event) =>
          (event as { type?: string; messageId?: string }).type ===
            'message.created' &&
          (event as { messageId?: string }).messageId === message!.id,
      ),
    ).toBe(true);
  });

  it('GUI-68 A6: canal de outra org falha', async () => {
    const { run } = await start(
      messageFlow('app', (f) => f.otherChannelId),
      { nome: 'Ana' },
    );
    const [step] = await steps(run.id);
    expect(step).toMatchObject({
      status: 'failed',
      errorCode: 'channel_not_found',
    });
  });

  it('GUI-68 A7: WhatsApp chama a porta uma vez com texto e chave', async () => {
    const calls: unknown[] = [];
    const sender: WorkflowMessageSender = {
      async send(message) {
        calls.push(message);
        return { status: 'sent', externalId: 'wa-1' };
      },
    };
    const { run } = await start(
      messageFlow('whatsapp', () => '5531999990000'),
      { nome: 'Ana' },
      sender,
    );
    const [step] = await steps(run.id);
    await fx.engine.executeWorkflowStep(step!.id, later(1000));
    expect(calls).toEqual([
      {
        orgId: fx.orgId,
        channel: 'whatsapp',
        to: '5531999990000',
        text: 'Pedido de Ana aprovado',
        dedupeKey: step!.id,
      },
    ]);
    expect(step).toMatchObject({
      status: 'succeeded',
      output: { channel: 'whatsapp', to: '5531999990000', externalId: 'wa-1' },
    });
  });

  it('GUI-68 A7: conversa não liberada falha; sem porta, canal indisponível', async () => {
    const blocked: WorkflowMessageSender = {
      async send() {
        return { status: 'blocked' };
      },
    };
    let { run } = await start(
      messageFlow('whatsapp', () => '5531999990000'),
      { nome: 'Ana' },
      blocked,
    );
    expect((await steps(run.id))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'conversation_not_enabled',
    });
    await fx.close();
    ({ run } = await start(
      messageFlow('whatsapp', () => '5531999990000'),
      {
        nome: 'Ana',
      },
    ));
    expect((await steps(run.id))[0]).toMatchObject({
      status: 'failed',
      errorCode: 'channel_unavailable',
    });
  });
});
