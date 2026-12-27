import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { newId, resolveTimeZone, schema } from '@agents-yard/db';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  attachmentNote,
  attachmentsOf,
  loadTurnAttachments,
  planTurnAttachments,
  type TurnAttachmentPlan,
} from './attachments';
import {
  type BudgetMode,
  type BudgetScope,
  type BudgetSnapshot,
  checkRunBudget,
  exceededBudgetScope,
  pauseAgentForBudget,
  pausedInMonth,
  reserveRunBudget,
  resumeAgentBudget,
  settleRunBudget,
} from './budget';
import { getUnreadCount } from './channels';
import {
  type ConversationRef,
  completeConversationTurn,
  conversationPromptLines,
  conversationUpdatedEvent,
  endConversationForRun,
  inferConversationDecision,
} from './conversations';
import { roundUsd } from './costs';
import { approvalDeliveryLine } from './gateway/gateway';
import { discoverOAuth, refreshOAuthToken } from './mcp-oauth';
import { resolveAgentProvider, resolveInferenceLayer } from './model-providers';
import { nextRunHeartbeat } from './run-transition';
import { buildScreenTurn, formatClock } from './screen';
import { decryptSecret, encryptSecret } from './secrets';
import {
  blockTaskForRunFailure,
  formatUntrustedExternalContent,
  insertTaskEvent,
  lockTaskTreeForRun,
  publishRelatedTaskChanges,
  publishReopenedTask,
  publishTaskChanges,
  publishTaskCompletionSignal,
  remindOrBlockTaskRun,
  reopenTaskForRunRetry,
  resumeRejectedTaskRun,
} from './tasks';
import type {
  BrainEvent,
  BrainTurn,
  EngineDeps,
  EngineEvent,
  RunFailureCode,
  RunStepEvent,
} from './types';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type RunRow = typeof schema.agentRuns.$inferSelect;
type MessageRow = typeof schema.messages.$inferSelect;
type AgentRow = typeof schema.agents.$inferSelect;
const MAX_TURN_SKILL_BYTES = 1024 * 1024;
function redactSecrets(value: unknown, secrets: string[]): unknown {
  if (typeof value === 'string')
    return secrets.reduce(
      (text, secret) => (secret ? text.replaceAll(secret, '[redacted]') : text),
      value,
    );
  if (Array.isArray(value))
    return value.map((item) => redactSecrets(item, secrets));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        redactSecrets(item, secrets),
      ]),
    );
  return value;
}
type Transcript = {
  version: 1;
  turns: Array<{
    attempt: number;
    prompt: string;
    events: BrainEvent[];
    endedAt: string;
  }>;
};
type UsageEvent = Extract<BrainEvent, { type: 'usage' }>;
type Failure = { code: RunFailureCode; message: string; retryable: boolean };
const budgetFailure = (scope: BudgetScope | null): Failure => ({
  code: 'budget_exceeded',
  message: scope
    ? `Budget exceeded (${scope}); agent paused`
    : 'Agent is paused by budget',
  retryable: false,
});
type Delivery = {
  id: string;
  kind: 'approval' | 'question' | 'help';
  createdAt: Date;
  line: string;
};
const truncate = (value: string, max = 4000) =>
  Array.from(value).slice(0, max).join('');
const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function formatCliPrompt(
  entries: Array<{
    name: string;
    description: string;
    availability?: string | undefined;
    trusted?: boolean | undefined;
  }>,
) {
  if (!entries.length) return '';
  return `\n\nCLIs cadastradas: ${entries
    .map(
      ({ name, description, availability, trusted }) =>
        `${name} — ${description}${availability === 'missing' ? ' (não instalado)' : ''}${trusted ? ' (confiável: pode chamar diretamente)' : ''}`,
    )
    .join(
      '; ',
    )}.\nCLI confiável usa uma tabela fechada por preset e subcomando: apenas flags e argumentos posicionais declarados são liberados. O subcomando deve vir logo após o executável; flags não listadas, opções antes do subcomando e qualquer outra operação exigem aprovação por desenho. Em comandos que aceitam repositório, informe sempre -R owner/repo; o proxy não usa o repositório local como contexto. Leia apenas arquivos autorizados dentro da pasta do agente; acessos externos, credenciais, comandos administrativos, execução de código e leituras de arquivos por opções de CLI exigem aprovação. Expansões de shell com $ não geram grants de proxy. Não use dangerouslyDisableSandbox.`;
}

/** Resumo de um passo (§7): o mesmo ao vivo (`run.step`) e no GET (dados salvos do passo). */
export function formatStepSummary(step: {
  kind: 'tool_call' | 'tool_result';
  name?: string | null;
  input?: unknown;
  output?: unknown;
}): string {
  if (step.kind === 'tool_result')
    return truncate(
      sanitizeSummaryPaths(
        String(step.output ?? '').split(/\r?\n/, 1)[0] ?? '',
      ),
      200,
    ).trimEnd();
  let input: Record<string, unknown> = {};
  if (step.input && typeof step.input === 'object')
    input = step.input as Record<string, unknown>;
  else if (typeof step.input === 'string') {
    try {
      input = JSON.parse(step.input) as Record<string, unknown>;
    } catch {
      input = { command: step.input };
    }
  }
  const name = step.name ?? '';
  const detail =
    input.command ??
    input.file_path ??
    input.path ??
    input.pattern ??
    input.question ??
    '';
  const safeDetail = sanitizeSummaryPaths(String(detail));
  return truncate(
    `${name === 'Bash' ? 'Bash: ' : name ? `${name} ` : ''}${safeDetail}`,
    200,
  ).trimEnd();
}

function sanitizeSummaryPaths(value: string): string {
  return value.replace(
    // Delimitadores amplos: caminho cercado por pontuação ("x: /a/b: erro", "(/a/b)", "'/a/b',")
    // também é encurtado; "://" de URL não abre caminho.
    /(^|[\s=:"'`([,;])((?:\/[A-Za-z0-9._~-]+)+\/?)(?=$|[\s"'`),;:\]])/g,
    (_match, lead: string, path: string) => {
      const normalizedPath = path.replace(/\/$/, '');
      const agent = normalizedPath.match(
        /\/agents\/[^/]+-[0-9a-fA-F]{8}(?:\/(.*))?$/,
      );
      const safePath = agent
        ? agent[1] || '.'
        : (normalizedPath.split('/').filter(Boolean).at(-1) ?? '');
      return `${lead}${safePath}`;
    },
  );
}

function toolSummary(
  ev: Extract<BrainEvent, { type: 'tool_call' | 'tool_result' }>,
) {
  return ev.type === 'tool_result'
    ? formatStepSummary({ kind: 'tool_result', output: ev.output })
    : formatStepSummary({ kind: 'tool_call', name: ev.name, input: ev.input });
}

/**
 * Regras fixas de trabalho (parte estável do system prompt). O Bash roda num sandbox; quando ele
 * bloqueia algo necessário ao pedido, o agente deve tentar de novo fora do sandbox — isso vira um
 * cartão de aprovação para a pessoa (contratos §4). Sem esta regra o modelo desiste e sugere `/sandbox`.
 */
export const WORK_RULES = [
  'Regras de trabalho:',
  '- Você trabalha na sua pasta; ler, criar e editar arquivos e rodar comandos nela não precisa de permissão.',
  '- Para guardar algo na memória, use update_memory; para registrar informações compartilhadas, use update_team_memory e informe o time quando houver mais de uma opção. Nunca use arquivos para guardar memória.',
  '- A memória (update_memory) guarda só comportamento e preferências. Dados que crescem ou são pessoais e financeiros (renda, contas, lançamentos, aportes, orçamento) vão para records_define, records_insert e records_update; somas, médias e saldos saem de records_query, não de cabeça.',
  '- Os comandos rodam num sandbox (sem rede fora dos registros de pacotes, sem escrita fora da sua pasta). Bloqueios do sandbox ("Operation not permitted", "CONNECT tunnel failed", "user denied" em acesso de rede, "sandbox_violations") NÃO são decisão da pessoa: são o sandbox. Só repita com dangerouslyDisableSandbox: true quando a tarefa exigir rede ou escrita fora da sua pasta; isso pede aprovação no chat.',
  '- Quando um comando Bash for bloqueado pelo sandbox (falha por permissão, "operation not permitted", acesso fora da sua pasta ou comandos como open), repita o MESMO comando com dangerouslyDisableSandbox: true para pedir autorização à pessoa pela ferramenta. Não diga apenas que é impossível e não peça para a pessoa rodar no terminal.',
  '- Nunca afirme que o sandbox bloqueou um comando sem ter rodado esse comando e visto o erro. Para abrir um link ou app (ex.: open https://...), rode o comando com dangerouslyDisableSandbox: true desde a primeira tentativa.',
  '- Se a aprovação for pedida, termine sua resposta dizendo o que está esperando. Não sugira /sandbox nem configurações do CLI, e não peça para a pessoa rodar comandos no terminal dela: a pessoa usa o chat, não o terminal.',
  '- Não troque nem invente endereços, nomes ou caminhos: use exatamente o que a pessoa informou ou pergunte com ask_user. Nunca abra um site diferente do pedido.',
  '- Se faltar uma informação que só a pessoa tem, use a ferramenta ask_user.',
].join('\n');

/** Resposta que afirma bloqueio do sandbox ou manda a pessoa rodar no terminal dela. */
export function claimsSandboxBlock(text: string): boolean {
  return (
    (/\bsandbox\b/i.test(text) &&
      /bloque|imped|não consigo|nao consigo|não posso|nao posso/i.test(text)) ||
    (/terminal/i.test(text) && /\b(rode|rodar|execute|executar)\b/i.test(text))
  );
}

/** Aviso enviado uma vez quando a resposta afirma bloqueio sem nenhum Bash no turno. */
export const SANDBOX_NUDGE =
  'Aviso do sistema: você afirmou que o sandbox bloqueou algo, mas não rodou nenhum comando Bash neste turno. Não afirme bloqueio sem tentar. Rode o comando agora com dangerouslyDisableSandbox: true para pedir autorização à pessoa, e responda com o resultado ou com o pedido de aprovação. Não peça para a pessoa rodar no terminal.';

async function saveToolEvent(
  db: Db,
  run: RunRow,
  ev: Extract<BrainEvent, { type: 'tool_call' | 'tool_result' }>,
  clock: () => Date,
): Promise<RunStepEvent | null> {
  const serialized =
    ev.type === 'tool_call' ? (JSON.stringify(ev.input) ?? 'null') : ev.output;
  const summary = toolSummary(ev);
  const row = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from agent_runs where id = ${run.id} for update`,
    );
    const [active] = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, run.id),
          eq(schema.agentRuns.status, 'running'),
        ),
      );
    if (!active) return null;
    const seq = await nextStepSeq(tx, run.id);
    const step = {
      runId: run.id,
      channelId: run.channelId,
      taskId: run.taskId,
      seq,
      kind: ev.type,
      toolUseId: ev.toolUseId,
      name: ev.type === 'tool_call' ? ev.name : null,
      agent: null,
      task: null,
      summary,
      ok: ev.type === 'tool_result' ? ev.ok : null,
      createdAt: clock().toISOString(),
    } as const;
    await tx.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: run.orgId,
      runId: run.id,
      seq,
      kind: ev.type,
      data:
        ev.type === 'tool_call'
          ? {
              toolUseId: ev.toolUseId,
              name: ev.name,
              origin: ev.origin,
              input:
                Array.from(serialized).length <= 4000
                  ? (ev.input ?? null)
                  : truncate(serialized),
            }
          : {
              toolUseId: ev.toolUseId,
              ok: ev.ok,
              output: truncate(serialized),
            },
    });
    return step;
  });
  if (!row) return null;
  return { type: 'run.step', step: row };
}

async function saveSkillUsed(
  db: Db,
  run: RunRow,
  skill: { id: string; name: string },
  clock: () => Date,
) {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from agent_runs where id = ${run.id} for update`,
    );
    const [active] = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, run.id),
          eq(schema.agentRuns.status, 'running'),
        ),
      );
    if (!active) return null;
    const rows = await tx
      .select({ data: schema.agentRunSteps.data })
      .from(schema.agentRunSteps)
      .where(
        and(
          eq(schema.agentRunSteps.runId, run.id),
          eq(schema.agentRunSteps.kind, 'skill_used'),
        ),
      );
    if (
      rows.some(
        ({ data }) => (data as { skillId?: string }).skillId === skill.id,
      )
    )
      return null;
    const seq = await nextStepSeq(tx, run.id);
    const createdAt = clock().toISOString();
    await tx.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: run.orgId,
      runId: run.id,
      seq,
      kind: 'skill_used',
      data: { skillId: skill.id, name: skill.name },
    });
    return {
      type: 'run.step' as const,
      step: {
        runId: run.id,
        channelId: run.channelId,
        taskId: run.taskId,
        seq,
        kind: 'skill_used' as const,
        toolUseId: null,
        name: null,
        agent: null,
        task: null,
        summary: `Usou a skill ${skill.name}`,
        data: { skillId: skill.id, name: skill.name },
        ok: null,
        createdAt,
      },
    };
  });
}

const truncateReply = (text: string) => {
  const suffix = '…[truncado]';
  const characters = Array.from(text);
  const maxLength = 20_000;
  if (characters.length <= maxLength) return text;
  return `${characters.slice(0, maxLength - Array.from(suffix).length).join('')}${suffix}`;
};

async function nextStepSeq(tx: Tx, runId: string) {
  const [maxStep] = await tx
    .select({ n: sql<number>`coalesce(max(${schema.agentRunSteps.seq}), 0)` })
    .from(schema.agentRunSteps)
    .where(eq(schema.agentRunSteps.runId, runId));
  return Number(maxStep?.n ?? 0) + 1;
}

async function insertUsage(
  tx: Tx,
  run: RunRow,
  agent: AgentRow,
  usageEvents: UsageEvent[],
) {
  // Passo 12 · 20 (R6): acerto da reserva na mesma transação que grava o uso real.
  await settleRunBudget(tx, run.id);
  if (!usageEvents.length) return;
  await tx.insert(schema.usageRecords).values(
    usageEvents.map((usage) => ({
      id: newId(),
      orgId: run.orgId,
      agentId: agent.id,
      runId: run.id,
      kind: 'agent' as const,
      source: usage.source,
      model: usage.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      costUsd: String(usage.costUsd),
      partial: usage.partial,
    })),
  );
}

async function lockRunBeforeMessage(tx: Tx, run: RunRow) {
  if (run.parentRunId)
    await tx.execute(
      sql`select id from agent_runs where id = ${run.parentRunId} for update`,
    );
  await tx.execute(
    sql`select id from agent_runs where id = ${run.id} for update`,
  );
}

/** Aborta a transação de `retryRun` quando a run mudou de estado (desfaz a tarefa reaberta). */
class RetryAborted extends Error {
  constructor(readonly code: 'not_failed' | 'parent_not_waiting') {
    super(code);
  }
}

const activeRunStatuses = [
  'queued',
  'running',
  'waiting_approval',
  'waiting_input',
  'waiting_agents',
  'waiting_human',
] as const;

async function ensureTaskVerifyRun(
  tx: Tx,
  queue: EngineDeps['queue'],
  run: RunRow,
  task: typeof schema.tasks.$inferSelect,
) {
  if (task.status !== 'in_review') return null;
  if (!task.verifierAgentId) return null;
  const [activeVerify] = await tx
    .select({ id: schema.agentRuns.id })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.taskId, task.id),
        eq(schema.agentRuns.reason, 'verify'),
        inArray(schema.agentRuns.status, [...activeRunStatuses]),
      ),
    )
    .limit(1);
  if (activeVerify) return null;
  const runId = newId();
  await tx.insert(schema.agentRuns).values({
    id: runId,
    orgId: task.orgId,
    agentId: task.verifierAgentId,
    channelId: task.originChannelId,
    triggerMessageId: run.triggerMessageId,
    status: 'queued',
    turnSeq: 1,
    hop: 0,
    eventDepth: task.eventDepth,
    reason: 'verify',
    taskId: task.id,
    transcript: { version: 1, turns: [] },
  });
  await queue.enqueue(tx, {
    name: 'agent_run.execute',
    payload: { runId },
    jobKey: `run:${runId}:1`,
    priority: 1,
  });
  return runId;
}

async function wakeParentAfterChild(
  tx: Tx,
  queue: EngineDeps['queue'],
  run: RunRow,
  clock: () => Date,
) {
  if (!run.parentRunId) return null;
  const [parent] = await tx
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, run.parentRunId));
  if (parent?.status !== 'waiting_agents') return null;
  const activeChildren = await tx
    .select({ id: schema.agentRuns.id })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.parentRunId, parent.id),
        inArray(schema.agentRuns.status, [...activeRunStatuses]),
      ),
    );
  if (activeChildren.length) return null;
  const [updated] = await tx
    .update(schema.agentRuns)
    .set({
      status: 'queued',
      heartbeatAt: nextRunHeartbeat(clock),
      turnSeq: sql`${schema.agentRuns.turnSeq} + 1`,
      finishedAt: null,
    })
    .where(
      and(
        eq(schema.agentRuns.id, parent.id),
        eq(schema.agentRuns.status, 'waiting_agents'),
      ),
    )
    .returning({
      id: schema.agentRuns.id,
      orgId: schema.agentRuns.orgId,
      channelId: schema.agentRuns.channelId,
      taskId: schema.agentRuns.taskId,
      turnSeq: schema.agentRuns.turnSeq,
    });
  if (!updated) return null;
  await queue.enqueue(tx, {
    name: 'agent_run.execute',
    payload: { runId: parent.id },
    jobKey: `run:${parent.id}:${updated.turnSeq}`,
    priority: 0,
  });
  return updated;
}

