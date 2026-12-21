import type {
  AgentBudgetDTO,
  BudgetInput,
  BudgetSettingsDTO,
  BudgetStatus,
  CostPeriod,
  CostReportDTO,
} from '../costs/types';
import { ApiError } from './api';

type FakeAgent = {
  agentId: string;
  name: string;
  handle: string;
  spentUsd: number;
  monthlyBudgetUsd: number | null;
  alertPercent: number;
  mode: AgentBudgetDTO['mode'];
  fallbackModel: string | null;
  runBudgetUsd: number | null;
  pausedAt: string | null;
  pausedScope: AgentBudgetDTO['pausedScope'];
};

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const round = (v: number) => Math.round(v * 10_000) / 10_000;

function statusOf(
  spent: number,
  projected: number,
  budget: number | null,
  alertPercent: number,
): BudgetStatus {
  if (budget === null) return 'none';
  if (spent >= budget) return 'over';
  if ((spent / budget) * 100 >= alertPercent) return 'warning';
  if (projected > budget) return 'projected';
  return 'ok';
}

const validLimit = (v: unknown) =>
  v === null || (typeof v === 'number' && v > 0 && v <= 1_000_000);

/**
 * Custos de demonstração (passo 12 · 14 e 12 · 20) para `VITE_FAKE_DEMO=1` e testes: um agente pausado
 * pelo orçamento, um que troca de modelo e um que só avisa; orçamento da org definido. Mesmo contrato
 * das rotas `/costs`, `/agents/:id/budget`, `/budget/resume` e `/orgs/:id/budget`.
 */
