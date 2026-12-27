import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { approvalToolFields } from '@agents-yard/engine';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
} from 'drizzle-orm';

// Passo 12 · 13 (GUI-28): "Meu dia". Regras em docs/specs/passo-12/13-meu-dia.md.

export type MyDayScope = 'me' | 'team';
export type MyDayRisk = 'blocked' | 'stalled' | 'on_track';
export type MyDayAgent = { id: string; name: string; handle: string };
export type MyDayGoal = {
  id: string;
  agent: MyDayAgent;
  text: string;
  progress: number;
  updatedAt: string;
  risk: MyDayRisk;
};
export type MyDayQuestion = {
  id: string;
  runId: string;
  agentId: string;
  channelId: string | null;
  taskId: string | null;
  question: string;
  options: string[];
  status: 'pending';
  answer: null;
  answeredBy: null;
  createdAt: string;
};
export type MyDayBlocked =
  | {
      kind: 'question';
      id: string;
      agent: MyDayAgent;
      channelId: string | null;
      taskId: string | null;
      question: MyDayQuestion;
      createdAt: string;
    }
  | {
      kind: 'task';
      id: string;
      agent: MyDayAgent | null;
      title: string;
      channelId: string | null;
      blocker: { reason: string; needs: string; code: string | null } | null;
      createdAt: string;
    }
  | {
      kind: 'run_failed';
      id: string;
      agent: MyDayAgent;
      channelId: string;
      errorCode: string | null;
      errorMessage: string | null;
      retryable: boolean;
      createdAt: string;
    };
/** Mesmo formato do `ApprovalDTO` do canal, com a tarefa da run e o agente. */
export type MyDayApproval = {
  id: string;
  runId: string;
  agentId: string;
  channelId: string | null;
  taskId: string | null;
  agent: MyDayAgent;
  title: string;
  detail: string;
  toolName?: string;
  addRule?: { agentId: string; agentName: string; text: string };
  deciderScope: 'channel' | 'owner';
  validity: string | null;
  directory: string | null;
  reason: string | null;
  risk: 'low' | 'medium' | 'high' | null;
  status: 'pending';
  decidedBy: null;
  expiresAt: string;
  createdAt: string;
};
export type MyDayDelivery = {
  id: string;
  title: string;
  agent: MyDayAgent | null;
  channelId: string | null;
  completedAt: string;
};
export type MyDayDTO = {
  scope: MyDayScope;
  goals: MyDayGoal[];
  blocked: MyDayBlocked[];
  approvals: MyDayApproval[];
  deliveries: MyDayDelivery[];
};

type Viewer = { id: string; role: string };

const WEEK_MS = 7 * 24 * 3_600_000;
/** Objetivo sem atualização há mais que isso, e abaixo de 100%, está parado. */
export const STALLED_GOAL_MS = 72 * 3_600_000;
const RISK_ORDER: Record<MyDayRisk, number> = {
  blocked: 0,
  stalled: 1,
  on_track: 2,
};

/** Regra de risco (spec R2): impedimento do agente > parado há mais de 72 h > em dia. */
export function goalRisk(
  goal: { agentId: string; progress: number; updatedAt: Date },
  blockedAgents: ReadonlySet<string>,
  now: Date,
): MyDayRisk {
  if (blockedAgents.has(goal.agentId)) return 'blocked';
  if (
    goal.progress < 100 &&
    now.getTime() - goal.updatedAt.getTime() > STALLED_GOAL_MS
  )
    return 'stalled';
  return 'on_track';
}
export const MY_DAY_LIST_LIMIT = 50;
export const MY_DAY_DELIVERY_LIMIT = 10;

type TaskVisibility = {
  originChannelId: string | null;
  createdByMemberId: string | null;
  assigneeMemberId: string | null;
};

/** Contexto de quem olha: canais de que é membro e a regra de `canMemberSeeTask`. */
async function viewerContext(db: Db, orgId: string, viewer: Viewer) {
  const rows = await db
    .select({ channelId: schema.channelMembers.channelId })
    .from(schema.channelMembers)
    .where(
      and(
        eq(schema.channelMembers.orgId, orgId),
        eq(schema.channelMembers.memberId, viewer.id),
      ),
    );
  const channels = new Set(rows.map((row) => row.channelId));
  const seesTask = (task: TaskVisibility | undefined) =>
    Boolean(
      task &&
        (!task.originChannelId ||
          task.createdByMemberId === viewer.id ||
          task.assigneeMemberId === viewer.id ||
          channels.has(task.originChannelId)),
    );
  return { channels, seesTask };
}