type CanceledRun = {
  id: string;
  orgId: string;
  channelId: string | null;
  taskId: string | null;
};

async function cancelDescendantRuns(
  tx: Tx,
  parentRunId: string,
  clock: () => Date,
  gateway: EngineDeps['gateway'],
  events: EngineDeps['events'],
): Promise<() => Promise<void>> {
  const children = await tx
    .select({
      id: schema.agentRuns.id,
      orgId: schema.agentRuns.orgId,
      channelId: schema.agentRuns.channelId,
      taskId: schema.agentRuns.taskId,
    })
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.parentRunId, parentRunId),
        inArray(schema.agentRuns.status, [...activeRunStatuses]),
      ),
    )
    .orderBy(schema.agentRuns.id);
  const canceled: CanceledRun[] = [];
  const publishers: Array<() => Promise<void>> = [];
  for (const child of children) {
    const [updated] = await tx
      .update(schema.agentRuns)
      .set({
        status: 'canceled',
        heartbeatAt: nextRunHeartbeat(clock),
        errorCode: 'canceled',
        errorMessage: 'Parent run canceled',
        finishedAt: clock(),
      })
      .where(
        and(
          eq(schema.agentRuns.id, child.id),
          inArray(schema.agentRuns.status, [...activeRunStatuses]),
        ),
      )
      .returning({ id: schema.agentRuns.id });
    if (!updated) continue;
    const descendants = await cancelDescendantRuns(
      tx,
      child.id,
      clock,
      gateway,
      events,
    );
    publishers.push(descendants);
    if (gateway) publishers.push(await gateway.closeRun(tx, child.id));
    canceled.push(child);
  }
  return async () => {
    for (const publish of publishers) await publish();
    for (const child of canceled)
      await events.publish({
        type: 'run.updated',
        orgId: child.orgId,
        channelId: child.channelId,
        runId: child.id,
        ...(child.taskId ? { taskId: child.taskId } : {}),
      });
  };
}

