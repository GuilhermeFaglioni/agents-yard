import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { localToday, roundUsd } from './costs';

/**
 * Passo 12 · 20 (GUI-45): orçamento que bloqueia. Antes de cada turno o motor grava uma reserva da run
 * (`budget_reservations`) e checa três limites: por execução (uso da run), mensal do agente e mensal da org.
 * O mês segue o fuso da org, como no painel de Custos (`costs.ts`). O acerto apaga a reserva na mesma
 * transação que grava o uso real.
 */
export const DEFAULT_TURN_RESERVE_USD = 0.5;
export const RESERVATION_TTL_MS = 60 * 60 * 1000;
const RESERVATION_SAMPLE_RUNS = 20;

export type BudgetMode = 'warn' | 'pause' | 'switch_model';
export type BudgetScope = 'run' | 'agent' | 'org';
export const BUDGET_MODES: readonly BudgetMode[] = [
  'warn',
  'pause',
  'switch_model',
];

type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;
type Limits = Record<BudgetScope, number | null>;
export type BudgetSnapshot = {
  timezone: string;
  limits: Limits;
  /** Gasto que já conta antes do turno: uso gravado e, no agente e na org, reservas ativas de outras runs. */
  base: Record<BudgetScope, number>;
  /** Reserva desta run (o que se espera que o turno gaste). */
  reservationUsd: number;
};