async function tasksById(db: Db, orgId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, TaskVisibility>();
  const rows = await db
    .select({
      id: schema.tasks.id,
      originChannelId: schema.tasks.originChannelId,
      createdByMemberId: schema.tasks.createdByMemberId,
      assigneeMemberId: schema.tasks.assigneeMemberId,
    })
    .from(schema.tasks)
    .where(
      and(eq(schema.tasks.orgId, orgId), inArray(schema.tasks.id, unique)),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/** `agentId in (...)` ou nada quando a lista está vazia (inArray vazio é inválido). */
const agentIn = (column: Parameters<typeof inArray>[0], ids: string[]) =>
  ids.length ? inArray(column, ids) : undefined;

const anyOf = (...conditions: Array<SQL | undefined>) => {
  const present = conditions.filter((c): c is SQL => c !== undefined);
  return present.length ? or(...present) : undefined;
};

/** Agentes do escopo: os da pessoa (e, para o owner, os sem dono) ou, no time, todos os não apagados. */
async function scopeAgents(
  db: Db,
  orgId: string,
  viewer: Viewer,
  scope: MyDayScope,
) {
  const rows = await db
    .select({
      id: schema.agents.id,
      name: schema.agents.name,
      handle: schema.agents.handle,
      ownerMemberId: schema.agents.ownerMemberId,
    })
    .from(schema.agents)
    .where(
      and(eq(schema.agents.orgId, orgId), isNull(schema.agents.deletedAt)),
    );
  const all = new Map<string, MyDayAgent>(
    rows.map(({ id, name, handle }) => [id, { id, name, handle }]),
  );
  const inScope = (row: (typeof rows)[number]) =>
    scope === 'team' ||
    row.ownerMemberId === viewer.id ||
    (viewer.role === 'owner' && row.ownerMemberId === null);
  const scoped = new Map<string, MyDayAgent>(
    rows
      .filter(inScope)
      .map(({ id, name, handle }) => [id, { id, name, handle }]),
  );
  return { all, scoped };
}

export async function loadMyDay(
  db: Db,
  input: { orgId: string; member: Viewer; scope: MyDayScope; now?: Date },
): Promise<MyDayDTO> {
  const { orgId, member, scope } = input;
  const now = input.now ?? new Date();
  const { all, scoped: agents } = await scopeAgents(db, orgId, member, scope);
  const agentIds = [...agents.keys()];
  const viewer = await viewerContext(db, orgId, member);
  const blocked = await loadBlocked(db, {
    orgId,
    member,
    scope,
    now,
    all,
    agentIds,
    viewer,
  });
  const goalRows = agentIds.length
    ? await db
        .select()
        .from(schema.agentGoals)
        .where(
          and(
            eq(schema.agentGoals.orgId, orgId),
            inArray(schema.agentGoals.agentId, agentIds),
            eq(schema.agentGoals.status, 'active'),
          ),
        )
        .orderBy(asc(schema.agentGoals.createdAt))
    : [];
  const blockedAgents = new Set(
    blocked.flatMap((item) => (item.agent ? [item.agent.id] : [])),
  );
  const goals: MyDayGoal[] = goalRows.flatMap((row) => {
    const agent = agents.get(row.agentId);
    if (!agent) return [];
    return [
      {
        id: row.id,
        agent,
        text: row.text,
        progress: row.progress,
        updatedAt: row.updatedAt.toISOString(),
        risk: goalRisk(row, blockedAgents, now),
      },
    ];
  });
  goals.sort(
    (x, y) =>
      RISK_ORDER[x.risk] - RISK_ORDER[y.risk] || x.progress - y.progress,
  );
  const approvals = await loadApprovals(db, {
    orgId,
    member,
    now,
    all,
    viewer,
    approvalScope: anyOf(
      agentIn(schema.approvals.agentId, agentIds),
      scope === 'me'
        ? eq(schema.messages.authorMemberId, member.id)
        : undefined,
    ),
  });
  const deliveries = await loadDeliveries(db, {
    orgId,
    member,
    scope,
    now,
    all,
    agentIds,
    viewer,
  });
  return { scope, goals, blocked, approvals, deliveries };
}

type QuestionItem = Extract<MyDayBlocked, { kind: 'question' }>;

/** Perguntas abertas do recorte pedido que a pessoa pode responder (regra do gateway). */
async function loadQuestions(
  db: Db,
  ctx: {
    orgId: string;
    now: Date;
    all: Map<string, MyDayAgent>;
    viewer: Awaited<ReturnType<typeof viewerContext>>;
    questionScope: SQL | undefined;
  },
): Promise<QuestionItem[]> {
  const { orgId, now, all, viewer, questionScope } = ctx;
  const questionRows = questionScope
    ? await db
        .select({ row: schema.agentQuestions, taskId: schema.agentRuns.taskId })
        .from(schema.agentQuestions)
        .innerJoin(
          schema.agentRuns,
          eq(schema.agentQuestions.runId, schema.agentRuns.id),
        )
        .where(
          and(
            eq(schema.agentQuestions.orgId, orgId),
            eq(schema.agentQuestions.status, 'pending'),
            gt(schema.agentQuestions.expiresAt, now),
            questionScope,
          ),
        )
    : [];
  const questionTasks = await tasksById(
    db,
    orgId,
    questionRows.flatMap(({ taskId }) => (taskId ? [taskId] : [])),
  );
  const items: QuestionItem[] = [];
  for (const { row, taskId } of questionRows) {
    const agent = all.get(row.agentId);
    if (!agent) continue;
    const canAnswer =
      (row.channelId !== null && viewer.channels.has(row.channelId)) ||
      (taskId !== null && viewer.seesTask(questionTasks.get(taskId)));
    if (!canAnswer) continue;
    const createdAt = row.createdAt.toISOString();
    items.push({
      kind: 'question',
      id: row.id,
      agent,
      channelId: row.channelId,
      taskId,
      question: {
        id: row.id,
        runId: row.runId,
        agentId: row.agentId,
        channelId: row.channelId,
        taskId,
        question: row.question,
        options: Array.isArray(row.options) ? (row.options as string[]) : [],
        status: 'pending',
        answer: null,
        answeredBy: null,
        createdAt,
      },
      createdAt,
    });
  }
  return items;
}

/**
 * Passo 15 · 08: aprovações e perguntas de um agente ou de uma tarefa (com as descendentes) que a pessoa pode
 * decidir. O recorte vem antes do limite, para a fila dos outros não esconder a que foi pedida.
 */
export async function loadDecisions(
  db: Db,
  input: {
    orgId: string;
    member: Viewer;
    of: { agentId: string } | { taskId: string };
    now?: Date;
  },
): Promise<{ approvals: MyDayApproval[]; questions: QuestionItem[] }> {
  const { orgId, member, of } = input;
  const now = input.now ?? new Date();
  const { all } = await scopeAgents(db, orgId, member, 'team');
  const viewer = await viewerContext(db, orgId, member);
  const taskIds =
    'taskId' in of ? await taskWithDescendants(db, orgId, of.taskId) : [];
  const approvalScope =
    'agentId' in of
      ? eq(schema.approvals.agentId, of.agentId)
      : inArray(schema.agentRuns.taskId, taskIds);
  const questionScope =
    'agentId' in of
      ? eq(schema.agentQuestions.agentId, of.agentId)
      : inArray(schema.agentRuns.taskId, taskIds);
  const [approvals, questions] = await Promise.all([
    loadApprovals(db, { orgId, member, now, all, viewer, approvalScope }),
    loadQuestions(db, { orgId, now, all, viewer, questionScope }),
  ]);
  return { approvals, questions };
}

async function taskWithDescendants(db: Db, orgId: string, taskId: string) {
  const [task] = await db
    .select({ rootTaskId: schema.tasks.rootTaskId })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.orgId, orgId), eq(schema.tasks.id, taskId)));
  const tree = await db
    .select({ id: schema.tasks.id, parentTaskId: schema.tasks.parentTaskId })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.orgId, orgId),
        eq(schema.tasks.rootTaskId, task?.rootTaskId ?? taskId),
      ),
    );
  const ids = new Set([taskId]);
  // `Set` visita os itens incluídos durante a volta: desce nível a nível
  for (const id of ids)
    for (const row of tree) if (row.parentTaskId === id) ids.add(row.id);
  return [...ids];
}