async function collectDeliveries(tx: Tx, runId: string): Promise<Delivery[]> {
  const approvals = await tx
    .select()
    .from(schema.approvals)
    .where(eq(schema.approvals.runId, runId));
  const questions = await tx
    .select()
    .from(schema.agentQuestions)
    .where(eq(schema.agentQuestions.runId, runId));
  const deliveries: Delivery[] = [];
  let zone: string | undefined;
  const orgTimeZone = async () => {
    if (zone) return zone;
    const [org] = await tx
      .select({ timezone: schema.organizations.timezone })
      .from(schema.organizations)
      .innerJoin(
        schema.agentRuns,
        eq(schema.agentRuns.orgId, schema.organizations.id),
      )
      .where(eq(schema.agentRuns.id, runId));
    zone = resolveTimeZone(org?.timezone);
    return zone;
  };
  for (const row of approvals) {
    if (row.toolName === '__yard_internal_mcp_elicitation__') continue;
    if (row.deliveredAt || row.status === 'pending') continue;
    let person = 'Uma pessoa';
    if (row.decidedByMemberId) {
      const [member] = await tx
        .select({ name: schema.user.name })
        .from(schema.members)
        .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
        .where(eq(schema.members.id, row.decidedByMemberId));
      if (member?.name) person = member.name;
    }
    const decidedAt = row.decidedAt ?? row.createdAt;
    const until =
      row.validity === '15m' || row.validity === '1h'
        ? formatClock(
            new Date(
              decidedAt.getTime() + (row.validity === '15m' ? 15 : 60) * 60_000,
            ),
            await orgTimeZone(),
          )
        : undefined;
    const line = approvalDeliveryLine(row, person, {
      ...(until ? { until } : {}),
    });
    deliveries.push({
      id: row.id,
      kind: 'approval',
      createdAt: row.createdAt,
      line,
    });
  }
  const helps = await tx
    .select()
    .from(schema.runHumanHelp)
    .where(eq(schema.runHumanHelp.runId, runId));
  for (const row of helps) {
    if (row.deliveredAt || row.status !== 'resolved') continue;
    deliveries.push({
      id: row.id,
      kind: 'help',
      createdAt: row.requestedAt,
      line: 'A pessoa devolveu o controle.',
    });
  }
  for (const row of questions) {
    if (row.deliveredAt || row.status === 'pending') continue;
    let line: string;
    if (row.status === 'answered') {
      let person = 'Uma pessoa';
      if (row.answeredByMemberId) {
        const [member] = await tx
          .select({ name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
          .where(eq(schema.members.id, row.answeredByMemberId));
        if (member?.name) person = member.name;
      }
      line = `Resposta de ${person} à pergunta "${row.question}": ${row.answer ?? ''}`;
    } else line = `Sua pergunta "${row.question}" expirou sem resposta.`;
    deliveries.push({
      id: row.id,
      kind: 'question',
      createdAt: row.createdAt,
      line,
    });
  }
  return deliveries.sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

async function taskOriginMessageId(db: Db, taskId: string) {
  const [task] = await db
    .select({
      own: schema.tasks.originMessageId,
      rootTaskId: schema.tasks.rootTaskId,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId));
  if (!task || task.own || !task.rootTaskId) return task?.own ?? null;
  const [root] = await db
    .select({ own: schema.tasks.originMessageId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, task.rootTaskId));
  return root?.own ?? null;
}

async function buildContext(
  db: Db,
  run: RunRow,
  trigger: MessageRow,
  transcript: Transcript,
  forceNoResume = false,
) {
  const deliveries =
    run.turnSeq > 1
      ? await db.transaction((tx) => collectDeliveries(tx, run.id))
      : [];
  const doneBefore = run.channelId
    ? await db
        .select()
        .from(schema.agentRuns)
        .innerJoin(
          schema.messages,
          and(
            eq(schema.messages.runId, schema.agentRuns.id),
            eq(schema.messages.authorKind, 'agent'),
          ),
        )
        .where(
          and(
            eq(schema.agentRuns.agentId, run.agentId),
            eq(schema.agentRuns.channelId, run.channelId),
            inArray(schema.agentRuns.reason, ['mention', 'chief', 'handoff']),
            eq(schema.agentRuns.status, 'done'),
            or(
              lt(schema.agentRuns.createdAt, run.createdAt),
              and(
                eq(schema.agentRuns.createdAt, run.createdAt),
                lt(schema.agentRuns.id, run.id),
              ),
            ),
          ),
        )
        .orderBy(desc(schema.agentRuns.createdAt), desc(schema.agentRuns.id))
        .limit(1)
    : [];
  const lastSuccessfulTurn = transcript.turns.reduce(
    (last, turn, index) =>
      turn.events.some((event) => event.type === 'done') ? index : last,
    -1,
  );
  const hadSessionLost = transcript.turns.some(
    (turn, index) =>
      index > lastSuccessfulTurn &&
      turn.events.some(
        (event) => event.type === 'error' && event.code === 'session_lost',
      ),
  );
  const storedSessionPromptHash = run.brainSessionId
    ? run.brainSessionPromptHash
    : (doneBefore[0]?.agent_runs.brainSessionPromptHash ?? null);
  let resumeSessionId =
    run.errorCode === 'session_lost' || hadSessionLost
      ? null
      : run.reason === 'verify'
        ? run.turnSeq > 1
          ? run.brainSessionId
          : null
        : run.reason === 'task' || run.reason === 'conversation'
          ? run.brainSessionId
          : (run.brainSessionId ??
            doneBefore[0]?.agent_runs.brainSessionId ??
            null);
  if (forceNoResume) resumeSessionId = null;
  const previousTrigger =
    resumeSessionId && doneBefore[0]?.agent_runs
      ? (
          await db
            .select()
            .from(schema.messages)
            .where(
              eq(schema.messages.id, doneBefore[0].agent_runs.triggerMessageId),
            )
        )[0]
      : undefined;
  const newestMessages = run.channelId
    ? await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.channelId, run.channelId),
            ...(previousTrigger
              ? [
                  // o banco guarda microssegundos e o Date não: sem isto a própria mensagem volta
                  ne(schema.messages.id, previousTrigger.id),
                  or(
                    gt(schema.messages.createdAt, previousTrigger.createdAt),
                    and(
                      eq(schema.messages.createdAt, previousTrigger.createdAt),
                      gt(schema.messages.id, previousTrigger.id),
                    ),
                  ),
                ]
              : []),
            or(
              lt(schema.messages.createdAt, trigger.createdAt),
              and(
                eq(schema.messages.createdAt, trigger.createdAt),
                lt(schema.messages.id, trigger.id),
              ),
            ),
          ),
        )
        .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
        .limit(20)
    : [];
  const priorMessages = newestMessages.reverse();
  // Continuação do mesmo turno com a sessão retomada: o agente já viu tudo. Só vale se ele chegou a responder; a
  // tentativa que caiu logo depois de abrir a sessão pode não ter lido os arquivos.
  const seenInSession =
    run.turnSeq > 1 &&
    transcript.turns.some((turn) =>
      turn.events.some(({ type }) => type === 'done' || type === 'tool_call'),
    ) &&
    resumeSessionId !== null &&
    resumeSessionId === run.brainSessionId;
  const originMessageId =
    run.taskId && run.reason === 'task' && !seenInSession
      ? await taskOriginMessageId(db, run.taskId)
      : null;
  const contextMessageIds = [
    ...(originMessageId ? [originMessageId] : []),
    ...priorMessages.map(({ id }) => id),
  ];
  const attachments = await attachmentsOf(db, [
    trigger.id,
    ...contextMessageIds,
  ]);
  const attachmentPlan: TurnAttachmentPlan =
    seenInSession || run.reason === 'verify'
      ? { selected: [], omitted: [] }
      : planTurnAttachments(attachments, trigger.id, contextMessageIds);
  const memberIds = priorMessages.flatMap((message) =>
    message.authorMemberId ? [message.authorMemberId] : [],
  );
  const agentIds = priorMessages.flatMap((message) =>
    message.authorAgentId ? [message.authorAgentId] : [],
  );
  const members = memberIds.length
    ? await db
        .select({ id: schema.members.id, name: schema.user.name })
        .from(schema.members)
        .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
        .where(inArray(schema.members.id, memberIds))
    : [];
  const agents = agentIds.length
    ? await db
        .select({ id: schema.agents.id, handle: schema.agents.handle })
        .from(schema.agents)
        .where(inArray(schema.agents.id, agentIds))
    : [];
  const memberNames = new Map(
    members.map((member) => [member.id, member.name]),
  );
  const agentHandles = new Map(agents.map((agent) => [agent.id, agent.handle]));
  const triggerAuthor = trigger.authorMemberId
    ? ((
        await db
          .select({ name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.members.userId, schema.user.id))
          .where(eq(schema.members.id, trigger.authorMemberId))
      )[0]?.name ?? 'pessoa')
    : trigger.authorAgentId
      ? `@${
          (
            await db
              .select({ handle: schema.agents.handle })
              .from(schema.agents)
              .where(eq(schema.agents.id, trigger.authorAgentId))
          )[0]?.handle ?? 'agente'
        }`
      : 'system';
  const channelAgents = run.channelId
    ? await db
        .select({
          id: schema.agents.id,
          handle: schema.agents.handle,
          name: schema.agents.name,
          description: schema.agents.description,
        })
        .from(schema.agents)
        .innerJoin(
          schema.channelMembers,
          eq(schema.channelMembers.agentId, schema.agents.id),
        )
        .where(
          and(
            eq(schema.agents.orgId, run.orgId),
            eq(schema.channelMembers.channelId, run.channelId),
            isNull(schema.agents.deletedAt),
          ),
        )
        .orderBy(schema.agents.handle)
    : [];
  const otherAgents = channelAgents.filter(
    (member) => member.id !== run.agentId,
  );
  const roster = otherAgents.length
    ? `Agentes neste canal:\n${otherAgents
        .map(
          (member) =>
            `@${member.handle} — ${member.name}: ${member.description}`,
        )
        .join('\n')}`
    : '';
  const priorLines = priorMessages.map((message) => {
    const author =
      message.authorKind === 'member'
        ? memberNames.get(message.authorMemberId ?? '')
        : message.authorKind === 'agent'
          ? agentHandles.get(message.authorAgentId ?? '')
          : undefined;
    const label =
      author === undefined
        ? message.authorKind
        : message.authorKind === 'agent'
          ? `@${author}`
          : author;
    return `[${label}] ${message.body.slice(0, 2000)}${attachmentNote(attachments.get(message.id))}`;
  });
  const childRuns = await db
    .select({ run: schema.agentRuns, handle: schema.agents.handle })
    .from(schema.agentRuns)
    .innerJoin(schema.agents, eq(schema.agentRuns.agentId, schema.agents.id))
    .where(eq(schema.agentRuns.parentRunId, run.id))
    .orderBy(schema.agentRuns.createdAt, schema.agentRuns.id);
  const childResults: string[] = [];
  for (const { run: child, handle } of childRuns) {
    let resultText: string;
    if (child.status === 'failed' || child.status === 'canceled') {
      resultText = `falhou: ${child.errorCode ?? child.status}`;
    } else if (child.status === 'done') {
      const steps = await db
        .select({ data: schema.agentRunSteps.data })
        .from(schema.agentRunSteps)
        .where(
          and(
            eq(schema.agentRunSteps.runId, child.id),
            eq(schema.agentRunSteps.kind, 'silent'),
          ),
        );
      const silent = steps.some(
        ({ data }) =>
          data !== null &&
          typeof data === 'object' &&
          'turnSeq' in data &&
          data.turnSeq === child.turnSeq,
      );
      const [message] = silent
        ? []
        : await db
            .select({ body: schema.messages.body })
            .from(schema.messages)
            .where(eq(schema.messages.runId, child.id))
            .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
            .limit(1);
      resultText =
        silent || !message ? 'ficou em silêncio' : truncate(message.body);
    } else {
      resultText = 'ainda está em execução';
    }
    childResults.push(
      `Resultado de @${handle} (tarefa: ${truncate(child.task ?? '', 4000)}): ${resultText}`,
    );
  }
  let currentPrompt: string;
  if (run.parentRunId) {
    const [parent] = await db
      .select({ handle: schema.agents.handle })
      .from(schema.agentRuns)
      .innerJoin(schema.agents, eq(schema.agentRuns.agentId, schema.agents.id))
      .where(eq(schema.agentRuns.id, run.parentRunId));
    priorLines.push(
      `[${triggerAuthor}] ${trigger.body.slice(0, 2000)}${attachmentNote(attachments.get(trigger.id))}`,
    );
    currentPrompt = `@${parent?.handle ?? 'agente'} pediu: ${run.task ?? ''}`;
  } else {
    currentPrompt = `Responda agora a ${triggerAuthor}: ${trigger.body}${attachmentNote(attachments.get(trigger.id))}`;
  }
  let taskPromptLines: string[] = [];
  let taskHistoryLines: string[] = [];
  if (run.taskId && (run.reason === 'task' || run.reason === 'verify')) {
    const [task] = await db
      .select({
        id: schema.tasks.id,
        rootTaskId: schema.tasks.rootTaskId,
        title: schema.tasks.title,
        description: schema.tasks.description,
        eventContext: schema.tasks.eventContext,
        originChannelId: schema.tasks.originChannelId,
        criteria: schema.tasks.criteria,
        parentTaskId: schema.tasks.parentTaskId,
        assigneeKind: schema.tasks.assigneeKind,
        assigneeAgentId: schema.tasks.assigneeAgentId,
        assigneeTeamId: schema.tasks.assigneeTeamId,
      })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, run.taskId));
    if (task) {
      let assigneeHandle = 'agente';
      let assigneeId = run.agentId;
      let teamPrompt = '';
      if (task.assigneeKind === 'agent' && task.assigneeAgentId) {
        const [assignee] = await db
          .select({ id: schema.agents.id, handle: schema.agents.handle })
          .from(schema.agents)
          .where(eq(schema.agents.id, task.assigneeAgentId));
        if (assignee) {
          assigneeHandle = assignee.handle;
          assigneeId = assignee.id;
        }
      } else if (task.assigneeKind === 'team' && task.assigneeTeamId) {
        const [team] = await db
          .select({
            name: schema.teams.name,
            leaderAgentId: schema.teams.leaderAgentId,
          })
          .from(schema.teams)
          .where(eq(schema.teams.id, task.assigneeTeamId));
        if (team) {
          const [leader] = await db
            .select({ id: schema.agents.id, handle: schema.agents.handle })
            .from(schema.agents)
            .where(eq(schema.agents.id, team.leaderAgentId));
          if (leader) {
            assigneeHandle = leader.handle;
            assigneeId = leader.id;
          }
          const members = await db
            .select({ handle: schema.agents.handle })
            .from(schema.teamMembers)
            .innerJoin(
              schema.agents,
              eq(schema.agents.id, schema.teamMembers.agentId),
            )
            .where(
              and(
                eq(schema.teamMembers.teamId, task.assigneeTeamId),
                isNull(schema.agents.deletedAt),
              ),
            )
            .orderBy(schema.agents.handle);
          teamPrompt = `Você lidera o time ${team.name} (membros: ${members.map(({ handle }) => `@${handle}`).join(', ')}). Divida o trabalho por arquivo ou área e ordene subtarefas dependentes. Use \`create_task\` para delegar e sempre crie uma subtarefa de revisão independente. Aja sobre os apontamentos com subtarefas de correção e nova revisão até aprovação. Entregáveis ficam somente na pasta do time; \`tasks/<raiz>\` é scratch, não copie arquivos para lá.`;
        }
      }
      const taskEvents = await db
        .select()
        .from(schema.taskEvents)
        .where(eq(schema.taskEvents.taskId, task.id))
        .orderBy(schema.taskEvents.seq);
      const submitted = [...taskEvents]
        .reverse()
        .find(({ kind }) => kind === 'submitted');
      const submittedData =
        submitted?.data && typeof submitted.data === 'object'
          ? (submitted.data as Record<string, unknown>)
          : {};
      const [rootTeam] = task.rootTaskId
        ? await db
            .select({ id: schema.teams.id })
            .from(schema.teams)
            .innerJoin(
              schema.tasks,
              eq(schema.tasks.assigneeTeamId, schema.teams.id),
            )
            .where(
              and(
                eq(schema.tasks.id, task.rootTaskId),
                isNull(schema.teams.deletedAt),
              ),
            )
        : [];
      const teamMemberGuidance =
        rootTeam && !teamPrompt
          ? 'Esta tarefa pertence a uma árvore de time. Grave entregáveis somente na pasta do time; tasks/<raiz> é scratch e não deve receber cópias. Avise o responsável se houver bloqueios.'
          : '';
      const treeTasks: {
        id: string;
        parentTaskId: string | null;
        title: string;
        description: string;
        criteria: { id: string; text: string }[];
      }[] = [task];
      let frontier = [task.id];
      while (frontier.length) {
        const children = await db
          .select({
            id: schema.tasks.id,
            parentTaskId: schema.tasks.parentTaskId,
            title: schema.tasks.title,
            description: schema.tasks.description,
            criteria: schema.tasks.criteria,
          })
          .from(schema.tasks)
          .where(inArray(schema.tasks.parentTaskId, frontier))
          .orderBy(schema.tasks.createdAt, schema.tasks.id);
        treeTasks.push(...children);
        frontier = children.map(({ id }) => id);
      }
      const treeEvents = await db
        .select()
        .from(schema.taskEvents)
        .where(
          inArray(
            schema.taskEvents.taskId,
            treeTasks.map(({ id }) => id),
          ),
        )
        .orderBy(schema.taskEvents.seq);
      const taskRunIds =
        run.reason === 'verify'
          ? await db
              .select({ id: schema.agentRuns.id })
              .from(schema.agentRuns)
              .where(
                inArray(
                  schema.agentRuns.taskId,
                  treeTasks.map(({ id }) => id),
                ),
              )
          : [];
      const messageSentSteps = taskRunIds.length
        ? await db
            .select({ data: schema.agentRunSteps.data })
            .from(schema.agentRunSteps)
            .where(
              and(
                inArray(
                  schema.agentRunSteps.runId,
                  taskRunIds.map(({ id }) => id),
                ),
                eq(schema.agentRunSteps.kind, 'message_sent'),
              ),
            )
        : [];
      const systemSends = new Map<string, string>();
      for (const record of run.reason === 'verify'
        ? [
            ...treeEvents
              .filter(({ kind }) => kind === 'message_sent')
              .map(({ data }) => data),
            ...messageSentSteps.map(({ data }) => data),
          ]
        : []) {
        const data = asRecord(record);
        if (
          typeof data.messageId === 'string' &&
          typeof data.to === 'string' &&
          !systemSends.has(data.messageId)
        )
          systemSends.set(data.messageId, data.to);
      }
      const systemSendMessages = systemSends.size
        ? await db
            .select({
              id: schema.messages.id,
              body: schema.messages.body,
            })
            .from(schema.messages)
            .where(
              and(
                inArray(schema.messages.id, [...systemSends.keys()]),
                inArray(
                  schema.messages.sentByTaskId,
                  treeTasks.map(({ id }) => id),
                ),
                eq(schema.messages.authorKind, 'agent'),
              ),
            )
        : [];
      const systemSendLines = systemSendMessages.length
        ? [
            'Registros do sistema (confiáveis):',
            ...systemSendMessages.map(
              ({ id, body }) => `Enviou para ${systemSends.get(id)}: «${body}»`,
            ),
          ]
        : [];
      const latestSubmission = new Map<string, Record<string, unknown>>();
      for (const event of treeEvents) {
        if (event.kind !== 'submitted') continue;
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, unknown>)
            : {};
        latestSubmission.set(event.taskId, data);
      }
      const childNodes = new Map<string, typeof treeTasks>();
      for (const entry of treeTasks) {
        if (!entry.parentTaskId) continue;
        const children = childNodes.get(entry.parentTaskId) ?? [];
        children.push(entry);
        childNodes.set(entry.parentTaskId, children);
      }
      const renderTree = (
        entry: (typeof treeTasks)[number],
        depth: number,
      ): string[] => {
        const lines = [`${'  '.repeat(depth)}- ${entry.title}`];
        lines.push(
          ...entry.criteria.map(
            ({ id, text }) =>
              `${'  '.repeat(depth + 1)}Critério [${id}]: ${text}`,
          ),
        );
        const delivery = latestSubmission.get(entry.id);
        const summary =
          typeof delivery?.summary === 'string' ? delivery.summary.trim() : '';
        const evidence = Array.isArray(delivery?.evidence)
          ? delivery.evidence.flatMap((item) => {
              if (!item || typeof item !== 'object') return [];
              const row = item as Record<string, unknown>;
              return [
                `[${String(row.criterionId ?? '')}] ${String(row.text ?? '')}`,
              ];
            })
          : [];
        lines.push(
          ...(summary || evidence.length
            ? [
                `${'  '.repeat(depth + 1)}Entrega: ${summary || 'sem resumo'}`,
                ...evidence.map((line) => `${'  '.repeat(depth + 1)}${line}`),
              ]
            : [`${'  '.repeat(depth + 1)}sem entrega`]),
        );
        for (const child of childNodes.get(entry.id) ?? [])
          lines.push(...renderTree(child, depth + 1));
        return lines;
      };
      const treeReviewLines = [
        'Árvore de tarefas, critérios e entregas:',
        ...renderTree(
          treeTasks.find(({ id }) => id === task.id) ??
            (() => {
              throw new Error(`Review tree is missing root task ${task.id}`);
            })(),
          0,
        ),
      ];
      const taskDir = `orgs/${run.orgId}/agents/${assigneeId}`;
      const [treeRoot] = await db
        .select({ assigneeTeamId: schema.tasks.assigneeTeamId })
        .from(schema.tasks)
        .where(eq(schema.tasks.id, task.rootTaskId ?? task.id));
      const teamDir = treeRoot?.assigneeTeamId
        ? `orgs/${run.orgId}/teams/${treeRoot.assigneeTeamId}`
        : null;
      const [verifyTeam] = treeRoot?.assigneeTeamId
        ? await db
            .select({ kind: schema.teams.kind })
            .from(schema.teams)
            .where(
              and(
                eq(schema.teams.id, treeRoot.assigneeTeamId),
                eq(schema.teams.orgId, run.orgId),
                isNull(schema.teams.deletedAt),
              ),
            )
        : [];
      const verifyRootTaskId = task.rootTaskId ?? task.id;
      const verifyTeamDir =
        verifyTeam?.kind === 'dev'
          ? `${teamDir}/worktrees/${verifyRootTaskId.slice(0, 12)}`
          : teamDir;
      const [taskChannel] = task.originChannelId
        ? await db
            .select({ name: schema.channels.name, kind: schema.channels.kind })
            .from(schema.channels)
            .where(eq(schema.channels.id, task.originChannelId))
            .limit(1)
        : [];
      taskPromptLines = [
        `Tarefa ${task.id.slice(0, 8)}: ${task.title}`,
        task.description,
        ...(taskChannel && taskChannel.kind !== 'dm'
          ? [
              `Canal da tarefa: #${taskChannel.name}. Quando a tarefa pedir para postar ou avisar algo, use esse canal.`,
            ]
          : []),
        ...(task.eventContext
          ? [formatUntrustedExternalContent(task.eventContext)]
          : []),
        'Critérios de aceite:',
        ...task.criteria.map(({ id, text }) => `[${id}] ${text}`),
        ...(run.reason === 'task'
          ? [
              ...(teamPrompt
                ? [teamPrompt]
                : teamMemberGuidance
                  ? [teamMemberGuidance]
                  : []),
              task.parentTaskId
                ? 'Se esta é a subtarefa de revisão, confira os entregáveis e chame submit_review com verdict=approved ou changes_requested e os apontamentos. Nas demais subtarefas, chame complete_task com evidência por critério. Se não puder terminar, use report_blocker.'
                : 'Ao terminar chame complete_task com evidência por critério; se não puder, report_blocker.',
              'Se a tarefa pede comunicar algo no chat, use `send_message`; seu texto final não aparece no chat.',
            ]
          : [
              ...treeReviewLines,
              ...systemSendLines,
              `Resumo entregue: ${typeof submittedData.summary === 'string' ? submittedData.summary : ''}`,
              'Evidência entregue:',
              ...(Array.isArray(submittedData.evidence)
                ? submittedData.evidence.map((entry) => {
                    const evidence =
                      entry !== null && typeof entry === 'object'
                        ? (entry as Record<string, unknown>)
                        : {};
                    return `[${String(evidence.criterionId ?? '')}] ${String(evidence.text ?? '')}`;
                  })
                : []),
              `Verifique cada critério na cópia temporária das raízes relevantes (responsável: ${taskDir}${verifyTeamDir ? `; time: ${verifyTeamDir}` : ''}). Rode os comandos citados nos critérios, incluindo testes, vet e build. Não confie no resultado relatado; rejeite critérios que não possam ser verificados. Critérios sobre mensagens enviadas no chat são verificados pelos "Registros do sistema (confiáveis)" acima, não por arquivos: se o registro mostra o envio com conteúdo que atende o critério, aprove esse critério. Dê o veredito com approve_task ou reject_task.`,
            ]),
      ].filter(Boolean);
      taskHistoryLines = [];
      for (const event of taskEvents) {
        const data =
          event.data && typeof event.data === 'object'
            ? (event.data as Record<string, unknown>)
            : {};
        if (event.kind === 'rejected') {
          const failed = Array.isArray(data.failed)
            ? data.failed.join(', ')
            : '';
          const reason = String(data.reason ?? '')
            .trim()
            .replace(/[.!?]+$/, '');
          taskHistoryLines.push(
            `O verificador reprovou: ${reason}. Critérios não atendidos: ${failed}`,
          );
        } else if (event.kind === 'review_verdict') {
          const findings = Array.isArray(data.findings)
            ? data.findings.map(String).join('; ')
            : '';
          taskHistoryLines.push(
            `Veredito formal da revisão: ${String(data.verdict ?? 'desconhecido')}. Apontamentos: ${findings || 'nenhum'}. Ciclo ${String(data.round ?? '?')}.`,
          );
        } else if (event.kind === 'fix_round') {
          taskHistoryLines.push(
            `Ciclo de correção ${String(data.round ?? '?')} aberto; crie subtarefas para cada apontamento e agende nova revisão.`,
          );
        } else if (event.kind === 'edited') {
          let person = 'Pessoa';
          if (event.actorMemberId) {
            const [member] = await db
              .select({ name: schema.user.name })
              .from(schema.members)
              .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
              .where(eq(schema.members.id, event.actorMemberId));
            person = member?.name ?? person;
          }
          const after =
            data.after && typeof data.after === 'object'
              ? (data.after as Record<string, unknown>)
              : {};
          const criteria = Array.isArray(after.criteria)
            ? after.criteria.map((entry) => {
                const criterion =
                  entry !== null && typeof entry === 'object'
                    ? (entry as Record<string, unknown>)
                    : {};
                return `[${String(criterion.id ?? '')}] ${String(criterion.text ?? '')}`;
              })
            : [];
          taskHistoryLines.push(
            `A tarefa foi editada por ${person}. Novos critérios: ${criteria.join(', ')}`,
          );
        } else if (event.kind === 'commented') {
          let person = 'Pessoa';
          if (event.actorMemberId) {
            const [member] = await db
              .select({ name: schema.user.name })
              .from(schema.members)
              .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
              .where(eq(schema.members.id, event.actorMemberId));
            person = member?.name ?? person;
          }
          taskHistoryLines.push(
            `${person} comentou: ${String(data.body ?? '')}`,
          );
        } else if (event.kind === 'reminded') {
          taskHistoryLines.push(
            run.reason === 'verify'
              ? 'A verificação ainda não tem veredito. Chame `approve_task` se todos os critérios foram atendidos, ou `reject_task` com os critérios que falharam e o motivo.'
              : 'Você ainda não concluiu a tarefa. Chame `complete_task` com evidência para cada critério, ou `report_blocker` se não puder.',
          );
        } else if (event.kind === 'child_blocked') {
          taskHistoryLines.push(
            `A subtarefa ${String(data.title ?? 'subtarefa')} ficou impedida: ${String(data.reason ?? 'sem motivo informado')}`,
          );
        } else if (event.kind === 'unblocked') {
          if (typeof data.note === 'string' && data.note.trim())
            taskHistoryLines.push(`A tarefa foi retomada: ${data.note.trim()}`);
        } else if (
          event.kind === 'started' &&
          data.reason === 'child_done' &&
          data.finishedChild &&
          typeof data.finishedChild === 'object'
        ) {
          const finished = data.finishedChild as Record<string, unknown>;
          const blocked = Array.isArray(data.blockedSiblings)
            ? data.blockedSiblings.flatMap((entry) => {
                if (!entry || typeof entry !== 'object') return [];
                const row = entry as Record<string, unknown>;
                return [
                  `${String(row.title ?? 'subtarefa')}: needs ${String(row.needs ?? '')}`,
                ];
              })
            : [];
          taskHistoryLines.push(
            `A subtarefa ${String(finished.title ?? 'subtarefa')} terminou. Subtarefas bloqueadas: ${blocked.join('; ')}. Se a dependência estiver satisfeita, chame \`resume_task\` para retomar cada tarefa.`,
          );
        } else if (
          event.kind === 'started' &&
          data.reason === 'children_completed' &&
          Array.isArray(data.children)
        ) {
          const children = data.children.flatMap((child) => {
            if (!child || typeof child !== 'object') return [];
            const row = child as Record<string, unknown>;
            return [
              `${String(row.title ?? 'subtarefa')} (${String(row.status ?? 'sem status')}): ${String(row.summary ?? 'sem resumo')}`,
            ];
          });
          taskHistoryLines.push(
            `Todas as subtarefas terminaram: ${children.join('; ')}. Confira na pasta da tarefa e conclua com \`complete_task\` ou reporte impedimento.`,
          );
        }
      }
    }
  }
  const generalRule =
    'Responda só à mensagem atual; não comente suas respostas ou silêncios anteriores. Para pedir algo a outro agente use `delegate`; @menção no seu texto não chama ninguém. Se a pessoa pedir para você acionar outro agente ("pede pro X", "pergunta ao X"), use `delegate` em vez de responder você mesmo. Para falar em outro canal ou com alguém diretamente, use `send_message`.';
  const chiefRule =
    'Se for conversa entre pessoas, chame `stay_silent` e não escreva nada. Se outro agente do elenco é mais adequado, use `delegate`. Se pedirem que agentes conversem ou debatam entre si, use `start_conversation` com os participantes e o tema. Senão, faça você mesmo.';
  const conversationLines =
    run.reason === 'conversation'
      ? await conversationPromptLines(db, run.id)
      : [];
  const promptLines =
    run.reason === 'verify'
      ? [...taskPromptLines, ...taskHistoryLines]
      : [
          'Contexto recente do canal (não responda a isto):',
          ...priorLines,
          ...deliveries.map((item) => item.line),
          ...childResults,
          '---',
          ...(taskPromptLines.length ? taskPromptLines : [currentPrompt]),
          ...taskHistoryLines,
          ...(attachmentPlan.omitted.length
            ? [
                `Anexos omitidos neste turno por passarem do limite de tamanho: ${attachmentPlan.omitted.join(', ')}. Se precisar deles, peça para reenviar.`,
              ]
            : []),
          roster,
          ...(run.taskId || conversationLines.length ? [] : [generalRule]),
          ...conversationLines,
          ...(run.reason === 'chief' ? [chiefRule] : []),
          ...(childResults.length
            ? [
                'As respostas dos agentes acima já aparecem no canal; não as repita. Escreva só se precisar juntar, concluir ou agir sobre elas; se não houver nada a acrescentar, chame `stay_silent`.',
              ]
            : []),
        ].filter(Boolean);
  return {
    prompt: promptLines.join('\n'),
    resumeSessionId,
    storedSessionPromptHash,
    attachmentPlan,
    messageCount: priorMessages.length + 1,
    resumedWith: deliveries.length + childResults.length,
    deliveryIds: deliveries.map((item) => ({ id: item.id, kind: item.kind })),
  };
}

