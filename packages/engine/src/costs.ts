import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { TeamError } from './team-error';

/**
 * Passo 12 · 14 (GUI-30): painel de custo. A única fonte é `usage_records`, que `execute-run.ts`
 * (`insertUsage`) grava a cada evento `usage` do cérebro. Datas em dias civis no fuso da org.
 */
export type CostPeriod = 'month' | 'last_month' | '7d' | '30d';
export type CostViewer = { memberId: string; role: 'owner' | 'member' };
export type BudgetStatus = 'none' | 'ok' | 'projected' | 'warning' | 'over';

export type CostTotals = {
  costUsd: number;
  apiCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  runs: number;
};

export type AgentBudgetRow = {
  agentId: string;
  name: string;
  handle: string;
  monthlyBudgetUsd: number | null;
  alertPercent: number;
  spentUsd: number;
  projectedUsd: number;
  remainingUsd: number | null;
  usedPercent: number | null;
  status: BudgetStatus;
};

export type CostReport = {
  currency: 'USD';
  timezone: string;
  period: CostPeriod | 'custom';
  from: string;
  to: string;
  scope: 'all' | 'own';
  totals: CostTotals;
  byAgent: Array<
    CostTotals & {
      agentId: string | null;
      name: string | null;
      handle: string | null;
      deleted: boolean;
    }
  >;
  byTeam: Array<CostTotals & { teamId: string | null; name: string | null }>;
  byDay: Array<{ day: string; costUsd: number }>;
  budget: {
    month: string;
    dayOfMonth: number;
    daysInMonth: number;
    totals: {
      budgetUsd: number;
      spentUsd: number;
      projectedUsd: number;
      remainingUsd: number;
    };
    agents: AgentBudgetRow[];
  };
  alerts: number;
};

export const DEFAULT_ALERT_PERCENT = 80;
export const MAX_RANGE_DAYS = 366;
const PERIODS: readonly CostPeriod[] = ['month', 'last_month', '7d', '30d'];
const DAY_MS = 86_400_000;

export const roundUsd = (value: number) => Math.round(value * 1e6) / 1e6;

/** Projeção linear do mês: gasto até hoje ÷ dia do mês × dias no mês (hoje conta inteiro). */
export function projectMonthlySpend(
  spentUsd: number,
  dayOfMonth: number,
  daysInMonth: number,
) {
  return roundUsd((spentUsd / Math.max(1, dayOfMonth)) * daysInMonth);
}

/** Ordem: estourou, passou do limiar, projeção estoura, ok. Sem orçamento: `none`. */
export function budgetStatus(input: {
  budgetUsd: number | null;
  alertPercent: number;
  spentUsd: number;
  projectedUsd: number;
}): BudgetStatus {
  const { budgetUsd, alertPercent, spentUsd, projectedUsd } = input;
  if (budgetUsd === null) return 'none';
  if (spentUsd >= budgetUsd) return 'over';
  if (spentUsd >= (budgetUsd * alertPercent) / 100) return 'warning';
  if (projectedUsd >= budgetUsd) return 'projected';
  return 'ok';
}

// ---- datas civis -------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => fromUtc(toUtc(day) + n * DAY_MS);
const daysIn = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

function validDay(day: unknown): day is string {
  return (
    typeof day === 'string' &&
    DATE_RE.test(day) &&
    !Number.isNaN(toUtc(day)) &&
    fromUtc(toUtc(day)) === day
  );
}

function invalidRange(): never {
  throw new TeamError(400, 'invalid_range', 'Invalid cost period');
}