const num = (value: string | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

async function orgTimezone(db: Executor, orgId: string) {
  const [org] = await db
    .select({ timezone: schema.organizations.timezone })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  return org?.timezone ?? 'UTC';
}

function inMonth(timezone: string, now: Date) {
  const today = localToday(now, timezone);
  const monthStart = `${today.slice(0, 8)}01`;
  const u = schema.usageRecords;
  return sql`(${u.createdAt} at time zone ${timezone})::date between ${monthStart}::date and ${today}::date`;
}

/** A pausa só vale no mês (fuso da org) em que foi feita (A7). */
export function pausedInMonth(
  pausedAt: Date | null,
  timezone: string,
  now: Date,
): boolean {
  if (!pausedAt) return false;
  return (
    localToday(pausedAt, timezone).slice(0, 7) ===
    localToday(now, timezone).slice(0, 7)
  );
}

/** Média do custo por run do agente no mês (até as 20 últimas runs); sem histórico, US$ 0,50. */
export async function budgetReservationAmount(
  db: Executor,
  input: { orgId: string; agentId: string; now: Date; timezone?: string },
): Promise<number> {
  const timezone = input.timezone ?? (await orgTimezone(db, input.orgId));
  const u = schema.usageRecords;
  const rows = await db
    .select({ costUsd: sql<string>`coalesce(sum(${u.costUsd}), 0)::text` })
    .from(u)
    .where(
      and(
        eq(u.orgId, input.orgId),
        eq(u.agentId, input.agentId),
        isNotNull(u.runId),
        inMonth(timezone, input.now),
      ),
    )
    .groupBy(u.runId)
    .orderBy(desc(sql`max(${u.createdAt})`))
    .limit(RESERVATION_SAMPLE_RUNS);
  if (!rows.length) return DEFAULT_TURN_RESERVE_USD;
  const total = rows.reduce((sum, row) => sum + Number(row.costUsd), 0);
  return roundUsd(total / rows.length);
}

/** Grava (ou renova) a reserva da run antes do turno; devolve o valor reservado. */
export async function reserveRunBudget(
  db: Executor,
  input: {
    orgId: string;
    agentId: string;
    runId: string;
    now: Date;
    timezone?: string;
  },
): Promise<number> {
  const amount = await budgetReservationAmount(db, input);
  await db
    .insert(schema.budgetReservations)
    .values({
      id: newId(),
      orgId: input.orgId,
      agentId: input.agentId,
      runId: input.runId,
      amountUsd: String(amount),
      createdAt: input.now,
    })
    .onConflictDoUpdate({
      target: schema.budgetReservations.runId,
      set: { amountUsd: String(amount), createdAt: input.now },
    });
  return amount;
}

/** Acerto: a reserva some (sucesso, falha ou aborto). */
export async function settleRunBudget(db: Executor, runId: string) {
  await db
    .delete(schema.budgetReservations)
    .where(eq(schema.budgetReservations.runId, runId));
}

/** Gasto e limites que valem para um turno da run, lidos uma vez antes do turno. */
export async function loadBudgetSnapshot(
  db: Executor,
  input: { orgId: string; agentId: string; runId: string; now: Date },
): Promise<BudgetSnapshot> {
  const { orgId, agentId, runId, now } = input;
  const [org] = await db
    .select({
      timezone: schema.organizations.timezone,
      monthlyBudgetUsd: schema.organizations.monthlyBudgetUsd,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, orgId));
  const timezone = org?.timezone ?? 'UTC';
  const [agent] = await db
    .select({
      monthlyBudgetUsd: schema.agents.monthlyBudgetUsd,
      runBudgetUsd: schema.agents.runBudgetUsd,
    })
    .from(schema.agents)
    .where(eq(schema.agents.id, agentId));
  const u = schema.usageRecords;
  const sum = sql<string>`coalesce(sum(${u.costUsd}), 0)::text`;
  const [runUsage] = await db
    .select({ costUsd: sum })
    .from(u)
    .where(eq(u.runId, runId));
  const [monthUsage] = await db
    .select({
      org: sum,
      agent: sql<string>`coalesce(sum(case when ${u.agentId} = ${agentId} then ${u.costUsd} else 0 end), 0)::text`,
    })
    .from(u)
    .where(and(eq(u.orgId, orgId), inMonth(timezone, now)));
  const r = schema.budgetReservations;
  const [reserved] = await db
    .select({
      org: sql<string>`coalesce(sum(case when ${r.runId} <> ${runId} then ${r.amountUsd} else 0 end), 0)::text`,
      agent: sql<string>`coalesce(sum(case when ${r.runId} <> ${runId} and ${r.agentId} = ${agentId} then ${r.amountUsd} else 0 end), 0)::text`,
      own: sql<string>`coalesce(sum(case when ${r.runId} = ${runId} then ${r.amountUsd} else 0 end), 0)::text`,
    })
    .from(r)
    .where(
      and(
        eq(r.orgId, orgId),
        gt(r.createdAt, new Date(now.getTime() - RESERVATION_TTL_MS)),
      ),
    );
  return {
    timezone,
    limits: {
      run: num(agent?.runBudgetUsd),
      agent: num(agent?.monthlyBudgetUsd),
      org: num(org?.monthlyBudgetUsd),
    },
    base: {
      run: roundUsd(Number(runUsage?.costUsd ?? 0)),
      agent: roundUsd(
        Number(monthUsage?.agent ?? 0) + Number(reserved?.agent ?? 0),
      ),
      org: roundUsd(Number(monthUsage?.org ?? 0) + Number(reserved?.org ?? 0)),
    },
    reservationUsd: roundUsd(Number(reserved?.own ?? 0)),
  };
}

/**
 * Primeiro escopo estourado (run, agente, org) se o turno gastar `turnUsd` além do que já conta. Antes do
 * turno, `turnUsd` é a reserva; durante, é o custo real recebido no turno. Já no limite também estoura.
 */
export function exceededBudgetScope(
  snapshot: BudgetSnapshot,
  turnUsd: number,
): BudgetScope | null {
  for (const scope of ['run', 'agent', 'org'] as const) {
    const limit = snapshot.limits[scope];
    if (limit === null) continue;
    const base = snapshot.base[scope];
    if (base >= limit || roundUsd(base + turnUsd) > limit) return scope;
  }
  return null;
}

/** Checagem antes do turno (R1): gasto do mês + reservas de outras runs + a reserva desta. */
export async function checkRunBudget(
  db: Executor,
  input: { orgId: string; agentId: string; runId: string; now: Date },
): Promise<{ exceeded: BudgetScope | null; snapshot: BudgetSnapshot }> {
  const snapshot = await loadBudgetSnapshot(db, input);
  return {
    exceeded: exceededBudgetScope(snapshot, snapshot.reservationUsd),
    snapshot,
  };
}

/**
 * Pausa o agente pelo orçamento. Só grava se ele não estiver pausado neste mês (uma pausa de mês anterior
 * é substituída). Devolve `true` quando pausou agora.
 */
export async function pauseAgentForBudget(
  db: Executor,
  input: { orgId: string; agentId: string; scope: BudgetScope; now: Date },
): Promise<boolean> {
  const timezone = await orgTimezone(db, input.orgId);
  const a = schema.agents;
  const today = localToday(input.now, timezone);
  const monthStart = `${today.slice(0, 8)}01`;
  const rows = await db
    .update(a)
    .set({ budgetPausedAt: input.now, budgetPausedScope: input.scope })
    .where(
      and(
        eq(a.id, input.agentId),
        eq(a.orgId, input.orgId),
        or(
          isNull(a.budgetPausedAt),
          sql`(${a.budgetPausedAt} at time zone ${timezone})::date < ${monthStart}::date`,
        ),
      ),
    )
    .returning({ id: a.id });
  return rows.length > 0;
}

/** Tira a pausa do orçamento. Devolve `true` se o agente existia (e não foi apagado). */
export async function resumeAgentBudget(
  db: Executor,
  orgId: string,
  agentId: string,
): Promise<boolean> {
  const a = schema.agents;
  const rows = await db
    .update(a)
    .set({ budgetPausedAt: null, budgetPausedScope: null })
    .where(and(eq(a.id, agentId), eq(a.orgId, orgId), isNull(a.deletedAt)))
    .returning({ id: a.id });
  return rows.length > 0;
}