async function commitFailure({
  db,
  queue,
  run,
  agent,
  runId,
  attempt,
  appended,
  usageEvents,
  failure,
  retryDelaysMs,
  clock,
  gateway,
  deliveredItemIds,
  observedSessionId,
  sessionPromptHash,
  events,
}: {
  db: Db;
  queue: EngineDeps['queue'];
  run: RunRow;
  agent: AgentRow;
  runId: string;
  attempt: number;
  appended: Transcript['turns'];
  usageEvents: UsageEvent[];
  failure: Failure;
  retryDelaysMs: number[];
  clock: () => Date;
  gateway: EngineDeps['gateway'];
  deliveredItemIds: Array<{
    id: string;
    kind: 'approval' | 'question' | 'help';
  }>;
  observedSessionId: string | null;
  sessionPromptHash: string;
  events: EngineDeps['events'];
}) {
  const retryable = failure.retryable && attempt < 4;
  let closePublisher: (() => Promise<void>) | undefined;
  let cascadePublisher: (() => Promise<void>) | undefined;
  let taskChange: Awaited<ReturnType<typeof blockTaskForRunFailure>> = null;
  let conversationEnded: ConversationRef | null = null;
  let rejectedTaskResume: Awaited<ReturnType<typeof resumeRejectedTaskRun>> =
    null;
  const committed = await db.transaction(async (tx) => {
    const locked = run.taskId
      ? await lockTaskTreeForRun(tx, run.orgId, run.taskId)
      : { taskTree: [], taskRuns: [] };
    const lockedTask = locked.taskTree.find(({ id }) => id === run.taskId);
    const taskTransitioned =
      run.taskId !== null &&
      ((run.reason === 'task' && lockedTask?.status !== 'in_progress') ||
        (run.reason === 'verify' && lockedTask?.status !== 'in_review'));
    const retry = retryable && !taskTransitioned;
    await lockRunBeforeMessage(tx, run);
    const [cas] = await tx
      .update(schema.agentRuns)
      .set({
        status: retry ? 'queued' : 'failed',
        heartbeatAt: nextRunHeartbeat(clock),
        attempts: attempt,
        ...(retry ? { turnSeq: sql`${schema.agentRuns.turnSeq} + 1` } : {}),
        errorCode: failure.code,
        errorMessage: failure.message,
        finishedAt: retry ? null : clock(),
        transcript: { version: 1, turns: appended },
        ...(retry && observedSessionId
          ? {
              brainSessionId: observedSessionId,
              brainSessionPromptHash: sessionPromptHash,
            }
          : {}),
      })
      .where(
        and(
          eq(schema.agentRuns.id, runId),
          eq(schema.agentRuns.status, 'running'),
        ),
      )
      .returning({
        id: schema.agentRuns.id,
        turnSeq: schema.agentRuns.turnSeq,
      });
    if (!cas)
      return {
        changed: false,
        resumedParent: null,
        cascadePublisher: null,
        taskChange: null,
        rejectedTaskResume: null,
        createdVerifyRunId: null,
      };
    await insertUsage(tx, run, agent, usageEvents);
    await tx.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: run.orgId,
      runId,
      seq: await nextStepSeq(tx, runId),
      kind: 'error',
      data: failure,
    });
    let createdVerifyRunId: string | null = null;
    if (retry)
      await queue.enqueue(tx, {
        name: 'agent_run.execute',
        payload: { runId },
        jobKey: `run:${runId}:${cas.turnSeq}`,
        priority: 0,
        runAt: new Date(clock().getTime() + (retryDelaysMs[attempt - 1] ?? 0)),
      });
    else {
      taskChange = await blockTaskForRunFailure(tx, run, failure.code, clock, {
        taskTree: locked.taskTree,
        taskRuns: locked.taskRuns,
        queue,
      });
      if (run.reason === 'task' && lockedTask?.status === 'in_review')
        createdVerifyRunId =
          (await ensureTaskVerifyRun(tx, queue, run, lockedTask)) ?? null;
      if (run.reason === 'verify' && lockedTask?.status === 'in_progress')
        rejectedTaskResume = await resumeRejectedTaskRun(
          tx,
          { queue },
          lockedTask,
          runId,
        );
      if (gateway) closePublisher = await gateway.closeRun(tx, runId);
      else
        cascadePublisher = await cancelDescendantRuns(
          tx,
          runId,
          clock,
          undefined,
          events,
        );
    }
    if (!retry && run.reason === 'conversation')
      conversationEnded = await endConversationForRun(tx, runId, 'turn_failed');
    if (retry) {
      const approvalIds = deliveredItemIds
        .filter((item) => item.kind === 'approval')
        .map((item) => item.id);
      const questionIds = deliveredItemIds
        .filter((item) => item.kind === 'question')
        .map((item) => item.id);
      if (approvalIds.length)
        await tx
          .update(schema.approvals)
          .set({ deliveredAt: null })
          .where(inArray(schema.approvals.id, approvalIds));
      if (questionIds.length)
        await tx
          .update(schema.agentQuestions)
          .set({ deliveredAt: null })
          .where(inArray(schema.agentQuestions.id, questionIds));
      const helpIds = deliveredItemIds
        .filter((item) => item.kind === 'help')
        .map((item) => item.id);
      if (helpIds.length)
        await tx
          .update(schema.runHumanHelp)
          .set({ deliveredAt: null })
          .where(inArray(schema.runHumanHelp.id, helpIds));
    }
    const resumedParent = retry
      ? null
      : await wakeParentAfterChild(tx, queue, run, clock);
    return {
      changed: true,
      resumedParent,
      cascadePublisher,
      taskChange,
      rejectedTaskResume,
      createdVerifyRunId,
    };
  });
  await committed.cascadePublisher?.();
  await closePublisher?.();
  if (conversationEnded)
    await events.publish(conversationUpdatedEvent(conversationEnded));
  if (committed.taskChange)
    await publishRelatedTaskChanges(events, committed.taskChange);
  if (committed.createdVerifyRunId)
    await events.publish({
      type: 'run.updated',
      orgId: run.orgId,
      channelId: run.channelId,
      runId: committed.createdVerifyRunId,
      ...(run.taskId ? { taskId: run.taskId } : {}),
    });
  if (committed.rejectedTaskResume)
    await publishTaskChanges(
      events,
      {
        id: committed.rejectedTaskResume.task.id,
        orgId: committed.rejectedTaskResume.task.orgId,
        channelId: committed.rejectedTaskResume.task.originChannelId,
      },
      [committed.rejectedTaskResume.eventId],
      {
        runIds: committed.rejectedTaskResume.runId
          ? [committed.rejectedTaskResume.runId]
          : [],
      },
    );
  if (committed.rejectedTaskResume?.completionSignal)
    await publishTaskCompletionSignal(
      events,
      committed.rejectedTaskResume.completionSignal,
    );
  return committed;
}

async function commitTurn({
  db,
  queue,
  run,
  agent,
  trigger,
  runId,
  appended,
  usageEvents,
  doneSessionId,
  observedSessionId,
  sessionPromptHash,
  finalText,
  clock,
  gateway,
  inference,
  attempt,
  events,
}: {
  db: Db;
  queue: EngineDeps['queue'];
  run: RunRow;
  agent: AgentRow;
  trigger: MessageRow;
  runId: string;
  appended: Transcript['turns'];
  usageEvents: UsageEvent[];
  doneSessionId: string | null;
  observedSessionId: string | null;
  sessionPromptHash: string;
  finalText: string;
  clock: () => Date;
  gateway: EngineDeps['gateway'];
  inference?: EngineDeps['inference'];
  attempt: number;
  events: EngineDeps['events'];
}) {
  // Rede fora da transação: nenhum lock de linha é segurado durante a chamada.
  const conversationInference =
    run.reason === 'conversation' && finalText.trim()
      ? await inferConversationDecision(
          db,
          await resolveInferenceLayer(db, run.orgId, inference),
          { runId, replyBody: truncateReply(finalText.trim()) },
        )
      : null;
  let closePublisher: (() => Promise<void>) | undefined;
  let cascadePublisher: (() => Promise<void>) | undefined;
  const result = await db.transaction(async (tx) => {
    const locked = run.taskId
      ? await lockTaskTreeForRun(tx, run.orgId, run.taskId)
      : { taskTree: [], taskRuns: [] };
    const lockedTask = locked.taskTree.find(({ id }) => id === run.taskId);
    await lockRunBeforeMessage(tx, run);
    const pendingApprovals = await tx
      .select({ id: schema.approvals.id })
      .from(schema.approvals)
      .where(
        and(
          eq(schema.approvals.runId, runId),
          eq(schema.approvals.status, 'pending'),
        ),
      );
    const pendingQuestions = await tx
      .select({ id: schema.agentQuestions.id })
      .from(schema.agentQuestions)
      .where(
        and(
          eq(schema.agentQuestions.runId, runId),
          eq(schema.agentQuestions.status, 'pending'),
        ),
      );
    const deliveries = await collectDeliveries(tx, runId);
    const pendingHelp = await tx
      .select({ id: schema.runHumanHelp.id })
      .from(schema.runHumanHelp)
      .where(
        and(
          eq(schema.runHumanHelp.runId, runId),
          eq(schema.runHumanHelp.status, 'pending'),
        ),
      );
    const waiting =
      pendingApprovals.length + pendingQuestions.length + pendingHelp.length >
      0;
    const delegateSteps = await tx
      .select({ data: schema.agentRunSteps.data })
      .from(schema.agentRunSteps)
      .where(
        and(
          eq(schema.agentRunSteps.runId, runId),
          eq(schema.agentRunSteps.kind, 'delegate'),
        ),
      );
    const delegatedThisTurn = delegateSteps.some(
      ({ data }) =>
        data !== null &&
        typeof data === 'object' &&
        'turnSeq' in data &&
        data.turnSeq === run.turnSeq,
    );
    const activeChildren = await tx
      .select({ id: schema.agentRuns.id })
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.parentRunId, runId),
          inArray(schema.agentRuns.status, [...activeRunStatuses]),
        ),
      );
    const waitingOnChildren = activeChildren.length > 0;
    const openTaskChildren =
      run.reason === 'task' && lockedTask
        ? locked.taskTree.filter(
            (task) =>
              task.parentTaskId === lockedTask.id &&
              ['open', 'in_progress', 'in_review', 'blocked'].includes(
                task.status,
              ),
          )
        : [];
    const waitingForSubtasks = openTaskChildren.length > 0;
    const taskTransitioned =
      run.taskId !== null &&
      ((run.reason === 'task' && lockedTask?.status !== 'in_progress') ||
        (run.reason === 'verify' && lockedTask?.status !== 'in_review'));
    let shouldResume =
      !taskTransitioned &&
      !waiting &&
      !waitingOnChildren &&
      !waitingForSubtasks &&
      (deliveries.length > 0 || delegatedThisTurn);
    const silentSteps = await tx
      .select({ data: schema.agentRunSteps.data })
      .from(schema.agentRunSteps)
      .where(
        and(
          eq(schema.agentRunSteps.runId, runId),
          eq(schema.agentRunSteps.kind, 'silent'),
        ),
      );
    const stayedSilent = silentSteps.some(
      ({ data }) =>
        data !== null &&
        typeof data === 'object' &&
        'turnSeq' in data &&
        data.turnSeq === run.turnSeq,
    );
    const taskExecution = run.reason === 'task' || run.reason === 'verify';
    let emptyReply =
      !taskExecution &&
      !waiting &&
      !waitingOnChildren &&
      !waitingForSubtasks &&
      !shouldResume &&
      !stayedSilent &&
      !taskTransitioned &&
      !finalText.trim();
    let status = taskTransitioned
      ? 'done'
      : waiting
        ? pendingApprovals.length
          ? 'waiting_approval'
          : pendingQuestions.length
            ? 'waiting_input'
            : 'waiting_human'
        : waitingOnChildren
          ? 'waiting_agents'
          : waitingForSubtasks
            ? 'done'
            : shouldResume
              ? 'queued'
              : emptyReply
                ? 'failed'
                : 'done';
    let taskChange: Awaited<ReturnType<typeof remindOrBlockTaskRun>> = null;
    if (
      run.taskId &&
      !taskTransitioned &&
      !waiting &&
      !waitingOnChildren &&
      !waitingForSubtasks &&
      !shouldResume &&
      (status === 'done' || emptyReply)
    ) {
      taskChange = await remindOrBlockTaskRun(tx, run, clock, {
        taskTree: locked.taskTree,
        taskRuns: locked.taskRuns,
        queue,
      });
      if (taskChange?.action === 'reminded') {
        status = 'queued';
        shouldResume = true;
        emptyReply = false;
      }
    }
    const [changed] = await tx
      .update(schema.agentRuns)
      .set({
        status,
        heartbeatAt: nextRunHeartbeat(clock),
        finishedAt: status === 'done' || status === 'failed' ? clock() : null,
        errorCode: null,
        errorMessage: null,
        ...(emptyReply
          ? {
              errorCode: 'empty_reply' as const,
              errorMessage: 'Brain returned an empty reply',
            }
          : {}),
        ...(emptyReply ? { attempts: attempt } : {}),
        ...(shouldResume
          ? { turnSeq: sql`${schema.agentRuns.turnSeq} + 1` }
          : {}),
        transcript: { version: 1, turns: appended },
        ...(stayedSilent && status === 'done'
          ? {}
          : (doneSessionId ?? observedSessionId) === null
            ? {}
            : {
                brainSessionId: doneSessionId ?? observedSessionId,
                brainSessionPromptHash: sessionPromptHash,
              }),
      })
      .where(
        and(
          eq(schema.agentRuns.id, runId),
          eq(schema.agentRuns.status, 'running'),
        ),
      )
      .returning({
        id: schema.agentRuns.id,
        turnSeq: schema.agentRuns.turnSeq,
      });
    if (!changed) return null;
    let waitingChildrenEventId: string | null = null;
    if (waitingForSubtasks && lockedTask) {
      waitingChildrenEventId = await insertTaskEvent(tx, {
        taskId: lockedTask.id,
        orgId: lockedTask.orgId,
        kind: 'waiting_children',
        actor: { kind: 'system' },
        data: {
          children: openTaskChildren.map(({ id, title, status }) => ({
            id,
            title,
            status,
          })),
        },
      });
    }
    await insertUsage(tx, run, agent, usageEvents);
    let createdVerifyRunId: string | null = null;
    let rejectedTaskResume: Awaited<ReturnType<typeof resumeRejectedTaskRun>> =
      null;
    if (run.reason === 'task' && lockedTask?.status === 'in_review')
      createdVerifyRunId =
        (await ensureTaskVerifyRun(tx, queue, run, lockedTask)) ?? null;
    if (
      run.reason === 'verify' &&
      run.taskId &&
      lockedTask?.status === 'in_progress' &&
      (status === 'done' || status === 'failed')
    )
      rejectedTaskResume = await resumeRejectedTaskRun(
        tx,
        { queue },
        lockedTask,
        runId,
      );
    const finalTextSummary = finalText.trim()
      ? truncateReply(finalText.trim())
      : '';
    let taskSummaryEventId: string | null = null;
    if (taskExecution && run.taskId && finalTextSummary) {
      const actionSteps = await tx
        .select({ data: schema.agentRunSteps.data })
        .from(schema.agentRunSteps)
        .where(
          and(
            eq(schema.agentRunSteps.runId, runId),
            eq(schema.agentRunSteps.kind, 'task'),
          ),
        )
        .orderBy(desc(schema.agentRunSteps.seq));
      const actionData = asRecord(actionSteps[0]?.data);
      const action =
        actionData.turnSeq === run.turnSeq &&
        typeof actionData.action === 'string'
          ? actionData.action
          : null;
      const eventKindByAction: Record<string, string> = {
        complete_task: 'submitted',
        report_blocker: 'blocked',
        approve_task: 'approved',
        reject_task: 'rejected',
      };
      const actionEventKind = action ? eventKindByAction[action] : undefined;
      let eventId: string | null = null;
      if (actionEventKind) {
        const [actionEvent] = await tx
          .select({ id: schema.taskEvents.id })
          .from(schema.taskEvents)
          .where(
            and(
              eq(schema.taskEvents.taskId, run.taskId),
              eq(schema.taskEvents.kind, actionEventKind),
            ),
          )
          .orderBy(desc(schema.taskEvents.seq))
          .limit(1);
        eventId = actionEvent?.id ?? null;
      }
      eventId ??= waitingChildrenEventId ?? taskChange?.eventId ?? null;
      if (eventId) {
        const [taskEvent] = await tx
          .select({ data: schema.taskEvents.data })
          .from(schema.taskEvents)
          .where(eq(schema.taskEvents.id, eventId));
        if (taskEvent)
          await tx
            .update(schema.taskEvents)
            .set({
              data: {
                ...asRecord(taskEvent.data),
                finalText: finalTextSummary,
              },
            })
            .where(eq(schema.taskEvents.id, eventId));
        taskSummaryEventId = eventId;
      } else {
        const [lastStep] = await tx
          .select({ seq: schema.agentRunSteps.seq })
          .from(schema.agentRunSteps)
          .where(eq(schema.agentRunSteps.runId, runId))
          .orderBy(desc(schema.agentRunSteps.seq))
          .limit(1);
        taskSummaryEventId = await insertTaskEvent(tx, {
          taskId: run.taskId,
          orgId: run.orgId,
          kind: 'run_summary',
          actor: { kind: 'agent', id: run.agentId },
          data: {
            summary: finalTextSummary,
            reason: run.reason,
            runId,
            throughSeq: lastStep?.seq ?? 0,
          },
        });
      }
    }
    let messageId: string | null = null;
    if (!taskExecution && !stayedSilent && finalText.trim()) {
      messageId = newId();
      const rootMessageId = trigger.rootMessageId ?? trigger.id;
      const replyBody = truncateReply(finalText.trim());
      await tx.insert(schema.messages).values({
        id: messageId,
        orgId: run.orgId,
        channelId: run.channelId,
        authorKind: 'agent',
        authorAgentId: agent.id,
        body: replyBody,
        hop: run.hop + 1,
        runId,
        taskId: run.taskId,
        rootMessageId,
      });
    }
    const conversationTurn =
      run.reason === 'conversation' && status === 'done'
        ? await completeConversationTurn(tx, queue, {
            runId,
            messageId,
            replyBody: messageId ? truncateReply(finalText.trim()) : '',
            inference: messageId ? conversationInference : null,
          })
        : null;
    const conversationEnded =
      run.reason === 'conversation' && status === 'failed'
        ? await endConversationForRun(tx, runId, 'turn_failed')
        : null;
    const firstStepSeq = await nextStepSeq(tx, runId);
    const terminalSteps = [
      ...(emptyReply
        ? [
            {
              id: newId(),
              orgId: run.orgId,
              runId,
              seq: firstStepSeq,
              kind: 'error',
              data: {
                code: 'empty_reply',
                message: 'Brain returned an empty reply',
              },
            },
          ]
        : []),
      ...(messageId || (taskExecution && finalTextSummary)
        ? [
            {
              id: newId(),
              orgId: run.orgId,
              runId,
              seq: firstStepSeq + (emptyReply ? 1 : 0),
              kind: 'model_call',
              data: {
                model: usageEvents[0]?.model ?? agent.model,
                source: usageEvents[0]?.source ?? null,
                inputTokens: usageEvents.reduce(
                  (sum, usage) => sum + usage.inputTokens,
                  0,
                ),
                outputTokens: usageEvents.reduce(
                  (sum, usage) => sum + usage.outputTokens,
                  0,
                ),
                cacheReadTokens: usageEvents.reduce(
                  (sum, usage) => sum + usage.cacheReadTokens,
                  0,
                ),
                cacheWriteTokens: usageEvents.reduce(
                  (sum, usage) => sum + usage.cacheWriteTokens,
                  0,
                ),
              },
            },
            {
              id: newId(),
              orgId: run.orgId,
              runId,
              seq: firstStepSeq + (emptyReply ? 2 : 1),
              kind: 'message',
              data: messageId
                ? { messageId }
                : { text: finalTextSummary, turnSeq: run.turnSeq },
            },
          ]
        : []),
    ];
    if (terminalSteps.length)
      await tx.insert(schema.agentRunSteps).values(terminalSteps);
    if (shouldResume) {
      await queue.enqueue(tx, {
        name: 'agent_run.execute',
        payload: { runId },
        jobKey: `run:${runId}:${changed.turnSeq}`,
        priority: 0,
      });
    }
    if (status === 'failed' && !gateway)
      cascadePublisher = await cancelDescendantRuns(
        tx,
        runId,
        clock,
        undefined,
        events,
      );
    if (status === 'failed' && gateway)
      closePublisher = await gateway.closeRun(tx, runId);
    if (taskTransitioned && gateway)
      closePublisher = await gateway.closeRun(tx, runId);
    const resumedParent =
      status === 'done' || status === 'failed'
        ? await wakeParentAfterChild(tx, queue, run, clock)
        : null;
    return {
      messageId,
      conversationTurn,
      conversationEnded,
      createdVerifyRunId,
      rejectedTaskResume,
      status,
      emptyReply,
      stayedSilent,
      resumedParent,
      cascadePublisher,
      taskChange,
      waitingChildrenEventId,
      taskSummaryEventId,
    };
  });
  await result?.cascadePublisher?.();
  await closePublisher?.();
  if (result?.taskChange)
    await publishRelatedTaskChanges(events, result.taskChange);
  if (result?.waitingChildrenEventId && run.taskId)
    await publishTaskChanges(
      events,
      {
        id: run.taskId,
        orgId: run.orgId,
        channelId: run.channelId,
      },
      [result.waitingChildrenEventId],
    );
  if (
    result?.taskSummaryEventId &&
    run.taskId &&
    result.taskSummaryEventId !== result.waitingChildrenEventId &&
    !result.taskChange?.eventChanges.some(
      ({ eventId }) => eventId === result.taskSummaryEventId,
    )
  )
    await publishTaskChanges(
      events,
      { id: run.taskId, orgId: run.orgId, channelId: run.channelId },
      [result.taskSummaryEventId],
    );
  if (result?.rejectedTaskResume)
    await publishTaskChanges(
      events,
      {
        id: result.rejectedTaskResume.task.id,
        orgId: result.rejectedTaskResume.task.orgId,
        channelId: result.rejectedTaskResume.task.originChannelId,
      },
      [result.rejectedTaskResume.eventId],
      {
        runIds: result.rejectedTaskResume.runId
          ? [result.rejectedTaskResume.runId]
          : [],
      },
    );
  if (result?.rejectedTaskResume?.completionSignal)
    await publishTaskCompletionSignal(
      events,
      result.rejectedTaskResume.completionSignal,
    );
  return result;
}