export function localToday(now: Date, timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function resolveCostRange(
  today: string,
  input: { period?: string; from?: string; to?: string },
): { period: CostPeriod | 'custom'; from: string; to: string } {
  if (input.from !== undefined || input.to !== undefined) {
    const { from, to } = input;
    if (!validDay(from) || !validDay(to) || from > to) invalidRange();
    if ((toUtc(to) - toUtc(from)) / DAY_MS + 1 > MAX_RANGE_DAYS) invalidRange();
    return { period: 'custom', from, to };
  }
  const period = (input.period ?? 'month') as CostPeriod;
  if (!PERIODS.includes(period)) invalidRange();
  const monthStart = `${today.slice(0, 8)}01`;
  if (period === 'month') return { period, from: monthStart, to: today };
  if (period === 'last_month') {
    const to = addDays(monthStart, -1);
    return { period, from: `${to.slice(0, 8)}01`, to };
  }
  return {
    period,
    from: addDays(today, period === '7d' ? -6 : -29),
    to: today,
  };
}

// ---- agregação ---------------------------------------------------------------

const emptyTotals = (): CostTotals => ({
  costUsd: 0,
  apiCostUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  runs: 0,
});

function addTotals(into: CostTotals, from: CostTotals) {
  into.costUsd = roundUsd(into.costUsd + from.costUsd);
  into.apiCostUsd = roundUsd(into.apiCostUsd + from.apiCostUsd);
  into.inputTokens += from.inputTokens;
  into.outputTokens += from.outputTokens;
  into.cacheReadTokens += from.cacheReadTokens;
  into.cacheWriteTokens += from.cacheWriteTokens;
  into.runs += from.runs;
}

const byCostDesc = <T extends { costUsd: number; name: string | null }>(
  a: T,
  b: T,
) => b.costUsd - a.costUsd || (a.name ?? '').localeCompare(b.name ?? '');

export async function loadCostReport(
  db: Db,
  input: {
    orgId: string;
    viewer: CostViewer;
    period?: CostPeriod;
    from?: string;
    to?: string;
    now?: Date;
  },
): Promise<CostReport> {
  const { orgId, viewer } = input;
  const now = input.now ?? new Date();
  const [org] = await db
    .select({ timezone: schema.organizations.timezone })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  if (!org) throw new TeamError(404, 'not_found', 'Organization not found');
  const timezone = org.timezone;
  const today = localToday(now, timezone);
  const range = resolveCostRange(today, {
    ...(input.period !== undefined ? { period: input.period } : {}),
    ...(input.from !== undefined ? { from: input.from } : {}),
    ...(input.to !== undefined ? { to: input.to } : {}),
  });
  const own = viewer.role !== 'owner';
  const u = schema.usageRecords;
  const visible: SQL | undefined = own
    ? eq(schema.agents.ownerMemberId, viewer.memberId)
    : undefined;
  const inDays = (from: string, to: string) =>
    sql`(${u.createdAt} at time zone ${timezone})::date between ${from}::date and ${to}::date`;

  const agentRows = await db
    .select({
      agentId: u.agentId,
      name: schema.agents.name,
      handle: schema.agents.handle,
      deletedAt: schema.agents.deletedAt,
      costUsd: sql<string>`coalesce(sum(${u.costUsd}), 0)::text`,
      apiCostUsd: sql<string>`coalesce(sum(case when ${u.source} = 'api' then ${u.costUsd} else 0 end), 0)::text`,
      inputTokens: sql<string>`coalesce(sum(${u.inputTokens}), 0)::text`,
      outputTokens: sql<string>`coalesce(sum(${u.outputTokens}), 0)::text`,
      cacheReadTokens: sql<string>`coalesce(sum(${u.cacheReadTokens}), 0)::text`,
      cacheWriteTokens: sql<string>`coalesce(sum(${u.cacheWriteTokens}), 0)::text`,
      runs: sql<string>`count(distinct ${u.runId})::text`,
    })
    .from(u)
    .leftJoin(schema.agents, eq(schema.agents.id, u.agentId))
    .where(and(eq(u.orgId, orgId), inDays(range.from, range.to), visible))
    .groupBy(
      u.agentId,
      schema.agents.name,
      schema.agents.handle,
      schema.agents.deletedAt,
    );

  const totals = emptyTotals();
  const byAgent: CostReport['byAgent'] = agentRows.map((row) => {
    const t: CostTotals = {
      costUsd: roundUsd(Number(row.costUsd)),
      apiCostUsd: roundUsd(Number(row.apiCostUsd)),
      inputTokens: Number(row.inputTokens),
      outputTokens: Number(row.outputTokens),
      cacheReadTokens: Number(row.cacheReadTokens),
      cacheWriteTokens: Number(row.cacheWriteTokens),
      runs: Number(row.runs),
    };
    addTotals(totals, t);
    return {
      ...t,
      agentId: row.agentId,
      name: row.name,
      handle: row.handle,
      deleted: row.deletedAt !== null,
    };
  });
  byAgent.sort(byCostDesc);

  const usedAgentIds = byAgent.flatMap((a) => (a.agentId ? [a.agentId] : []));
  const memberships = usedAgentIds.length
    ? await db
        .select({
          teamId: schema.teams.id,
          name: schema.teams.name,
          agentId: schema.teamMembers.agentId,
        })
        .from(schema.teamMembers)
        .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
        .where(
          and(
            eq(schema.teams.orgId, orgId),
            isNull(schema.teams.deletedAt),
            inArray(schema.teamMembers.agentId, usedAgentIds),
          ),
        )
    : [];
  const teams = new Map<
    string | null,
    CostTotals & { teamId: string | null; name: string | null }
  >();
  for (const agent of byAgent) {
    const teamsOf = memberships.filter((m) => m.agentId === agent.agentId);
    const keys = teamsOf.length
      ? teamsOf.map((m) => ({ teamId: m.teamId, name: m.name }))
      : [{ teamId: null, name: null }];
    for (const key of keys) {
      let row = teams.get(key.teamId);
      if (!row) {
        row = { ...emptyTotals(), ...key };
        teams.set(key.teamId, row);
      }
      addTotals(row, agent);
    }
  }
  const byTeam = [...teams.values()].sort(byCostDesc);

  const dayRows = await db
    .select({
      day: sql<string>`to_char(${u.createdAt} at time zone ${timezone}, 'YYYY-MM-DD')`,
      costUsd: sql<string>`coalesce(sum(${u.costUsd}), 0)::text`,
    })
    .from(u)
    .leftJoin(schema.agents, eq(schema.agents.id, u.agentId))
    .where(and(eq(u.orgId, orgId), inDays(range.from, range.to), visible))
    .groupBy(sql`1`);
  const dayCost = new Map(
    dayRows.map((r) => [r.day, roundUsd(Number(r.costUsd))]),
  );
  const byDay: CostReport['byDay'] = [];
  for (let day = range.from; day <= range.to; day = addDays(day, 1))
    byDay.push({ day, costUsd: dayCost.get(day) ?? 0 });

  const budget = await loadBudget(db, {
    orgId,
    viewer,
    timezone,
    today,
    visible,
  });

  return {
    currency: 'USD',
    timezone,
    period: range.period,
    from: range.from,
    to: range.to,
    scope: own ? 'own' : 'all',
    totals,
    byAgent,
    byTeam,
    byDay,
    budget,
    alerts: budget.agents.filter((a) =>
      ['over', 'warning', 'projected'].includes(a.status),
    ).length,
  };
}

async function loadBudget(
  db: Db,
  input: {
    orgId: string;
    viewer: CostViewer;
    timezone: string;
    today: string;
    visible: SQL | undefined;
  },
): Promise<CostReport['budget']> {
  const { orgId, timezone, today, visible } = input;
  const year = Number(today.slice(0, 4));
  const monthNumber = Number(today.slice(5, 7));
  const dayOfMonth = Number(today.slice(8, 10));
  const daysInMonth = daysIn(year, monthNumber);
  const monthStart = `${today.slice(0, 8)}01`;
  const u = schema.usageRecords;
  const agents = await db
    .select({
      agentId: schema.agents.id,
      name: schema.agents.name,
      handle: schema.agents.handle,
      monthlyBudgetUsd: schema.agents.monthlyBudgetUsd,
      alertPercent: schema.agents.budgetAlertPercent,
    })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        isNull(schema.agents.deletedAt),
        visible,
      ),
    )
    .orderBy(schema.agents.name);
  const spentRows = await db
    .select({
      agentId: u.agentId,
      costUsd: sql<string>`coalesce(sum(${u.costUsd}), 0)::text`,
    })
    .from(u)
    .where(
      and(
        eq(u.orgId, orgId),
        sql`(${u.createdAt} at time zone ${timezone})::date between ${monthStart}::date and ${today}::date`,
      ),
    )
    .groupBy(u.agentId);
  const spent = new Map(
    spentRows.map((r) => [r.agentId, roundUsd(Number(r.costUsd))]),
  );
  const totals = {
    budgetUsd: 0,
    spentUsd: 0,
    projectedUsd: 0,
    remainingUsd: 0,
  };
  const rows: AgentBudgetRow[] = agents.map((agent) => {
    const monthlyBudgetUsd =
      agent.monthlyBudgetUsd === null ? null : Number(agent.monthlyBudgetUsd);
    const { alertPercent } = agent;
    const spentUsd = spent.get(agent.agentId) ?? 0;
    const projectedUsd = projectMonthlySpend(spentUsd, dayOfMonth, daysInMonth);
    const status = budgetStatus({
      budgetUsd: monthlyBudgetUsd,
      alertPercent,
      spentUsd,
      projectedUsd,
    });
    if (monthlyBudgetUsd !== null) {
      totals.budgetUsd = roundUsd(totals.budgetUsd + monthlyBudgetUsd);
      totals.spentUsd = roundUsd(totals.spentUsd + spentUsd);
      totals.projectedUsd = roundUsd(totals.projectedUsd + projectedUsd);
    }
    return {
      agentId: agent.agentId,
      name: agent.name,
      handle: agent.handle,
      monthlyBudgetUsd,
      alertPercent,
      spentUsd,
      projectedUsd,
      remainingUsd:
        monthlyBudgetUsd === null
          ? null
          : roundUsd(monthlyBudgetUsd - spentUsd),
      usedPercent:
        monthlyBudgetUsd === null
          ? null
          : Math.round((spentUsd / monthlyBudgetUsd) * 1000) / 10,
      status,
    };
  });
  totals.remainingUsd = roundUsd(totals.budgetUsd - totals.spentUsd);
  return {
    month: today.slice(0, 7),
    dayOfMonth,
    daysInMonth,
    totals,
    agents: rows,
  };
}

