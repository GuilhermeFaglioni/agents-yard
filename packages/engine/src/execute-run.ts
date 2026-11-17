import { randomBytes } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import type { BrainErrorCode } from '@agents-yard/protocol';
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { nextRunHeartbeat } from './run-transition';
import type {
  BrainEvent,
  BrainTurn,
  EngineDeps,
  EngineEvent,
  RunStepEvent,
} from './types';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type RunRow = typeof schema.agentRuns.$inferSelect;
type MessageRow = typeof schema.messages.$inferSelect;
type AgentRow = typeof schema.agents.$inferSelect;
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
type Failure = { code: BrainErrorCode; message: string; retryable: boolean };
type Delivery = {
  id: string;
  kind: 'approval' | 'question';
  createdAt: Date;
  line: string;
};
const MAX_AGENT_HOPS = 4;
const MAX_HOPS_MESSAGE =
  'Limite de repasses atingido nesta conversa (4). Mencione o agente de novo para continuar.';
const truncate = (value: string, max = 4000) =>
  Array.from(value).slice(0, max).join('');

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
  '- Os comandos rodam num sandbox (sem rede fora dos registros de pacotes, sem escrita fora da sua pasta). Bloqueios do sandbox ("Operation not permitted", "CONNECT tunnel failed", "user denied" em acesso de rede, "sandbox_violations") NÃO são decisão da pessoa: são o sandbox. Se ele bloquear algo que o pedido exige, tente na hora o mesmo comando com dangerouslyDisableSandbox: true — isso abre um cartão de aprovação no chat e a pessoa decide ali.',
  '- Se a aprovação for pedida, termine sua resposta dizendo o que está esperando. Não sugira /sandbox nem configurações do CLI: a pessoa usa o chat, não o terminal.',
  '- Se faltar uma informação que só a pessoa tem, use a ferramenta ask_user.',
].join('\n');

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
      seq,
      kind: ev.type,
      toolUseId: ev.toolUseId,
      name: ev.type === 'tool_call' ? ev.name : null,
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