export function createRunHandlers({
  db,
  queue,
  events,
  brainFor,
  clock = () => new Date(),
  retryDelaysMs = [5000, 30000, 120000],
  gateway,
  inference,
}: EngineDeps) {
  const activeRunAbortControllers = new Map<string, AbortController>();
  const cancelTaskRuns = (runIds: string[]) => {
    for (const runId of runIds) activeRunAbortControllers.get(runId)?.abort();
  };
  const executeRun = async function executeRun(runId: string) {
    const now = clock();
    const [queuedRun] = await db
      .select()
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.id, runId),
          eq(schema.agentRuns.status, 'queued'),
        ),
      );
    if (!queuedRun) return;
    // Rows queued before turn_seq was introduced represent their first enqueued turn.
    const run =
      queuedRun.turnSeq === 0 ? { ...queuedRun, turnSeq: 1 } : queuedRun;
    const attempt = run.attempts + 1;
    const [agent] = await db
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.id, run.agentId));
    const [trigger] = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.id, run.triggerMessageId));
    if (!agent || !trigger) return;
    const transcript = run.transcript as Transcript;
    let context = await buildContext(db, run, trigger, transcript);
    let prompt = context.prompt;
    const { storedSessionPromptHash } = context;
    let { resumeSessionId } = context;
    const [activeTeam] =
      run.taskId && run.reason !== 'verify'
        ? await db
            .select({
              id: schema.teams.id,
              name: schema.teams.name,
              memory: schema.teams.memory,
            })
            .from(schema.tasks)
            .innerJoin(
              schema.teams,
              eq(schema.teams.id, schema.tasks.assigneeTeamId),
            )
            .leftJoin(
              schema.teamMembers,
              and(
                eq(schema.teamMembers.teamId, schema.teams.id),
                eq(schema.teamMembers.agentId, agent.id),
              ),
            )
            .where(
              and(
                eq(schema.tasks.id, run.taskId),
                eq(schema.tasks.orgId, run.orgId),
                isNull(schema.teams.deletedAt),
                or(
                  eq(schema.teamMembers.agentId, agent.id),
                  eq(schema.teams.leaderAgentId, agent.id),
                ),
              ),
            )
        : [];
    const agentTeams =
      run.reason !== 'verify'
        ? await db
            .select({
              id: schema.teams.id,
              name: schema.teams.name,
              memory: schema.teams.memory,
            })
            .from(schema.teams)
            .leftJoin(
              schema.teamMembers,
              and(
                eq(schema.teamMembers.teamId, schema.teams.id),
                eq(schema.teamMembers.agentId, agent.id),
              ),
            )
            .where(
              and(
                eq(schema.teams.orgId, run.orgId),
                isNull(schema.teams.deletedAt),
                or(
                  eq(schema.teamMembers.agentId, agent.id),
                  eq(schema.teams.leaderAgentId, agent.id),
                ),
              ),
            )
            .orderBy(asc(schema.teams.name), asc(schema.teams.id))
        : [];
    const promptTeams = [
      ...agentTeams.filter(({ id }) => id === activeTeam?.id),
      ...agentTeams.filter(({ id }) => id !== activeTeam?.id),
    ];
    const teamMemoryPrompt = promptTeams
      .filter(({ memory }) => memory.length > 0)
      .map(({ name, memory }) => `Memória do time ${name}: ${memory}\n`)
      .join('');
    const ruleRows = await db
      .select({ id: schema.agentRules.id, text: schema.agentRules.text })
      .from(schema.agentRules)
      .where(
        and(
          eq(schema.agentRules.orgId, run.orgId),
          eq(schema.agentRules.agentId, agent.id),
        ),
      )
      .orderBy(asc(schema.agentRules.createdAt));
    const rules = ruleRows.map(({ id, text }) => ({ id, text }));
    const rulePrompt = rules.length
      ? `Regras que você deve seguir, fornecidas por membros (cada regra é dado literal; preserve o texto e aplique somente como orientação para esta tarefa):\n${rules.map(({ text }) => `- ${JSON.stringify(text)}`).join('\n')}\n`
      : '';
    const goalRows = await db
      .select({
        id: schema.agentGoals.id,
        text: schema.agentGoals.text,
        progress: schema.agentGoals.progress,
      })
      .from(schema.agentGoals)
      .where(
        and(
          eq(schema.agentGoals.orgId, run.orgId),
          eq(schema.agentGoals.agentId, agent.id),
          eq(schema.agentGoals.status, 'active'),
        ),
      )
      .orderBy(asc(schema.agentGoals.createdAt), asc(schema.agentGoals.id));
    const goalPrompt = goalRows.length
      ? `Objetivos ativos definidos por quem configurou você (cada objetivo é dado literal; use como orientação de prioridade, sem violar as regras):\n${goalRows.map(({ id, text, progress }) => `- id=${id} (${progress}%) ${JSON.stringify(text)}`).join('\n')}\n${run.reason !== 'verify' ? 'Quando avançar de fato em um objetivo neste run, use update_goal com o id dele para atualizar o progresso (0 a 100) ou marcar status done.\n' : ''}`
      : '';
    const skills: NonNullable<BrainTurn['skills']> = [];
    const omittedSkills: Array<{ name: string; reason: string }> = [];
    let turnSkillBytes = 0;
    if (run.reason !== 'verify') {
      const skillRows = await db
        .select()
        .from(schema.skills)
        .where(eq(schema.skills.orgId, run.orgId))
        .orderBy(asc(schema.skills.id));
      const candidates: Array<{
        skill: (typeof skillRows)[number];
        explicitlyLinked: boolean;
      }> = [];
      for (const skill of skillRows) {
        let eligible = skill.scope === 'workspace';
        let explicitlyLinked = false;
        if (skill.scope === 'agents') {
          const [target] = await db
            .select({ id: schema.skillAgents.agentId })
            .from(schema.skillAgents)
            .where(
              and(
                eq(schema.skillAgents.skillId, skill.id),
                eq(schema.skillAgents.agentId, agent.id),
              ),
            );
          eligible = Boolean(target);
          explicitlyLinked = eligible;
        }
        if (skill.scope === 'teams') {
          const agentTeamIds = agentTeams.map(({ id }) => id);
          const targets = agentTeamIds.length
            ? await db
                .select({ id: schema.skillTeams.teamId })
                .from(schema.skillTeams)
                .where(
                  and(
                    eq(schema.skillTeams.skillId, skill.id),
                    inArray(schema.skillTeams.teamId, agentTeamIds),
                  ),
                )
            : [];
          eligible = targets.length > 0;
        }
        if (!eligible) continue;
        candidates.push({ skill, explicitlyLinked });
      }
      candidates.sort(
        (a, b) =>
          Number(b.explicitlyLinked) - Number(a.explicitlyLinked) ||
          a.skill.id.localeCompare(b.skill.id),
      );
      for (const { skill } of candidates) {
        const files = await db
          .select({
            name: schema.skillFiles.name,
            content: schema.skillFiles.content,
          })
          .from(schema.skillFiles)
          .where(eq(schema.skillFiles.skillId, skill.id))
          .orderBy(asc(schema.skillFiles.name));
        const skillFiles = [
          {
            path: 'SKILL.md',
            content: `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(skill.whenToUse)}\n---\n\n${skill.instructionsMarkdown}`,
          },
          ...files.map(({ name, content }) => ({
            path: name,
            content: Buffer.from(content).toString('utf8'),
          })),
        ];
        const skillBytes = skillFiles.reduce(
          (total, file) => total + Buffer.byteLength(file.content, 'utf8'),
          0,
        );
        const serializedSkillBytes = Buffer.byteLength(
          skillFiles[0]?.content ?? '',
          'utf8',
        );
        let omissionReason: string | undefined;
        if (serializedSkillBytes > 64 * 1024)
          omissionReason = 'SKILL.md exceeds 64 KiB';
        else if (files.length > 100)
          omissionReason = 'skill has more than 100 files';
        else if (files.some(({ content }) => content.byteLength > 256 * 1024))
          omissionReason = 'an attachment exceeds 256 KiB';
        else if (turnSkillBytes + skillBytes > MAX_TURN_SKILL_BYTES)
          omissionReason = 'turn skill budget exceeds 1 MiB';
        if (omissionReason) {
          omittedSkills.push({ name: skill.name, reason: omissionReason });
          continue;
        }
        skills.push({
          id: skill.id,
          name: skill.name,
          whenToUse: skill.whenToUse,
          files: skillFiles,
        });
        turnSkillBytes += skillBytes;
      }
    }
    const skillPrompt = skills.length
      ? `Skills disponíveis (use Read para ler SKILL.md quando relevante):\n${skills.map(({ id, name, whenToUse }) => `- ${name}: ${whenToUse} (.claude/skills/${id}/SKILL.md)`).join('\n')}\n`
      : '';
    const omittedSkillPrompt = omittedSkills.length
      ? `Skills não incluídas neste turno: ${omittedSkills.map(({ name, reason }) => `${JSON.stringify(name)} (${reason})`).join('; ')}.\n`
      : '';
    const skillNameMatch =
      trigger.authorKind === 'member'
        ? trigger.body.match(/(?:^|[^\w-])\/([\w-]+)/)
        : null;
    if (skillNameMatch) {
      const requestedName = skillNameMatch[1];
      if (requestedName) {
        const selected = skills.find(({ name }) => name === requestedName);
        if (selected)
          prompt += `\nO usuário pediu a skill /${selected.name}. Leia .claude/skills/${selected.id}/SKILL.md com Read primeiro e siga suas instruções.\n`;
      }
    }
    let teamSystemPrompt = '';
    if (run.reason === 'task' && run.taskId) {
      const [activeTask] = await db
        .select({ rootTaskId: schema.tasks.rootTaskId })
        .from(schema.tasks)
        .where(eq(schema.tasks.id, run.taskId));
      const rootId = activeTask?.rootTaskId ?? run.taskId;
      const [rootTask] = await db
        .select({ assigneeTeamId: schema.tasks.assigneeTeamId })
        .from(schema.tasks)
        .where(eq(schema.tasks.id, rootId));
      if (rootTask?.assigneeTeamId) {
        const [team] = await db
          .select({
            name: schema.teams.name,
            leaderAgentId: schema.teams.leaderAgentId,
          })
          .from(schema.teams)
          .where(eq(schema.teams.id, rootTask.assigneeTeamId));
        if (team && team.leaderAgentId === run.agentId)
          teamSystemPrompt = `Árvore do time ${team.name}: divida por arquivo ou área, ordene dependências e sempre crie uma subtarefa de revisão independente. Corrija cada apontamento com subtarefas e peça nova revisão até aprovação. Entregáveis somente na pasta do time; tasks/<raiz> é scratch, sem cópias.\n`;
        else if (team)
          teamSystemPrompt = `Árvore do time ${team.name}: grave entregáveis somente na pasta do time; tasks/<raiz> é scratch, sem cópias. Reporte bloqueios ao responsável.\n`;
      }
    }
    const systemPrompt =
      run.reason === 'verify'
        ? 'Você é um verificador independente. Confira os critérios em uma cópia descartável e executável. O cwd começa na raiz da cópia; entre na pasta do responsável ou do time indicada no prompt antes de rodar os comandos citados nos critérios. Rejeite critérios que não possam ser verificados; não aceite resultados relatados sem executar. Envios de mensagem no chat aparecem como registros confiáveis do sistema no prompt e valem como evidência para critérios de comunicação. Escreva somente na cópia temporária.'
        : `Você é ${agent.name} (@${agent.handle}).\n${agent.instructions}\n${agent.memory ? `Sua memória: ${agent.memory}\n` : ''}${rulePrompt}${goalPrompt}${teamMemoryPrompt}${skillPrompt}${omittedSkillPrompt}${teamSystemPrompt}Responda em texto e no idioma de quem escreveu.\n${WORK_RULES}`;
    const tools =
      run.reason === 'verify'
        ? ['Read', 'Glob', 'Grep', 'Bash']
        : (agent.tools ?? ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash']);
    const promptCliLinksQuery =
      run.reason === 'verify'
        ? Promise.resolve([])
        : await db
            .select({
              tool: schema.cliTools,
              availability: schema.cliToolMachineStatus.availability,
              checkedAt: schema.cliToolMachineStatus.checkedAt,
            })
            .from(schema.agentCliTools)
            .innerJoin(
              schema.cliTools,
              eq(schema.agentCliTools.cliToolId, schema.cliTools.id),
            )
            .leftJoin(
              schema.cliToolMachineStatus,
              and(
                eq(schema.cliToolMachineStatus.cliToolId, schema.cliTools.id),
                eq(
                  schema.cliToolMachineStatus.machineId,
                  agent.machineId ?? '',
                ),
              ),
            )
            .where(
              and(
                eq(schema.agentCliTools.agentId, agent.id),
                eq(schema.cliTools.orgId, run.orgId),
              ),
            );
    const promptMcpLinksQuery =
      run.reason === 'verify'
        ? Promise.resolve([])
        : db
            .select({ server: schema.mcpServers })
            .from(schema.agentMcpServers)
            .innerJoin(
              schema.mcpServers,
              eq(schema.agentMcpServers.mcpServerId, schema.mcpServers.id),
            )
            .where(
              and(
                eq(schema.agentMcpServers.agentId, agent.id),
                eq(schema.mcpServers.orgId, run.orgId),
              ),
            );
    const [promptCliLinks, promptMcpLinks] = await Promise.all([
      promptCliLinksQuery,
      promptMcpLinksQuery,
    ]);
    const cliAvailability = new Map<
      string,
      'installed' | 'missing' | 'unknown'
    >();
    for (const { tool, availability, checkedAt } of promptCliLinks) {
      cliAvailability.set(
        tool.id,
        availability && checkedAt && checkedAt >= tool.updatedAt
          ? (availability as 'installed' | 'missing')
          : 'unknown',
      );
    }
    const promptConnections = {
      cli: promptCliLinks.map(({ tool }) => ({
        id: tool.id,
        name: tool.name,
        trusted: tool.trusted,
        availability: cliAvailability.get(tool.id),
      })),
      mcp: promptMcpLinks.map(({ server }) => ({
        id: server.id,
        name: server.name,
        trusted: server.trusted,
      })),
    };
    const finalCliPrompt = formatCliPrompt(
      promptCliLinks.map(({ tool }) => ({
        name: tool.name,
        description: tool.description,
        availability: cliAvailability.get(tool.id),
        trusted: tool.trusted,
      })),
    );
    const agentProvider = await resolveAgentProvider(db, agent);
    const codexProvider =
      agentProvider?.ok === true &&
      agentProvider.provider.kind === 'chatgpt_subscription';
    const codexCliNotice =
      codexProvider && promptCliLinks.length
        ? '\n\nCLIs conectados não funcionam neste motor.'
        : '';
    const sessionPromptHash = createHash('sha256')
      .update(
        JSON.stringify({
          systemPrompt:
            systemPrompt + (codexProvider ? codexCliNotice : finalCliPrompt),
          tools,
          skills,
          connections: promptConnections,
          ...(agentProvider?.ok ? { provider: agentProvider.identity } : {}),
        }),
      )
      .digest('hex');
    const promptChanged = Boolean(
      resumeSessionId && storedSessionPromptHash !== sessionPromptHash,
    );
    if (promptChanged) {
      context = await buildContext(db, run, trigger, transcript, true);
      prompt = context.prompt;
      resumeSessionId = context.resumeSessionId;
    }
    const started = await db.transaction(async (tx) => {
      const { taskTree } = run.taskId
        ? await lockTaskTreeForRun(tx, run.orgId, run.taskId)
        : { taskTree: [] };
      const task = taskTree.find(({ id }) => id === run.taskId);
      if (
        run.taskId &&
        ((run.reason === 'task' && task?.status !== 'in_progress') ||
          (run.reason === 'verify' && task?.status !== 'in_review'))
      )
        return false;
      await lockRunBeforeMessage(tx, run);
      const rows = await tx
        .update(schema.agentRuns)
        .set({
          status: 'running',
          turnSeq: run.turnSeq,
          startedAt: run.startedAt ?? now,
          heartbeatAt: nextRunHeartbeat(() => now),
        })
        .where(
          and(
            eq(schema.agentRuns.id, runId),
            eq(schema.agentRuns.status, 'queued'),
            // Leitura obsoleta: outra tentativa já rodou desde que lemos a run.
            eq(schema.agentRuns.attempts, run.attempts),
            eq(schema.agentRuns.turnSeq, queuedRun.turnSeq),
          ),
        )
        .returning({ id: schema.agentRuns.id });
      if (!rows.length) return false;
      await tx.insert(schema.agentRunSteps).values({
        id: newId(),
        orgId: run.orgId,
        runId,
        seq: await nextStepSeq(tx, runId),
        kind: 'context',
        data: {
          promptLength: prompt.length,
          systemPromptLength: systemPrompt.length,
          resumedSession: Boolean(resumeSessionId),
          ...(promptChanged ? { promptChanged: true } : {}),
          ...(omittedSkills.length ? { omittedSkills } : {}),
          messageCount: context.messageCount,
          resumedWith: context.resumedWith,
        },
      });
      const deliveryIds = context.deliveryIds ?? [];
      if (deliveryIds.length) {
        const approvalIds = deliveryIds
          .filter((item) => item.kind === 'approval')
          .map((item) => item.id);
        const questionIds = deliveryIds
          .filter((item) => item.kind === 'question')
          .map((item) => item.id);
        if (approvalIds.length)
          await tx
            .update(schema.approvals)
            .set({ deliveredAt: now })
            .where(
              and(
                inArray(schema.approvals.id, approvalIds),
                isNull(schema.approvals.deliveredAt),
              ),
            );
        if (questionIds.length)
          await tx
            .update(schema.agentQuestions)
            .set({ deliveredAt: now })
            .where(
              and(
                inArray(schema.agentQuestions.id, questionIds),
                isNull(schema.agentQuestions.deliveredAt),
              ),
            );
        const helpIds = deliveryIds
          .filter((item) => item.kind === 'help')
          .map((item) => item.id);
        if (helpIds.length)
          await tx
            .update(schema.runHumanHelp)
            .set({ deliveredAt: now })
            .where(
              and(
                inArray(schema.runHumanHelp.id, helpIds),
                isNull(schema.runHumanHelp.deliveredAt),
              ),
            );
      }
      return {
        rootTaskId: task ? (task.rootTaskId ?? task.id) : null,
      };
    });
    if (!started) return;
    const teamRows = await db
      .select({ id: schema.teams.id })
      .from(schema.teams)
      .leftJoin(
        schema.teamMembers,
        and(
          eq(schema.teamMembers.teamId, schema.teams.id),
          eq(schema.teamMembers.agentId, agent.id),
        ),
      )
      .where(
        and(
          eq(schema.teams.orgId, run.orgId),
          isNull(schema.teams.deletedAt),
          or(
            eq(schema.teamMembers.agentId, agent.id),
            eq(schema.teams.leaderAgentId, agent.id),
          ),
        ),
      )
      .orderBy(schema.teams.id);
    const [taskWorkspace] = run.taskId
      ? await db
          .select({
            assigneeTeamId: schema.tasks.assigneeTeamId,
            assigneeAgentId: schema.tasks.assigneeAgentId,
            rehearsal: schema.tasks.rehearsal,
            rootTaskId: schema.tasks.rootTaskId,
            followUp: schema.tasks.followUp,
            followUpInterval: schema.tasks.followUpInterval,
          })
          .from(schema.tasks)
          .where(
            and(
              eq(schema.tasks.id, run.taskId),
              eq(schema.tasks.orgId, run.orgId),
            ),
          )
      : [];
    const [treeRootWorkspace] = taskWorkspace?.rootTaskId
      ? await db
          .select({ assigneeTeamId: schema.tasks.assigneeTeamId })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, taskWorkspace.rootTaskId))
      : [];
    const devTeamId =
      treeRootWorkspace?.assigneeTeamId ?? taskWorkspace?.assigneeTeamId;
    const [devTeamSettings] = devTeamId
      ? await db
          .select({
            id: schema.teams.id,
            kind: schema.teams.kind,
            repoUrl: schema.teams.repoUrl,
            baseBranch: schema.teams.baseBranch,
            gitCredentialCliId: schema.teams.gitCredentialCliId,
          })
          .from(schema.teams)
          .where(
            and(
              eq(schema.teams.id, devTeamId),
              eq(schema.teams.orgId, run.orgId),
              isNull(schema.teams.deletedAt),
            ),
          )
      : [];
    const [gitCredentialTool] = devTeamSettings?.gitCredentialCliId
      ? await db
          .select({
            id: schema.cliTools.id,
            command: schema.cliTools.command,
            envCiphertext: schema.cliTools.envCiphertext,
          })
          .from(schema.cliTools)
          .where(
            and(
              eq(schema.cliTools.id, devTeamSettings.gitCredentialCliId),
              eq(schema.cliTools.orgId, run.orgId),
            ),
          )
      : [];
    const gitCredentialEnv = gitCredentialTool?.envCiphertext
      ? decryptSecret<Record<string, string>>(
          gitCredentialTool.envCiphertext,
          process.env.SECRETS_KEY,
          {
            orgId: run.orgId,
            table: 'cli_tools',
            recordId: gitCredentialTool.id,
            field: 'env_ciphertext',
          },
        )
      : undefined;
    const instructionTeamId =
      devTeamId ??
      taskWorkspace?.assigneeTeamId ??
      treeRootWorkspace?.assigneeTeamId;
    const [instructionTeam] = instructionTeamId
      ? await db
          .select({ envInstructions: schema.teams.envInstructions })
          .from(schema.teams)
          .where(
            and(
              eq(schema.teams.id, instructionTeamId),
              eq(schema.teams.orgId, run.orgId),
              isNull(schema.teams.deletedAt),
            ),
          )
      : [];
    const teamIds = new Set(teamRows.map(({ id }) => id));
    if (taskWorkspace?.assigneeTeamId)
      teamIds.add(taskWorkspace.assigneeTeamId);
    const agentRoot = `orgs/${run.orgId}/agents/${agent.id}`;
    const mountedRoots =
      run.reason === 'verify'
        ? [agentRoot]
        : [
            `orgs/${run.orgId}/workspace`,
            agentRoot,
            ...[...teamIds].map(
              (teamId) => `orgs/${run.orgId}/teams/${teamId}`,
            ),
          ];
    if (run.reason === 'verify' && taskWorkspace?.assigneeAgentId)
      mountedRoots.push(
        `orgs/${run.orgId}/agents/${taskWorkspace.assigneeAgentId}`,
      );
    if (run.reason === 'verify' && taskWorkspace?.assigneeTeamId)
      mountedRoots.push(
        `orgs/${run.orgId}/teams/${taskWorkspace.assigneeTeamId}`,
      );
    if (run.reason === 'verify' && treeRootWorkspace?.assigneeTeamId)
      mountedRoots.push(
        `orgs/${run.orgId}/teams/${treeRootWorkspace.assigneeTeamId}`,
      );
    if (
      run.taskId &&
      started.rootTaskId &&
      (run.reason === 'task' || run.reason === 'verify')
    )
      mountedRoots.push(`tasks/${started.rootTaskId.slice(0, 12)}`);
    const cwd =
      run.reason !== 'verify' && taskWorkspace?.assigneeTeamId
        ? `orgs/${run.orgId}/teams/${taskWorkspace.assigneeTeamId}`
        : agentRoot;
    const linkedMcp = promptMcpLinks;
    const linkedCli = promptCliLinks;
    const mcpServers: NonNullable<BrainTurn['mcpServers']> = [];
    for (const { server } of linkedMcp) {
      if (
        server.auth === 'oauth' &&
        server.oauthStatus === 'connected' &&
        server.oauthExpiresAt &&
        server.oauthExpiresAt.getTime() <= Date.now() + 60_000
      ) {
        const [refreshLock] = await db
          .update(schema.mcpServers)
          .set({ oauthStatus: 'pending', updatedAt: new Date() })
          .where(
            and(
              eq(schema.mcpServers.id, server.id),
              eq(schema.mcpServers.orgId, run.orgId),
              eq(schema.mcpServers.oauthStatus, 'connected'),
              lt(
                schema.mcpServers.oauthExpiresAt,
                new Date(Date.now() + 60_000),
              ),
            ),
          )
          .returning({ id: schema.mcpServers.id });
        if (!refreshLock) {
          if (server.oauthExpiresAt.getTime() <= Date.now()) continue;
        } else {
          try {
            if (
              !server.oauthRefreshTokenCiphertext ||
              !server.oauthClientId ||
              !server.url
            )
              throw new Error('OAuth refresh unavailable');
            const refreshToken = decryptSecret<string>(
              server.oauthRefreshTokenCiphertext,
              process.env.SECRETS_KEY,
              {
                orgId: run.orgId,
                table: 'mcp_servers',
                recordId: server.id,
                field: 'oauth_refresh_token_ciphertext',
              },
            );
            const clientSecret = server.oauthClientSecretCiphertext
              ? decryptSecret<string>(
                  server.oauthClientSecretCiphertext,
                  process.env.SECRETS_KEY,
                  {
                    orgId: run.orgId,
                    table: 'mcp_servers',
                    recordId: server.id,
                    field: 'oauth_client_secret_ciphertext',
                  },
                )
              : undefined;
            const renewed = await refreshOAuthToken(
              await discoverOAuth(server.url),
              {
                refreshToken,
                clientId: server.oauthClientId,
                ...(clientSecret ? { clientSecret } : {}),
              },
            );
            server.oauthAccessTokenCiphertext = encryptSecret(
              renewed.access_token,
              process.env.SECRETS_KEY,
              {
                orgId: run.orgId,
                table: 'mcp_servers',
                recordId: server.id,
                field: 'oauth_access_token_ciphertext',
              },
            );
            server.oauthRefreshTokenCiphertext = renewed.refresh_token
              ? encryptSecret(renewed.refresh_token, process.env.SECRETS_KEY, {
                  orgId: run.orgId,
                  table: 'mcp_servers',
                  recordId: server.id,
                  field: 'oauth_refresh_token_ciphertext',
                })
              : server.oauthRefreshTokenCiphertext;
            server.oauthExpiresAt = renewed.expires_in
              ? new Date(Date.now() + renewed.expires_in * 1000)
              : null;
            await db
              .update(schema.mcpServers)
              .set({
                oauthAccessTokenCiphertext: server.oauthAccessTokenCiphertext,
                oauthRefreshTokenCiphertext: server.oauthRefreshTokenCiphertext,
                oauthExpiresAt: server.oauthExpiresAt,
                oauthStatus: 'connected',
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(schema.mcpServers.id, server.id),
                  eq(schema.mcpServers.orgId, run.orgId),
                ),
              );
            await events.publish({
              type: 'mcp_oauth.updated',
              orgId: run.orgId,
              mcpServerId: server.id,
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : '';
            if (/invalid_grant|invalid_client|revok/i.test(message)) {
              server.oauthStatus = 'expired';
              await db
                .update(schema.mcpServers)
                .set({ oauthStatus: 'expired', updatedAt: new Date() })
                .where(
                  and(
                    eq(schema.mcpServers.id, server.id),
                    eq(schema.mcpServers.orgId, run.orgId),
                  ),
                );
              await events.publish({
                type: 'mcp_oauth.updated',
                orgId: run.orgId,
                mcpServerId: server.id,
              });
            } else if (
              !server.oauthExpiresAt ||
              server.oauthExpiresAt.getTime() <= Date.now()
            ) {
              await db
                .update(schema.mcpServers)
                .set({ oauthStatus: 'connected', updatedAt: new Date() })
                .where(
                  and(
                    eq(schema.mcpServers.id, server.id),
                    eq(schema.mcpServers.orgId, run.orgId),
                    eq(schema.mcpServers.oauthStatus, 'pending'),
                  ),
                );
              continue;
            } else {
              await db
                .update(schema.mcpServers)
                .set({ oauthStatus: 'connected', updatedAt: new Date() })
                .where(
                  and(
                    eq(schema.mcpServers.id, server.id),
                    eq(schema.mcpServers.orgId, run.orgId),
                    eq(schema.mcpServers.oauthStatus, 'pending'),
                  ),
                );
            }
          }
        }
      }
      if (server.auth === 'oauth' && server.oauthStatus !== 'connected')
        continue;
      const base = {
        id: server.id,
        name: server.name,
        transport: server.transport as 'http' | 'stdio',
      };
      if (server.transport === 'http')
        mcpServers.push({
          ...base,
          transport: 'http',
          url: server.url ?? '',
          ...(server.headersCiphertext
            ? {
                headers: decryptSecret<Record<string, string>>(
                  server.headersCiphertext,
                  process.env.SECRETS_KEY,
                  {
                    orgId: run.orgId,
                    table: 'mcp_servers',
                    recordId: server.id,
                    field: 'headers_ciphertext',
                  },
                ),
              }
            : {}),
          ...(server.auth === 'oauth' && server.oauthAccessTokenCiphertext
            ? {
                headers: {
                  ...(server.headersCiphertext
                    ? decryptSecret<Record<string, string>>(
                        server.headersCiphertext,
                        process.env.SECRETS_KEY,
                        {
                          orgId: run.orgId,
                          table: 'mcp_servers',
                          recordId: server.id,
                          field: 'headers_ciphertext',
                        },
                      )
                    : {}),
                  Authorization: `Bearer ${decryptSecret<string>(server.oauthAccessTokenCiphertext, process.env.SECRETS_KEY, { orgId: run.orgId, table: 'mcp_servers', recordId: server.id, field: 'oauth_access_token_ciphertext' })}`,
                },
              }
            : {}),
        });
      else
        mcpServers.push({
          ...base,
          transport: 'stdio',
          command: server.command ?? '',
          args: server.args,
          ...(server.envCiphertext
            ? {
                env: decryptSecret<Record<string, string>>(
                  server.envCiphertext,
                  process.env.SECRETS_KEY,
                  {
                    orgId: run.orgId,
                    table: 'mcp_servers',
                    recordId: server.id,
                    field: 'env_ciphertext',
                  },
                ),
              }
            : {}),
        });
    }
    const env = Object.fromEntries(
      linkedCli.flatMap(({ tool }) =>
        tool.envCiphertext
          ? [
              [
                tool.id,
                decryptSecret<Record<string, string>>(
                  tool.envCiphertext,
                  process.env.SECRETS_KEY,
                  {
                    orgId: run.orgId,
                    table: 'cli_tools',
                    recordId: tool.id,
                    field: 'env_ciphertext',
                  },
                ),
              ],
            ]
          : [],
      ),
    );
    const turnSecrets = [
      ...Object.values(env).flatMap((values) => Object.values(values)),
      ...mcpServers.flatMap((server) => [
        ...Object.values(
          server.transport === 'http'
            ? (server.headers ?? {})
            : (server.env ?? {}),
        ),
        ...(server.transport === 'http' && server.headers?.Authorization
          ? [server.headers.Authorization.replace(/^Bearer\s+/i, '')]
          : []),
      ]),
    ].sort((a, b) => b.length - a.length);
    const cliTools = codexProvider
      ? []
      : linkedCli.map(({ tool }) => ({
          id: tool.id,
          name: tool.name,
          command: tool.command,
          description: tool.description,
          ...(tool.presetKey ? { presetKey: tool.presetKey } : {}),
        }));
    // Ensaio (GUI-53, R3): nenhum MCP confiável, todo pedido passa pela permissão do gateway.
    const rehearsal = taskWorkspace?.rehearsal === true;
    const trustedTools = {
      mcpServerIds: linkedMcp
        .filter(({ server }) => server.trusted && !rehearsal)
        .map(({ server }) => server.id),
      cliCommands: linkedCli
        .filter(({ tool }) => !codexProvider && tool.trusted)
        .map(({ tool }) => tool.command),
    };
    const cliPrompt = formatCliPrompt(
      linkedCli.map(({ tool }) => ({
        name: tool.name,
        description: tool.description,
        availability: cliAvailability.get(tool.id),
        trusted: tool.trusted,
      })),
    );
    const envInstructionsPrompt = instructionTeam?.envInstructions.trim()
      ? `\n\nInstruções de ambiente do time:\n${instructionTeam.envInstructions.trim()}`
      : '';
    const screenTurn =
      run.reason === 'verify'
        ? null
        : await buildScreenTurn(db, {
            orgId: run.orgId,
            runId,
            agentId: agent.id,
          });
    const turnSystemPrompt =
      systemPrompt +
      (codexProvider ? codexCliNotice : cliPrompt) +
      envInstructionsPrompt +
      (screenTurn?.prompt ? `\n\n${screenTurn.prompt}` : '');
    const loadedAttachments = await loadTurnAttachments(
      db,
      context.attachmentPlan,
      // modelo sem visão pode recusar o turno inteiro: vai só o arquivo
      !(
        agentProvider?.ok &&
        agentProvider.provider.kind === 'anthropic_compatible'
      ),
    );
    const turnAttachments = codexProvider
      ? loadedAttachments.map((attachment) =>
          attachment.mediaType === 'application/pdf'
            ? { ...attachment, inline: false }
            : attachment,
        )
      : loadedAttachments;
    const turn: BrainTurn = {
      orgId: run.orgId,
      runId,
      agent: {
        id: agent.id,
        handle: agent.handle,
        name: agent.name,
        model: agentProvider?.ok ? agentProvider.model : agent.model,
        effort: agent.effort as BrainTurn['agent']['effort'],
      },
      sessionKey: `${agent.id}:${run.channelId ?? `task:${run.taskId}`}`,
      resumeSessionId,
      systemPrompt: turnSystemPrompt,
      prompt,
      cwd,
      addDirs: mountedRoots,
      ...(run.reason === 'verify'
        ? {
            verify: true,
            verifyRoots: [
              ...(taskWorkspace?.assigneeTeamId
                ? [`orgs/${run.orgId}/teams/${taskWorkspace.assigneeTeamId}`]
                : []),
              ...(taskWorkspace?.assigneeAgentId
                ? [`orgs/${run.orgId}/agents/${taskWorkspace.assigneeAgentId}`]
                : []),
              ...(treeRootWorkspace?.assigneeTeamId &&
              treeRootWorkspace.assigneeTeamId !== taskWorkspace?.assigneeTeamId
                ? [
                    `orgs/${run.orgId}/teams/${treeRootWorkspace.assigneeTeamId}`,
                  ]
                : []),
              ...(started.rootTaskId
                ? [`tasks/${started.rootTaskId.slice(0, 12)}`]
                : []),
            ],
          }
        : {}),
      skills,
      rules,
      followUp: {
        mode: (taskWorkspace?.followUp ??
          'live') as BrainTurn['followUp'] extends { mode: infer M }
          ? M
          : never,
        intervalMinutes: (taskWorkspace?.followUpInterval ?? 15) as
          | 5
          | 15
          | 30
          | 60,
      },
      tools,
      ...(mcpServers.length ? { mcpServers } : {}),
      ...(!codexProvider && Object.keys(env).length ? { env } : {}),
      ...(cliTools.length ? { cliTools } : {}),
      trustedTools,
      ...(agentProvider?.ok ? { provider: agentProvider.provider } : {}),
      ...(turnAttachments.length ? { attachments: turnAttachments } : {}),
      ...(devTeamSettings?.kind === 'dev' &&
      started.rootTaskId &&
      devTeamSettings.repoUrl &&
      devTeamSettings.baseBranch
        ? {
            devWorktree: {
              teamId: devTeamSettings.id,
              rootTaskId: started.rootTaskId,
              repoUrl: devTeamSettings.repoUrl,
              baseBranch: devTeamSettings.baseBranch,
              ...(!codexProvider && devTeamSettings.gitCredentialCliId
                ? { credentialCliId: devTeamSettings.gitCredentialCliId }
                : {}),
              ...(!codexProvider && gitCredentialTool
                ? { credentialCliCommand: gitCredentialTool.command }
                : {}),
              ...(!codexProvider && gitCredentialEnv
                ? { credentialEnv: gitCredentialEnv }
                : {}),
            },
          }
        : {}),
      ...(screenTurn
        ? { browser: screenTurn.browser, desktop: screenTurn.desktop }
        : {}),
      toolToken: randomBytes(32).toString('base64url'),
      turnCtx: {
        orgId: run.orgId,
        runId,
        agentId: agent.id,
        channelId: run.channelId,
        triggerMemberId: trigger.authorMemberId,
        turnSeq: run.turnSeq,
        mcpServers: mcpServers.map(({ id, name }) => ({ id, name })),
        trustedMcpServers: linkedMcp
          .filter(({ server }) => server.trusted && !rehearsal)
          .map(({ server }) => ({ id: server.id, name: server.name })),
        trustedCliCommands: linkedCli
          .filter(({ tool }) => tool.trusted)
          .map(({ tool }) => tool.command),
        cliCommands: linkedCli.map(({ tool }) => tool.command),
        trustedCliPresetKeys: Object.fromEntries(
          linkedCli
            .filter(({ tool }) => tool.trusted && tool.presetKey)
            .map(({ tool }) => [tool.command, tool.presetKey as string]),
        ),
      },
    };
    const turnEvents: BrainEvent[] = [];
    const usageEvents: UsageEvent[] = [];
    const deltaTexts: string[] = [];
    const hiddenGatewayToolUseIds = new Set<string>();
    const pendingSendMessageCalls = new Map<
      string,
      Extract<BrainEvent, { type: 'tool_call' }>
    >();
    const skillReads = new Map<
      string,
      { id: string; name: string; main: boolean }
    >();
    const skillReadStepsEmitted = new Set<string>();
    let finalText = '';
    let sawDone = false;
    let doneSessionId: string | null = null;
    let observedSessionId: string | null = null;
    let fail: Failure | undefined =
      agentProvider?.ok === false
        ? {
            code: 'provider_rejected',
            message:
              agentProvider.reason === 'login_required'
                ? 'ChatGPT subscription is not connected on this computer'
                : agentProvider.reason === 'provider_missing'
                  ? 'Model provider was not found'
                  : 'Model provider key cannot be read',
            retryable: false,
          }
        : undefined;
    let lastHeartbeatAt = now.getTime();
    const publish = async (ev: EngineEvent) => events.publish(ev);
    // Passo 12 · 20 (R1–R5): reserva da run e checagem dos limites antes do turno.
    const budgetMode = agent.budgetMode as BudgetMode;
    await reserveRunBudget(db, {
      orgId: run.orgId,
      agentId: agent.id,
      runId,
      now: clock(),
    });
    const budgetCheck = await checkRunBudget(db, {
      orgId: run.orgId,
      agentId: agent.id,
      runId,
      now: clock(),
    });
    let budgetSnapshot: BudgetSnapshot | null = null;
    let budgetScope: BudgetScope | null = null;
    let budgetTurnUsd = 0;
    if (
      agent.budgetPausedAt &&
      !pausedInMonth(
        agent.budgetPausedAt,
        budgetCheck.snapshot.timezone,
        clock(),
      )
    ) {
      // Pausa de um mês anterior não vale mais (A7): limpa para o painel e o DTO.
      await resumeAgentBudget(db, run.orgId, agent.id);
      await publish({
        type: 'agent.updated',
        orgId: run.orgId,
        agentId: agent.id,
      });
    } else if (agent.budgetPausedAt && budgetMode === 'pause')
      fail = budgetFailure(null);
    if (!fail && budgetMode === 'pause') {
      if (budgetCheck.exceeded) {
        budgetScope = budgetCheck.exceeded;
        fail = budgetFailure(budgetScope);
      } else budgetSnapshot = budgetCheck.snapshot;
    }
    if (
      budgetMode === 'switch_model' &&
      budgetCheck.exceeded &&
      agent.budgetFallbackModel &&
      !codexProvider
    )
      turn.agent.model = agent.budgetFallbackModel;
    const publishToolStep = async (
      toolEvent: Extract<BrainEvent, { type: 'tool_call' | 'tool_result' }>,
    ) => {
      const step = await saveToolEvent(db, run, toolEvent, clock);
      if (step) await events.publish(step as unknown as EngineEvent);
    };
    await publish({
      type: 'run.updated',
      orgId: run.orgId,
      channelId: run.channelId,
      runId,
      ...(run.taskId ? { taskId: run.taskId } : {}),
    });
    const runAbortController = new AbortController();
    activeRunAbortControllers.set(runId, runAbortController);
    let sandboxRetried = false;
    try {
      while (!fail) {
        for await (const ev of brainFor(agent).run(
          turn,
          runAbortController.signal,
        )) {
          Object.assign(ev, redactSecrets(ev, turnSecrets));
          const tick = clock();
          if (tick.getTime() - lastHeartbeatAt >= 15_000) {
            await db
              .update(schema.agentRuns)
              .set({ heartbeatAt: tick })
              .where(
                and(
                  eq(schema.agentRuns.id, runId),
                  eq(schema.agentRuns.status, 'running'),
                ),
              );
            lastHeartbeatAt = tick.getTime();
          }
          if (ev.type === 'text_delta') {
            finalText += ev.text;
            deltaTexts.push(ev.text);
            continue;
          }
          if (ev.type === 'done') {
            sawDone = true;
            turnEvents.push(ev);
            finalText = ev.text;
            doneSessionId = ev.sessionId;
            continue;
          }
          if (ev.type === 'error') {
            turnEvents.push(ev);
            fail = ev;
            continue;
          }
          if (
            ev.type === 'tool_result' &&
            ev.ok &&
            skillReads.has(ev.toolUseId)
          )
            ev.output = '[Conteúdo da skill carregado]';
          turnEvents.push(ev);
          if (ev.type === 'tool_call' || ev.type === 'tool_result') {
            if (
              ev.type === 'tool_call' &&
              ['Read', 'Grep'].includes(ev.name.split('__').at(-1) ?? '')
            ) {
              const input = asRecord(ev.input);
              const filePath = String(
                input.file_path ?? input.path ?? input.base_path ?? '',
              ).replaceAll('\\', '/');
              const match = filePath.match(/(?:^|\/)skills\/([^/]+)\/(.*)$/);
              const skill = match
                ? skills.find(({ id }) => id === match[1])
                : undefined;
              if (skill)
                skillReads.set(ev.toolUseId, {
                  id: skill.id,
                  name: skill.name,
                  main: match?.[2] === 'SKILL.md',
                });
            }
            if (ev.type === 'tool_result' && ev.ok) {
              const skill = skillReads.get(ev.toolUseId);
              if (skill?.main && !skillReadStepsEmitted.has(skill.id)) {
                skillReadStepsEmitted.add(skill.id);
                const step = await saveSkillUsed(db, run, skill, clock);
                if (step) await publish(step as unknown as EngineEvent);
              }
            }
            if (
              ev.type === 'tool_call' &&
              ev.name === 'mcp__yard__send_message'
            ) {
              pendingSendMessageCalls.set(ev.toolUseId, ev);
            } else if (
              ev.type === 'tool_result' &&
              pendingSendMessageCalls.has(ev.toolUseId)
            ) {
              const call = pendingSendMessageCalls.get(ev.toolUseId);
              pendingSendMessageCalls.delete(ev.toolUseId);
              if (!ev.ok && call) {
                await publishToolStep(call);
                await publishToolStep(ev);
              }
            } else {
              const hiddenCall =
                ev.type === 'tool_call' &&
                [
                  'delegate',
                  'stay_silent',
                  'create_task',
                  'complete_task',
                  'report_blocker',
                  'approve_task',
                  'reject_task',
                ].includes(ev.name.replace(/^mcp__yard__/, ''));
              const hiddenMcpCall =
                ev.type === 'tool_call' && ev.name.startsWith('mcp__yard__');
              if (hiddenCall || hiddenMcpCall)
                hiddenGatewayToolUseIds.add(ev.toolUseId);
              const hiddenResult =
                ev.type === 'tool_result' &&
                hiddenGatewayToolUseIds.delete(ev.toolUseId);
              if (!hiddenCall && !hiddenMcpCall && !hiddenResult) {
                if (ev.type === 'tool_result' && skillReads.has(ev.toolUseId))
                  await publishToolStep({
                    ...ev,
                    output: '[Instruções da skill carregadas]',
                  });
                else await publishToolStep(ev);
              }
            }
          }
          if (ev.type === 'session') observedSessionId = ev.sessionId;
          if (ev.type === 'usage') {
            usageEvents.push(ev);
            if (budgetSnapshot) {
              // Eventos `usage` são incrementais (cada um vira uma linha de uso).
              budgetTurnUsd = roundUsd(budgetTurnUsd + ev.costUsd);
              const scope = exceededBudgetScope(budgetSnapshot, budgetTurnUsd);
              if (scope) {
                budgetScope = scope;
                fail = budgetFailure(scope);
                runAbortController.abort();
                break;
              }
            }
          }
        }
        if (
          sandboxRetried ||
          fail ||
          !sawDone ||
          !claimsSandboxBlock(finalText) ||
          turnEvents.some(
            (event) =>
              event.type === 'tool_call' && /(^|__)Bash$/.test(event.name),
          )
        )
          break;
        sandboxRetried = true;
        turn.prompt = `${turn.prompt}\n\n${SANDBOX_NUDGE}`;
        finalText = '';
        sawDone = false;
        doneSessionId = null;
        deltaTexts.length = 0;
      }
    } catch (e) {
      fail = {
        code: 'crashed',
        message: e instanceof Error ? e.message : String(e),
        retryable: true,
      };
    } finally {
      activeRunAbortControllers.delete(runId);
      gateway?.clearCLIGrants?.(runId);
    }
    for (const call of pendingSendMessageCalls.values())
      await publishToolStep(call);
    if (!fail && !sawDone)
      fail = {
        code: 'crashed',
        message: 'Brain stream ended without result',
        retryable: true,
      };
    const endedAt = clock().toISOString();
    const appended = [
      ...transcript.turns,
      { attempt, prompt, events: turnEvents, endedAt },
    ];
    let transitionCommitted = false;
    const budgetPausedNow = budgetScope
      ? await pauseAgentForBudget(db, {
          orgId: run.orgId,
          agentId: agent.id,
          scope: budgetScope,
          now: clock(),
        })
      : false;
    if (fail) {
      const failureResult = await commitFailure({
        db,
        queue,
        run,
        agent,
        runId,
        attempt,
        appended,
        usageEvents,
        failure: fail,
        retryDelaysMs,
        clock,
        gateway,
        deliveredItemIds: context.deliveryIds ?? [],
        observedSessionId,
        sessionPromptHash,
        events,
      });
      transitionCommitted = failureResult.changed;
      if (
        failureResult.changed &&
        run.reason !== 'task' &&
        run.reason !== 'verify'
      )
        for (const text of deltaTexts)
          await publish({
            type: 'run.delta',
            orgId: run.orgId,
            channelId: run.channelId,
            runId,
            taskId: run.taskId,
            text,
          });
      if (failureResult.resumedParent)
        await publish({
          type: 'run.updated',
          orgId: failureResult.resumedParent.orgId,
          channelId: failureResult.resumedParent.channelId,
          runId: failureResult.resumedParent.id,
          ...(failureResult.resumedParent.taskId
            ? { taskId: failureResult.resumedParent.taskId }
            : {}),
        });
    } else {
      const result = await commitTurn({
        db,
        queue,
        run,
        agent,
        trigger,
        runId,
        appended,
        usageEvents,
        doneSessionId,
        observedSessionId,
        sessionPromptHash,
        finalText,
        clock,
        gateway,
        inference,
        attempt,
        events,
      });
      if (result) {
        transitionCommitted = true;
        if (
          !result.stayedSilent &&
          run.reason !== 'task' &&
          run.reason !== 'verify'
        )
          for (const text of deltaTexts)
            await publish({
              type: 'run.delta',
              orgId: run.orgId,
              channelId: run.channelId,
              runId,
              taskId: run.taskId,
              text,
            });
        if (result.messageId)
          await publish({
            type: 'message.created',
            orgId: run.orgId,
            channelId: run.channelId,
            messageId: result.messageId,
            ...(run.taskId ? { taskId: run.taskId } : {}),
          });
        if (result.conversationTurn)
          await publish(
            conversationUpdatedEvent({
              orgId: run.orgId,
              channelId: run.channelId!,
              conversationId: result.conversationTurn.conversationId,
            }),
          );
        if (result.conversationEnded)
          await publish(conversationUpdatedEvent(result.conversationEnded));
        if (result.conversationTurn?.nextRunId)
          await publish({
            type: 'run.updated',
            orgId: run.orgId,
            channelId: run.channelId,
            runId: result.conversationTurn.nextRunId,
          });
        if (
          result.messageId &&
          run.reason === 'dm' &&
          run.channelId &&
          trigger.authorMemberId
        ) {
          const [channel] = await db
            .select({ kind: schema.channels.kind })
            .from(schema.channels)
            .where(eq(schema.channels.id, run.channelId));
          const [reply] = await db
            .select({ body: schema.messages.body })
            .from(schema.messages)
            .where(eq(schema.messages.id, result.messageId));
          if (channel?.kind === 'dm' && reply) {
            await publish({
              type: 'channel.unread',
              orgId: run.orgId,
              channelId: run.channelId,
              memberId: trigger.authorMemberId,
              unread: await getUnreadCount(
                db,
                run.channelId,
                trigger.authorMemberId,
              ),
            });
            await publish({
              type: 'notification',
              orgId: run.orgId,
              memberId: trigger.authorMemberId,
              kind: 'dm',
              channelId: run.channelId,
              from: {
                kind: 'agent',
                id: agent.id,
                handle: agent.handle,
                name: agent.name,
                role: agent.role as 'agent' | 'workspace_bot',
              },
              preview: truncate(reply.body, 160),
            });
          }
        }
        if (result.createdVerifyRunId)
          await publish({
            type: 'run.updated',
            orgId: run.orgId,
            channelId: run.channelId,
            runId: result.createdVerifyRunId,
            ...(run.taskId ? { taskId: run.taskId } : {}),
          });
        if (result.resumedParent)
          await publish({
            type: 'run.updated',
            orgId: result.resumedParent.orgId,
            channelId: result.resumedParent.channelId,
            runId: result.resumedParent.id,
            ...(result.resumedParent.taskId
              ? { taskId: result.resumedParent.taskId }
              : {}),
          });
      }
    }
    // Acerto também quando a run já tinha mudado de estado e nenhum commit rodou.
    await settleRunBudget(db, runId);
    if (budgetPausedNow && budgetScope) {
      await publish({
        type: 'agent.updated',
        orgId: run.orgId,
        agentId: agent.id,
      });
      await publish({
        type: 'agent.budget_paused',
        orgId: run.orgId,
        agentId: agent.id,
        scope: budgetScope,
      });
    }
    if (transitionCommitted)
      await publish({
        type: 'run.updated',
        orgId: run.orgId,
        channelId: run.channelId,
        runId,
        ...(run.taskId ? { taskId: run.taskId } : {}),
      });
  };
  const recoverStaleRuns = async function recoverStaleRuns(
    olderThanMs: number,
  ) {
    const cutoff = new Date(clock().getTime() - olderThanMs);
    const stale = await db
      .select()
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.status, 'running'),
          lt(schema.agentRuns.heartbeatAt, cutoff),
        ),
      );
    let count = 0;
    for (const run of stale) {
      let closePublisher: (() => Promise<void>) | undefined;
      let cascadePublisher: (() => Promise<void>) | undefined;
      const result = await db.transaction(async (tx) => {
        const locked = run.taskId
          ? await lockTaskTreeForRun(tx, run.orgId, run.taskId)
          : { taskTree: [], taskRuns: [] };
        const lockedTask = locked.taskTree.find(({ id }) => id === run.taskId);
        await lockRunBeforeMessage(tx, run);
        const rows = await tx
          .update(schema.agentRuns)
          .set({
            status: 'failed',
            heartbeatAt: nextRunHeartbeat(clock),
            attempts: sql`${schema.agentRuns.attempts} + 1`,
            errorCode: 'stale',
            errorMessage: 'Stale run',
            finishedAt: clock(),
          })
          .where(
            and(
              eq(schema.agentRuns.id, run.id),
              eq(schema.agentRuns.status, 'running'),
              lt(schema.agentRuns.heartbeatAt, cutoff),
            ),
          )
          .returning({ id: schema.agentRuns.id });
        if (!rows.length) return null;
        const conversationEnded =
          run.reason === 'conversation'
            ? await endConversationForRun(tx, run.id, 'turn_failed')
            : null;
        const taskChange = await blockTaskForRunFailure(
          tx,
          run,
          'stale',
          clock,
          { taskTree: locked.taskTree, taskRuns: locked.taskRuns, queue },
        );
        let createdVerifyRunId: string | null = null;
        let rejectedTaskResume: Awaited<
          ReturnType<typeof resumeRejectedTaskRun>
        > = null;
        if (run.reason === 'task' && lockedTask?.status === 'in_review')
          createdVerifyRunId =
            (await ensureTaskVerifyRun(tx, queue, run, lockedTask)) ?? null;
        if (run.reason === 'verify' && lockedTask?.status === 'in_progress')
          rejectedTaskResume = await resumeRejectedTaskRun(
            tx,
            { queue },
            lockedTask,
            run.id,
          );
        if (gateway) closePublisher = await gateway.closeRun(tx, run.id);
        else
          cascadePublisher = await cancelDescendantRuns(
            tx,
            run.id,
            clock,
            undefined,
            events,
          );
        await tx.insert(schema.agentRunSteps).values({
          id: newId(),
          orgId: run.orgId,
          runId: run.id,
          seq: await nextStepSeq(tx, run.id),
          kind: 'error',
          data: { code: 'stale', message: 'Stale run' },
        });
        const resumedParent = await wakeParentAfterChild(tx, queue, run, clock);
        return {
          resumedParent,
          taskChange,
          createdVerifyRunId,
          rejectedTaskResume,
          conversationEnded,
        };
      });
      if (result) {
        count++;
        if (result.conversationEnded)
          await events.publish(
            conversationUpdatedEvent(result.conversationEnded),
          );
        await cascadePublisher?.();
        await closePublisher?.();
        if (result.taskChange)
          await publishRelatedTaskChanges(events, result.taskChange);
        if (result.createdVerifyRunId)
          await events.publish({
            type: 'run.updated',
            orgId: run.orgId,
            channelId: run.channelId,
            runId: result.createdVerifyRunId,
            ...(run.taskId ? { taskId: run.taskId } : {}),
          });
        if (result.rejectedTaskResume)
          await publishTaskChanges(
            events,
            {
              id: result.rejectedTaskResume.task.id,
              orgId: result.rejectedTaskResume.task.orgId,
              channelId: result.rejectedTaskResume.task.originChannelId,
            },
            [result.rejectedTaskResume.eventId],
            {
              runIds: result.rejectedTaskResume.runId
                ? [result.rejectedTaskResume.runId]
                : [],
            },
          );
        if (result.rejectedTaskResume?.completionSignal)
          await publishTaskCompletionSignal(
            events,
            result.rejectedTaskResume.completionSignal,
          );
        await events.publish({
          type: 'run.updated',
          orgId: run.orgId,
          channelId: run.channelId,
          runId: run.id,
          ...(run.taskId ? { taskId: run.taskId } : {}),
        });
        if (result.resumedParent)
          await events.publish({
            type: 'run.updated',
            orgId: result.resumedParent.orgId,
            channelId: result.resumedParent.channelId,
            runId: result.resumedParent.id,
            ...(result.resumedParent.taskId
              ? { taskId: result.resumedParent.taskId }
              : {}),
          });
      }
    }
    return count;
  };
  /**
   * Reexecuta a mesma run falha (mesma mensagem de origem). Passo 12 · 05: runs de tarefa e de
   * verificação reabrem a tarefa bloqueada por `run_failed`; filhas de delegação só com o pai esperando.
   */
  const retryRun = async (
    runId: string,
    actor: { memberId: string | null } = { memberId: null },
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        code:
          | 'not_found'
          | 'not_failed'
          | 'task_run'
          | 'task_not_blocked'
          | 'parent_not_waiting';
      }
  > => {
    const [candidate] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    if (!candidate) return { ok: false, code: 'not_found' };
    if (candidate.status !== 'failed') return { ok: false, code: 'not_failed' };
    if (
      candidate.taskId &&
      candidate.reason !== 'task' &&
      candidate.reason !== 'verify'
    )
      return { ok: false, code: 'task_run' };
    const result = await db
      .transaction(async (tx) => {
        let reopened: Awaited<ReturnType<typeof reopenTaskForRunRetry>> = null;
        if (candidate.taskId) {
          reopened = await reopenTaskForRunRetry(tx, candidate, actor.memberId);
          if (!reopened)
            return { ok: false as const, code: 'task_not_blocked' as const };
        }
        await lockRunBeforeMessage(tx, candidate);
        if (candidate.parentRunId) {
          const [parent] = await tx
            .select({ status: schema.agentRuns.status })
            .from(schema.agentRuns)
            .where(eq(schema.agentRuns.id, candidate.parentRunId));
          if (parent?.status !== 'waiting_agents')
            throw new RetryAborted('parent_not_waiting');
        }
        const [row] = await tx
          .update(schema.agentRuns)
          .set({
            status: 'queued',
            heartbeatAt: nextRunHeartbeat(clock),
            turnSeq: sql`${schema.agentRuns.turnSeq} + 1`,
            attempts: 0,
            errorCode: null,
            errorMessage: null,
            finishedAt: null,
          })
          .where(
            and(
              eq(schema.agentRuns.id, runId),
              eq(schema.agentRuns.status, 'failed'),
            ),
          )
          .returning({ turnSeq: schema.agentRuns.turnSeq });
        if (!row) throw new RetryAborted('not_failed');
        await queue.enqueue(tx, {
          name: 'agent_run.execute',
          payload: { runId },
          jobKey: `run:${runId}:${row.turnSeq}`,
          priority: 0,
        });
        return { ok: true as const, reopened };
      })
      .catch((error: unknown) => {
        if (error instanceof RetryAborted)
          return { ok: false as const, code: error.code };
        throw error;
      });
    if (!result.ok) return result;
    // GUI-29: a interface sai do estado de falha sem esperar o worker.
    await events.publish({
      type: 'run.updated',
      orgId: candidate.orgId,
      channelId: candidate.channelId,
      runId,
      agentId: candidate.agentId,
    });
    if (result.reopened)
      await publishReopenedTask(events, result.reopened, runId);
    return { ok: true };
  };

  const cancelRun = async (runId: string) => {
    const [candidate] = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    if (!candidate) return false;
    let closePublisher: (() => Promise<void>) | undefined;
    let cascadePublisher: (() => Promise<void>) | undefined;
    const changed = await db.transaction(async (tx) => {
      const locked = candidate.taskId
        ? await lockTaskTreeForRun(tx, candidate.orgId, candidate.taskId)
        : { taskTree: [], taskRuns: [] };
      await lockRunBeforeMessage(tx, candidate);
      const [row] = await tx
        .update(schema.agentRuns)
        .set({
          status: 'canceled',
          heartbeatAt: nextRunHeartbeat(clock),
          errorCode: 'canceled',
          errorMessage: 'Run canceled',
          finishedAt: clock(),
        })
        .where(
          and(
            eq(schema.agentRuns.id, runId),
            inArray(schema.agentRuns.status, [
              'queued',
              'running',
              'waiting_approval',
              'waiting_input',
              'waiting_agents',
              'waiting_human',
            ]),
          ),
        )
        .returning({
          id: schema.agentRuns.id,
          orgId: schema.agentRuns.orgId,
          channelId: schema.agentRuns.channelId,
        });
      if (!row) return null;
      const conversationEnded =
        candidate.reason === 'conversation'
          ? await endConversationForRun(tx, runId, 'turn_canceled')
          : null;
      const taskChange = await blockTaskForRunFailure(
        tx,
        candidate,
        'canceled',
        clock,
        { taskTree: locked.taskTree, taskRuns: locked.taskRuns, queue },
      );
      const lockedTask = locked.taskTree.find(
        ({ id }) => id === candidate.taskId,
      );
      let createdVerifyRunId: string | null = null;
      let rejectedTaskResume: Awaited<
        ReturnType<typeof resumeRejectedTaskRun>
      > = null;
      if (candidate.reason === 'task' && lockedTask?.status === 'in_review')
        createdVerifyRunId =
          (await ensureTaskVerifyRun(tx, queue, candidate, lockedTask)) ?? null;
      if (candidate.reason === 'verify' && lockedTask?.status === 'in_progress')
        rejectedTaskResume = await resumeRejectedTaskRun(
          tx,
          { queue },
          lockedTask,
          runId,
        );
      if (gateway) closePublisher = await gateway.closeRun(tx, runId);
      else
        cascadePublisher = await cancelDescendantRuns(
          tx,
          runId,
          clock,
          undefined,
          events,
        );
      const resumedParent = await wakeParentAfterChild(
        tx,
        queue,
        candidate,
        clock,
      );
      return {
        row,
        conversationEnded,
        resumedParent,
        taskChange,
        createdVerifyRunId,
        rejectedTaskResume,
      };
    });
    if (!changed) return false;
    activeRunAbortControllers.get(runId)?.abort();
    await cascadePublisher?.();
    if (changed.conversationEnded)
      await events.publish(conversationUpdatedEvent(changed.conversationEnded));
    await closePublisher?.();
    if (changed.taskChange)
      await publishRelatedTaskChanges(events, changed.taskChange);
    if (changed.createdVerifyRunId)
      await events.publish({
        type: 'run.updated',
        orgId: candidate.orgId,
        channelId: candidate.channelId,
        runId: changed.createdVerifyRunId,
        ...(candidate.taskId ? { taskId: candidate.taskId } : {}),
      });
    if (changed.rejectedTaskResume)
      await publishTaskChanges(
        events,
        {
          id: changed.rejectedTaskResume.task.id,
          orgId: changed.rejectedTaskResume.task.orgId,
          channelId: changed.rejectedTaskResume.task.originChannelId,
        },
        [changed.rejectedTaskResume.eventId],
        {
          runIds: changed.rejectedTaskResume.runId
            ? [changed.rejectedTaskResume.runId]
            : [],
        },
      );
    if (changed.rejectedTaskResume?.completionSignal)
      await publishTaskCompletionSignal(
        events,
        changed.rejectedTaskResume.completionSignal,
      );
    await events.publish({
      type: 'run.updated',
      orgId: changed.row.orgId,
      channelId: changed.row.channelId,
      runId,
      ...(candidate.taskId ? { taskId: candidate.taskId } : {}),
    });
    if (changed.resumedParent)
      await events.publish({
        type: 'run.updated',
        orgId: changed.resumedParent.orgId,
        channelId: changed.resumedParent.channelId,
        runId: changed.resumedParent.id,
        ...(changed.resumedParent.taskId
          ? { taskId: changed.resumedParent.taskId }
          : {}),
      });
    return true;
  };
  return {
    executeRun,
    recoverStaleRuns,
    cancelRun,
    cancelTaskRuns,
    retryRun,
  };
}
