/** Passo 12 · 14 (GUI-30): contrato de `GET /api/orgs/:orgId/costs` (espelha `CostReport` do engine). */
export type CostPeriod = 'month' | 'last_month' | '7d' | '30d';
export type BudgetStatus = 'none' | 'ok' | 'projected' | 'warning' | 'over';

export type CostTotalsDTO = {
  costUsd: number;
  apiCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  runs: number;
};

export type AgentBudgetDTO = {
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

export type CostReportDTO = {
  currency: 'USD';
  timezone: string;
  period: CostPeriod | 'custom';
  from: string;
  to: string;
  scope: 'all' | 'own';
  totals: CostTotalsDTO;
  byAgent: Array<
    CostTotalsDTO & {
      agentId: string | null;
      name: string | null;
      handle: string | null;
      deleted: boolean;
    }
  >;
  byTeam: Array<CostTotalsDTO & { teamId: string | null; name: string | null }>;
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
    agents: AgentBudgetDTO[];
  };
  alerts: number;
};

export type BudgetInput = {
  monthlyBudgetUsd: number | null;
  alertPercent?: number;
};
export type BudgetSettingsDTO = {
  agentId: string;
  monthlyBudgetUsd: number | null;
  alertPercent: number;
};