export function createFakeCosts() {
  const now = new Date();
  const dayOfMonth = now.getDate();
  const daysInMonth = new Date(
    now.getFullYear(),
    now.getMonth() + 1,
    0,
  ).getDate();
  const agents: FakeAgent[] = [
    {
      agentId: 'a1',
      name: 'Yardie',
      handle: 'yardie',
      spentUsd: 21.4,
      monthlyBudgetUsd: 20,
      alertPercent: 80,
      mode: 'pause',
      fallbackModel: null,
      runBudgetUsd: null,
      pausedAt: new Date(now.getTime() - 2 * 3_600_000).toISOString(),
      pausedScope: 'agent',
    },
    {
      agentId: 'a2',
      name: 'Revisor',
      handle: 'revisor',
      spentUsd: 6.85,
      monthlyBudgetUsd: 15,
      alertPercent: 80,
      mode: 'switch_model',
      fallbackModel: 'claude-haiku-5-5',
      runBudgetUsd: 0.5,
      pausedAt: null,
      pausedScope: null,
    },
    {
      agentId: 'a3',
      name: 'Renato Augusto',
      handle: 'teste',
      spentUsd: 1.2,
      monthlyBudgetUsd: null,
      alertPercent: 80,
      mode: 'warn',
      fallbackModel: null,
      runBudgetUsd: null,
      pausedAt: null,
      pausedScope: null,
    },
  ];
  let orgBudgetUsd: number | null = 60;

  const row = (a: FakeAgent): AgentBudgetDTO => {
    const projectedUsd = round((a.spentUsd / dayOfMonth) * daysInMonth);
    const budget = a.monthlyBudgetUsd;
    return {
      agentId: a.agentId,
      name: a.name,
      handle: a.handle,
      monthlyBudgetUsd: budget,
      alertPercent: a.alertPercent,
      spentUsd: a.spentUsd,
      projectedUsd,
      remainingUsd: budget === null ? null : round(budget - a.spentUsd),
      usedPercent: budget === null ? null : round((a.spentUsd / budget) * 100),
      status: statusOf(a.spentUsd, projectedUsd, budget, a.alertPercent),
      mode: a.mode,
      fallbackModel: a.fallbackModel,
      runBudgetUsd: a.runBudgetUsd,
      pausedAt: a.pausedAt,
      pausedScope: a.pausedScope,
    };
  };

  const report = (period: CostPeriod): CostReportDTO => {
    const rows = agents.map(row);
    const spent = round(agents.reduce((s, a) => s + a.spentUsd, 0));
    const days = Math.min(dayOfMonth, 30);
    const byDay = Array.from({ length: days }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth(), i + 1);
      // curva fixa (sem aleatório) para a captura não mudar entre execuções
      const weight = [3, 0, 2, 5, 1, 4, 6][i % 7] ?? 1;
      return { day: isoDay(d), costUsd: weight };
    });
    const weights = byDay.reduce((s, d) => s + d.costUsd, 0) || 1;
    for (const d of byDay) d.costUsd = round((d.costUsd / weights) * spent);
    const totalsOf = (costUsd: number) => ({
      costUsd,
      apiCostUsd: round(costUsd * 0.8),
      inputTokens: Math.round(costUsd * 90_000),
      outputTokens: Math.round(costUsd * 12_000),
      cacheReadTokens: Math.round(costUsd * 40_000),
      cacheWriteTokens: 0,
      runs: Math.max(1, Math.round(costUsd * 3)),
    });
    const budgeted = rows.filter((r) => r.monthlyBudgetUsd !== null);
    const budgetUsd = budgeted.reduce(
      (s, r) => s + (r.monthlyBudgetUsd ?? 0),
      0,
    );
    const budgetSpent = budgeted.reduce((s, r) => s + r.spentUsd, 0);
    const budgetProjected = budgeted.reduce((s, r) => s + r.projectedUsd, 0);
    const orgProjected = round((spent / dayOfMonth) * daysInMonth);
    return {
      currency: 'USD',
      timezone: 'America/Sao_Paulo',
      period,
      from: byDay[0]?.day ?? isoDay(now),
      to: isoDay(now),
      scope: 'all',
      totals: totalsOf(spent),
      byAgent: agents.map((a) => ({
        ...totalsOf(a.spentUsd),
        agentId: a.agentId,
        name: a.name,
        handle: a.handle,
        deleted: false,
      })),
      byTeam: [
        {
          ...totalsOf(round(agents[0]?.spentUsd ?? 0)),
          teamId: 't1',
          name: 'Produto',
        },
      ],
      byDay,
      budget: {
        month: `${now.getFullYear()}-${pad(now.getMonth() + 1)}`,
        dayOfMonth,
        daysInMonth,
        totals: {
          budgetUsd,
          spentUsd: round(budgetSpent),
          projectedUsd: round(budgetProjected),
          remainingUsd: round(budgetUsd - budgetSpent),
        },
        agents: rows,
        org: {
          monthlyBudgetUsd: orgBudgetUsd,
          spentUsd: spent,
          status: statusOf(spent, orgProjected, orgBudgetUsd, 80),
        },
      },
      alerts: rows.filter((r) =>
        ['over', 'warning', 'projected'].includes(r.status),
      ).length,
    };
  };

  const find = (agentId: string) => {
    const a = agents.find((x) => x.agentId === agentId);
    if (!a) throw new ApiError(404, 'not_found');
    return a;
  };
  const invalid = () => new ApiError(400, 'invalid_budget', 'Invalid budget');

  return {
    api: {
      costs: async (_orgId: string, period: CostPeriod) => report(period),
      setAgentBudget: async (
        _orgId: string,
        agentId: string,
        input: BudgetInput,
      ): Promise<BudgetSettingsDTO> => {
        const a = find(agentId);
        const fallback =
          typeof input.fallbackModel === 'string'
            ? input.fallbackModel.trim()
            : input.fallbackModel;
        if (
          !validLimit(input.monthlyBudgetUsd) ||
          (input.runBudgetUsd !== undefined &&
            !validLimit(input.runBudgetUsd)) ||
          fallback === ''
        )
          throw invalid();
        const mode = input.mode ?? a.mode;
        const nextFallback =
          fallback === undefined ? a.fallbackModel : fallback;
        if (mode === 'switch_model' && !nextFallback) throw invalid();
        a.monthlyBudgetUsd = input.monthlyBudgetUsd;
        if (input.alertPercent !== undefined)
          a.alertPercent = input.alertPercent;
        a.mode = mode;
        a.fallbackModel = nextFallback;
        if (input.runBudgetUsd !== undefined)
          a.runBudgetUsd = input.runBudgetUsd;
        return {
          agentId,
          monthlyBudgetUsd: a.monthlyBudgetUsd,
          alertPercent: a.alertPercent,
          mode: a.mode,
          fallbackModel: a.fallbackModel,
          runBudgetUsd: a.runBudgetUsd,
        };
      },
      resumeAgentBudget: async (_orgId: string, agentId: string) => {
        const a = find(agentId);
        a.pausedAt = null;
        a.pausedScope = null;
      },
      setOrgBudget: async (_orgId: string, monthlyBudgetUsd: number | null) => {
        if (!validLimit(monthlyBudgetUsd)) throw invalid();
        orgBudgetUsd = monthlyBudgetUsd;
        return { monthlyBudgetUsd };
      },
    },
  };
}