async function routeAgentReply(
  tx: Tx,
  queue: EngineDeps['queue'],
  run: RunRow,
  agent: AgentRow,
  messageId: string,
  replyText: string,
  rootMessageId: string,
  hop: number,
) {
  const handles = [
    ...new Set(
      [
        ...replyText.matchAll(
          /(?:^|[^A-Za-z0-9_.@-])@([a-z0-9_]{2,32})(?=$|[^A-Za-z0-9_])/gi,
        ),
      ].flatMap((match) => (match[1] ? [match[1].toLowerCase()] : [])),
    ),
  ];
  if (!handles.length) return { systemMessageId: null, runIds: [] as string[] };

  const targets = await tx
    .select({ agent: schema.agents })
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
        inArray(schema.agents.handle, handles),
      ),
    )
    .for('share', { of: schema.agents });
  const recipients = targets
    .map(({ agent: target }) => target)
    .filter((target) => target.id !== agent.id);
  if (!recipients.length)
    return { systemMessageId: null, runIds: [] as string[] };

  // Serialize routing decisions for a chain, so parallel completions cannot both hand off
  // to the same agent or create duplicate hop-limit notices.
  await tx.execute(
    sql`select id from messages where id = ${rootMessageId} for update`,
  );
  if (hop >= MAX_AGENT_HOPS) {
    const [existingNotice] = await tx
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.orgId, run.orgId),
          eq(schema.messages.channelId, run.channelId),
          eq(schema.messages.authorKind, 'system'),
          eq(schema.messages.rootMessageId, rootMessageId),
          eq(schema.messages.body, MAX_HOPS_MESSAGE),
        ),
      );
    if (existingNotice)
      return { systemMessageId: null, runIds: [] as string[] };
    const systemMessageId = newId();
    await tx.insert(schema.messages).values({
      id: systemMessageId,
      orgId: run.orgId,
      channelId: run.channelId,
      authorKind: 'system',
      body: MAX_HOPS_MESSAGE,
      hop,
      rootMessageId,
    });
    return { systemMessageId, runIds: [] as string[] };
  }

  const chainRuns = await tx
    .select({ agentId: schema.agentRuns.agentId })
    .from(schema.agentRuns)
    .innerJoin(
      schema.messages,
      eq(schema.messages.id, schema.agentRuns.triggerMessageId),
    )
    .where(
      and(
        eq(schema.agentRuns.orgId, run.orgId),
        eq(schema.agentRuns.channelId, run.channelId),
        or(
          eq(schema.messages.id, rootMessageId),
          eq(schema.messages.rootMessageId, rootMessageId),
        ),
      ),
    );
  const participants = new Set(chainRuns.map(({ agentId }) => agentId));
  const runIds: string[] = [];
  for (const target of recipients) {
    if (participants.has(target.id)) continue;
    const handoffRunId = newId();
    await tx.insert(schema.agentRuns).values({
      id: handoffRunId,
      orgId: run.orgId,
      agentId: target.id,
      channelId: run.channelId,
      triggerMessageId: messageId,
      status: 'queued',
      turnSeq: 1,
      hop,
      reason: 'handoff',
      transcript: { version: 1, turns: [] },
    });
    await queue.enqueue(tx, {
      name: 'agent_run.execute',
      payload: { runId: handoffRunId },
      jobKey: `run:${handoffRunId}:1`,
      priority: 1,
    });
    runIds.push(handoffRunId);
    participants.add(target.id);
  }
  return { systemMessageId: null, runIds };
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
  for (const row of approvals) {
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
    const line =
      row.status === 'approved'
        ? `Aprovado por ${person}: ${row.title}. Pode executar agora.`
        : row.status === 'denied'
          ? `Negado por ${person}: ${row.title}. Não execute; siga sem isso ou proponha alternativa.`
          : `Pedido de aprovação expirou: ${row.title}.`;
    deliveries.push({
      id: row.id,
      kind: 'approval',
      createdAt: row.createdAt,
      line,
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

async function buildContext(
  db: Db,
  run: RunRow,
  trigger: MessageRow,
  transcript: Transcript,
) {
  if (run.turnSeq > 1) {
    const deliveries = await db.transaction((tx) =>
      collectDeliveries(tx, run.id),
    );
    // Só conta session_lost depois do último turno bem-sucedido (sessão já reparada não volta a ser descartada).
    const lastOk = transcript.turns.reduce(
      (last, turn, index) =>
        turn.events.some((event) => event.type === 'done') ? index : last,
      -1,
    );
    const lost =
      run.errorCode === 'session_lost' ||
      transcript.turns.some(
        (turn, index) =>
          index > lastOk &&
          turn.events.some(
            (event) => event.type === 'error' && event.code === 'session_lost',
          ),
      );
    if (!lost && deliveries.length > 0)
      return {
        prompt: deliveries.map((item) => item.line).join('\n'),
        resumeSessionId: run.brainSessionId,
        messageCount: 0,
        resumedWith: deliveries.length,
        deliveryIds: deliveries.map((item) => ({
          id: item.id,
          kind: item.kind,
        })),
      };
  }
  const doneBefore = await db
    .select()
    .from(schema.agentRuns)
    .where(
      and(
        eq(schema.agentRuns.agentId, run.agentId),
        eq(schema.agentRuns.channelId, run.channelId),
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
    .limit(1);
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
  const resumeSessionId =
    run.errorCode === 'session_lost' || hadSessionLost
      ? null
      : (run.brainSessionId ?? doneBefore[0]?.brainSessionId ?? null);
  const previousTrigger =
    resumeSessionId && doneBefore[0]
      ? (
          await db
            .select()
            .from(schema.messages)
            .where(eq(schema.messages.id, doneBefore[0].triggerMessageId))
        )[0]
      : undefined;
  const newestMessages = await db
    .select()
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.channelId, run.channelId),
        ...(previousTrigger
          ? [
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
    .limit(20);
  const priorMessages = newestMessages.reverse();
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
  const channelAgents = await db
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
    .orderBy(schema.agents.handle);
  const otherAgents = channelAgents.filter(
    (member) => member.id !== run.agentId,
  );
  const handoffBy =
    run.reason === 'handoff' && trigger.authorAgentId
      ? (
          await db
            .select({ handle: schema.agents.handle })
            .from(schema.agents)
            .where(eq(schema.agents.id, trigger.authorAgentId))
        )[0]?.handle
      : undefined;
  const roster = otherAgents.length
    ? `Agentes neste canal:\n${otherAgents
        .map(
          (member) =>
            `@${member.handle} — ${member.name}: ${member.description}`,
        )
        .join('\n')}`
    : '';
  const roleGuidance =
    run.reason === 'chief'
      ? 'Você foi chamado como chefe porque ninguém foi mencionado. Se a mensagem é conversa entre pessoas e não pede nada, chame `stay_silent`. Se outro agente do elenco é mais adequado, responda curto mencionando-o com @handle e o pedido. Senão, faça você mesmo.'
      : run.reason === 'handoff'
        ? `Você foi chamado por @${handoffBy ?? 'agente'}. Ao terminar, responda; só mencione outro agente se precisar dele.`
        : '';
  const prompt = [
    ...priorMessages.map((message) => {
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
      return `[${label}] ${message.body.slice(0, 2000)}`;
    }),
    `Mensagem para você: ${trigger.body}`,
    roster,
    roleGuidance,
  ].join('\n');
  const deliveries =
    run.turnSeq > 1
      ? await db.transaction((tx) => collectDeliveries(tx, run.id))
      : [];
  return {
    prompt: [prompt, ...deliveries.map((item) => item.line)]
      .filter(Boolean)
      .join('\n'),
    resumeSessionId,
    messageCount: priorMessages.length + 1,
    resumedWith: deliveries.length,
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
  deliveredItemIds: Array<{ id: string; kind: 'approval' | 'question' }>;
}) {
  const retry = failure.retryable && attempt < 4;
  let closePublisher: (() => Promise<void>) | undefined;
  const committed = await db.transaction(async (tx) => {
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
    if (!cas) return false;
    await insertUsage(tx, run, agent, usageEvents);
    await tx.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: run.orgId,
      runId,
      seq: await nextStepSeq(tx, runId),
      kind: 'error',
      data: failure,
    });
    if (retry)
      await queue.enqueue(tx, {
        name: 'agent_run.execute',
        payload: { runId },
        jobKey: `run:${runId}:${cas.turnSeq}`,
        priority: 0,
        runAt: new Date(clock().getTime() + (retryDelaysMs[attempt - 1] ?? 0)),
      });
    else if (gateway) closePublisher = await gateway.closeRun(tx, runId);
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
    }
    return true;
  });
  await closePublisher?.();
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
  finalText,
  clock,
  gateway,
  attempt,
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
  finalText: string;
  clock: () => Date;
  gateway: EngineDeps['gateway'];
  attempt: number;
}) {
  let closePublisher: (() => Promise<void>) | undefined;
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from agent_runs where id = ${runId} for update`,
    );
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
    const waiting = pendingApprovals.length + pendingQuestions.length > 0;
    const shouldResume = !waiting && deliveries.length > 0;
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
    const emptyReply =
      !waiting && !shouldResume && !stayedSilent && !finalText.trim();
    const status = waiting
      ? pendingApprovals.length
        ? 'waiting_approval'
        : 'waiting_input'
      : shouldResume
        ? 'queued'
        : emptyReply
          ? 'failed'
          : 'done';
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
        ...(doneSessionId === null ? {} : { brainSessionId: doneSessionId }),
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
    await insertUsage(tx, run, agent, usageEvents);
    let messageId: string | null = null;
    let systemMessageId: string | null = null;
    let handoffRunIds: string[] = [];
    if (!stayedSilent && finalText.trim()) {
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
        hop: trigger.hop + 1,
        runId,
        rootMessageId,
      });
      if (status === 'done') {
        const routed = await routeAgentReply(
          tx,
          queue,
          run,
          agent,
          messageId,
          replyBody,
          rootMessageId,
          trigger.hop + 1,
        );
        systemMessageId = routed.systemMessageId;
        handoffRunIds = routed.runIds;
      }
    }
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
      ...(messageId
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
              data: { messageId },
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
    if (emptyReply && gateway)
      closePublisher = await gateway.closeRun(tx, runId);
    return { messageId, systemMessageId, handoffRunIds, status, emptyReply };
  });
  await closePublisher?.();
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
}: EngineDeps) {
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
    const context = await buildContext(db, run, trigger, transcript);
    const { prompt, resumeSessionId } = context;
    const systemPrompt = `Você é ${agent.name} (@${agent.handle}).\n${agent.instructions}\nResponda em texto e no idioma de quem escreveu.\n${WORK_RULES}`;
    const started = await db.transaction(async (tx) => {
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
      }
      return true;
    });
    if (!started) return;
    const turn: BrainTurn = {
      orgId: run.orgId,
      runId,
      agent: {
        id: agent.id,
        handle: agent.handle,
        name: agent.name,
        model: agent.model,
        effort: agent.effort as BrainTurn['agent']['effort'],
      },
      sessionKey: `${agent.id}:${run.channelId}`,
      resumeSessionId,
      systemPrompt,
      prompt,
      toolToken: randomBytes(32).toString('base64url'),
      turnCtx: {
        orgId: run.orgId,
        runId,
        agentId: agent.id,
        channelId: run.channelId,
        triggerMemberId: trigger.authorMemberId,
        turnSeq: run.turnSeq,
      },
    };
    const turnEvents: BrainEvent[] = [];
    const usageEvents: UsageEvent[] = [];
    let finalText = '';
    let sawDone = false;
    let doneSessionId: string | null = null;
    let fail: Failure | undefined;
    let lastHeartbeatAt = now.getTime();
    const publish = async (ev: EngineEvent) => events.publish(ev);
    await publish({
      type: 'run.updated',
      orgId: run.orgId,
      channelId: run.channelId,
      runId,
    });
    try {
      for await (const ev of brainFor(agent).run(
        turn,
        new AbortController().signal,
      )) {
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
          await publish({
            type: 'run.delta',
            orgId: run.orgId,
            channelId: run.channelId,
            runId,
            text: ev.text,
          });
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
        turnEvents.push(ev);
        if (ev.type === 'tool_call' || ev.type === 'tool_result') {
          const step = await saveToolEvent(db, run, ev, clock);
          if (step) await events.publish(step as unknown as EngineEvent);
        }
        if (ev.type === 'session')
          await db
            .update(schema.agentRuns)
            .set({ brainSessionId: ev.sessionId })
            .where(
              and(
                eq(schema.agentRuns.id, runId),
                eq(schema.agentRuns.status, 'running'),
              ),
            );
        if (ev.type === 'usage') usageEvents.push(ev);
      }
    } catch (e) {
      fail = {
        code: 'crashed',
        message: e instanceof Error ? e.message : String(e),
        retryable: true,
      };
    }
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
    if (fail) {
      transitionCommitted = await commitFailure({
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
        finalText,
        clock,
        gateway,
        attempt,
      });
      if (result) {
        transitionCommitted = true;
        if (result.messageId)
          await publish({
            type: 'message.created',
            orgId: run.orgId,
            channelId: run.channelId,
            messageId: result.messageId,
          });
        if (result.systemMessageId)
          await publish({
            type: 'message.created',
            orgId: run.orgId,
            channelId: run.channelId,
            messageId: result.systemMessageId,
          });
        for (const handoffRunId of result.handoffRunIds)
          await publish({
            type: 'run.updated',
            orgId: run.orgId,
            channelId: run.channelId,
            runId: handoffRunId,
          });
      }
    }
    if (transitionCommitted)
      await publish({
        type: 'run.updated',
        orgId: run.orgId,
        channelId: run.channelId,
        runId,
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
      const [updated] = await db.transaction(async (tx) => {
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
        if (!rows.length) return [];
        if (gateway) closePublisher = await gateway.closeRun(tx, run.id);
        await tx.insert(schema.agentRunSteps).values({
          id: newId(),
          orgId: run.orgId,
          runId: run.id,
          seq: await nextStepSeq(tx, run.id),
          kind: 'error',
          data: { code: 'stale', message: 'Stale run' },
        });
        return rows;
      });
      if (updated) {
        count++;
        await closePublisher?.();
        await events.publish({
          type: 'run.updated',
          orgId: run.orgId,
          channelId: run.channelId,
          runId: run.id,
        });
      }
    }
    return count;
  };
  const cancelRun = async (runId: string) => {
    let closePublisher: (() => Promise<void>) | undefined;
    const changed = await db.transaction(async (tx) => {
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
            ]),
          ),
        )
        .returning({
          id: schema.agentRuns.id,
          orgId: schema.agentRuns.orgId,
          channelId: schema.agentRuns.channelId,
        });
      if (!row) return null;
      if (gateway) closePublisher = await gateway.closeRun(tx, runId);
      return row;
    });
    if (!changed) return false;
    await closePublisher?.();
    await events.publish({
      type: 'run.updated',
      orgId: changed.orgId,
      channelId: changed.channelId,
      runId,
    });
    return true;
  };
  return { executeRun, recoverStaleRuns, cancelRun };
}