async function loadBlocked(
  db: Db,
  ctx: {
    orgId: string;
    member: Viewer;
    scope: MyDayScope;
    now: Date;
    all: Map<string, MyDayAgent>;
    agentIds: string[];
    viewer: Awaited<ReturnType<typeof viewerContext>>;
  },
): Promise<MyDayBlocked[]> {
  const { orgId, member, scope, now, all, agentIds, viewer } = ctx;
  const mine = scope === 'me';
  const since = new Date(now.getTime() - WEEK_MS);

  // Perguntas abertas: do agente do escopo ou feitas à pessoa; só quem pode responder (regra do gateway).
  const items: MyDayBlocked[] = await loadQuestions(db, {
    orgId,
    now,
    all,
    viewer,
    questionScope: anyOf(
      agentIn(schema.agentQuestions.agentId, agentIds),
      mine ? eq(schema.agentQuestions.askedMemberId, member.id) : undefined,
    ),
  });

  // Tarefas bloqueadas: do agente do escopo; no escopo pessoal, também as criadas por ela ou dela.
  const taskScope = anyOf(
    agentIds.length
      ? and(
          eq(schema.tasks.assigneeKind, 'agent'),
          inArray(schema.tasks.assigneeAgentId, agentIds),
        )
      : undefined,
    mine ? eq(schema.tasks.createdByMemberId, member.id) : undefined,
    mine ? eq(schema.tasks.assigneeMemberId, member.id) : undefined,
  );
  const taskRows = taskScope
    ? await db
        .select()
        .from(schema.tasks)
        .where(
          and(
            eq(schema.tasks.orgId, orgId),
            eq(schema.tasks.status, 'blocked'),
            taskScope,
          ),
        )
    : [];

  // Runs de conversa falhas (reexecutáveis pela rota existente) dos últimos 7 dias.
  const runScope = anyOf(
    agentIn(schema.agentRuns.agentId, agentIds),
    mine ? eq(schema.messages.authorMemberId, member.id) : undefined,
  );
  const runRows = runScope
    ? await db
        .select({ run: schema.agentRuns })
        .from(schema.agentRuns)
        .innerJoin(
          schema.messages,
          eq(schema.agentRuns.triggerMessageId, schema.messages.id),
        )
        .where(
          and(
            eq(schema.agentRuns.orgId, orgId),
            eq(schema.agentRuns.status, 'failed'),
            isNull(schema.agentRuns.taskId),
            isNull(schema.agentRuns.parentRunId),
            isNotNull(schema.agentRuns.channelId),
            or(
              gte(schema.agentRuns.finishedAt, since),
              and(
                isNull(schema.agentRuns.finishedAt),
                gte(schema.agentRuns.createdAt, since),
              ),
            ),
            runScope,
          ),
        )
    : [];

  for (const task of taskRows) {
    if (!viewer.seesTask(task)) continue;
    const agent = task.assigneeAgentId
      ? all.get(task.assigneeAgentId)
      : undefined;
    if (task.assigneeKind === 'agent' && !agent) continue;
    items.push({
      kind: 'task',
      id: task.id,
      agent: agent ?? null,
      title: task.title,
      channelId: task.originChannelId,
      blocker: task.blocker
        ? {
            reason: task.blocker.reason,
            needs: task.blocker.needs,
            code: task.blocker.code ?? null,
          }
        : null,
      createdAt: task.updatedAt.toISOString(),
    });
  }
  for (const { run } of runRows) {
    const agent = all.get(run.agentId);
    if (!agent || !run.channelId || !viewer.channels.has(run.channelId))
      continue;
    items.push({
      kind: 'run_failed',
      id: run.id,
      agent,
      channelId: run.channelId,
      errorCode: run.errorCode,
      errorMessage: run.errorMessage,
      retryable: true,
      createdAt: (run.finishedAt ?? run.createdAt).toISOString(),
    });
  }
  return items
    .sort((x, y) => x.createdAt.localeCompare(y.createdAt))
    .slice(0, MY_DAY_LIST_LIMIT);
}