export const MAX_MONTHLY_BUDGET_USD = 1_000_000;
export type AgentBudgetSettings = {
  agentId: string;
  monthlyBudgetUsd: number | null;
  alertPercent: number;
};

function invalidBudget(): never {
  throw new TeamError(
    400,
    'invalid_budget',
    `Budget must be greater than 0 and at most ${MAX_MONTHLY_BUDGET_USD}; alert percent an integer from 1 to 100`,
  );
}

/** Orçamento mensal do agente (`null` remove). Sem `alertPercent`, mantém o limiar atual. */
export async function setAgentBudget(
  db: Db,
  orgId: string,
  agentId: string,
  input: { monthlyBudgetUsd: number | null; alertPercent?: number },
): Promise<AgentBudgetSettings> {
  const { monthlyBudgetUsd, alertPercent } = input;
  if (
    monthlyBudgetUsd !== null &&
    (typeof monthlyBudgetUsd !== 'number' ||
      !Number.isFinite(monthlyBudgetUsd) ||
      monthlyBudgetUsd <= 0 ||
      monthlyBudgetUsd > MAX_MONTHLY_BUDGET_USD)
  )
    invalidBudget();
  if (
    alertPercent !== undefined &&
    (!Number.isInteger(alertPercent) || alertPercent < 1 || alertPercent > 100)
  )
    invalidBudget();
  const [row] = await db
    .update(schema.agents)
    .set({
      monthlyBudgetUsd:
        monthlyBudgetUsd === null ? null : String(roundUsd(monthlyBudgetUsd)),
      ...(alertPercent !== undefined
        ? { budgetAlertPercent: alertPercent }
        : {}),
    })
    .where(
      and(
        eq(schema.agents.id, agentId),
        eq(schema.agents.orgId, orgId),
        isNull(schema.agents.deletedAt),
      ),
    )
    .returning({
      monthlyBudgetUsd: schema.agents.monthlyBudgetUsd,
      alertPercent: schema.agents.budgetAlertPercent,
    });
  if (!row) throw new TeamError(404, 'not_found', 'Agent not found');
  return {
    agentId,
    monthlyBudgetUsd:
      row.monthlyBudgetUsd === null ? null : Number(row.monthlyBudgetUsd),
    alertPercent: row.alertPercent,
  };
}