/**
 * Aprovações pendentes que a pessoa pode decidir, pelo mesmo critério de `decideApproval` no gateway:
 * `decider_scope = owner` só owner; `add_rule` só membro do canal; demais: owner, autor da mensagem que
 * disparou a run ou quem vê a tarefa da run.
 */
async function loadApprovals(
  db: Db,
  ctx: {
    orgId: string;
    member: Viewer;
    now: Date;
    all: Map<string, MyDayAgent>;
    viewer: Awaited<ReturnType<typeof viewerContext>>;
    approvalScope: SQL | undefined;
  },
): Promise<MyDayApproval[]> {
  const { orgId, member, now, all, viewer, approvalScope } = ctx;
  if (!approvalScope) return [];
  const rows = await db
    .select({
      row: schema.approvals,
      taskId: schema.agentRuns.taskId,
      authorMemberId: schema.messages.authorMemberId,
    })
    .from(schema.approvals)
    .innerJoin(
      schema.agentRuns,
      eq(schema.approvals.runId, schema.agentRuns.id),
    )
    .innerJoin(
      schema.messages,
      eq(schema.agentRuns.triggerMessageId, schema.messages.id),
    )
    .where(
      and(
        eq(schema.approvals.orgId, orgId),
        eq(schema.approvals.status, 'pending'),
        gt(schema.approvals.expiresAt, now),
        approvalScope,
      ),
    )
    .orderBy(asc(schema.approvals.createdAt))
    .limit(MY_DAY_LIST_LIMIT * 2);
  const tasks = await tasksById(
    db,
    orgId,
    rows.flatMap(({ taskId }) => (taskId ? [taskId] : [])),
  );
  const isOwner = member.role === 'owner';
  const result: MyDayApproval[] = [];
  for (const { row, taskId, authorMemberId } of rows) {
    const agent = all.get(row.agentId);
    if (!agent) continue;
    const canDecide =
      row.deciderScope === 'owner'
        ? isOwner
        : row.toolName === 'add_rule'
          ? row.channelId !== null && viewer.channels.has(row.channelId)
          : isOwner ||
            authorMemberId === member.id ||
            (taskId !== null && viewer.seesTask(tasks.get(taskId)));
    if (!canDecide) continue;
    result.push({
      id: row.id,
      runId: row.runId,
      agentId: row.agentId,
      channelId: row.channelId,
      taskId,
      agent,
      title: row.title,
      detail: row.detail,
      ...(await approvalToolFields(db, row)),
      deciderScope: row.deciderScope as 'channel' | 'owner',
      validity: row.validity,
      directory: row.directory,
      reason: row.reason,
      risk: row.risk as MyDayApproval['risk'],
      status: 'pending',
      decidedBy: null,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    });
    if (result.length >= MY_DAY_LIST_LIMIT) break;
  }
  return result;
}

/** Entregas: tarefas `done` nos últimos 7 dias, visíveis à pessoa, mais novas primeiro (máx. 10). */
async function loadDeliveries(
  db: Db,
  ctx: {
    orgId: string;
    member: Viewer;
    scope: MyDayScope;
    now: Date;
    all: Map<string, MyDayAgent>;
    agentIds: string[];
    viewer: Awaited<ReturnType<typeof viewerContext>>;
  },
): Promise<MyDayDelivery[]> {
  const { orgId, member, scope, now, all, agentIds, viewer } = ctx;
  const mine = scope === 'me';
  const taskScope = anyOf(
    agentIds.length
      ? and(
          eq(schema.tasks.assigneeKind, 'agent'),
          inArray(schema.tasks.assigneeAgentId, agentIds),
        )
      : undefined,
    mine ? eq(schema.tasks.createdByMemberId, member.id) : undefined,
    mine ? eq(schema.tasks.assigneeMemberId, member.id) : undefined,
  );
  if (!taskScope) return [];
  const rows = await db
    .select()
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.orgId, orgId),
        eq(schema.tasks.status, 'done'),
        gte(schema.tasks.completedAt, new Date(now.getTime() - WEEK_MS)),
        taskScope,
      ),
    )
    .orderBy(desc(schema.tasks.completedAt))
    .limit(MY_DAY_DELIVERY_LIMIT * 3);
  const result: MyDayDelivery[] = [];
  for (const task of rows) {
    if (!task.completedAt || !viewer.seesTask(task)) continue;
    const agent = task.assigneeAgentId
      ? all.get(task.assigneeAgentId)
      : undefined;
    if (task.assigneeKind === 'agent' && !agent) continue;
    result.push({
      id: task.id,
      title: task.title,
      agent: agent ?? null,
      channelId: task.originChannelId,
      completedAt: task.completedAt.toISOString(),
    });
    if (result.length >= MY_DAY_DELIVERY_LIMIT) break;
  }
  return result;
}
