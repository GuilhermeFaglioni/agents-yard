/** Passo 12 · 14 (GUI-30): contrato de `GET /api/orgs/:orgId/costs` (espelha `CostReport` do engine). */
export type CostPeriod = 'month' | 'last_month' | '7d' | '30d';
export type BudgetStatus = 'none' | 'ok' | 'projected' | 'warning' | 'over';
/** Passo 12 · 20: o que o motor faz quando o agente estoura um limite. */
export type BudgetMode = 'warn' | 'pause' | 'switch_model';
export type BudgetPauseScope = 'agent' | 'run' | 'org';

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
  /** Passo 12 · 20 (R8). */
  mode: BudgetMode;
  fallbackModel: string | null;
  runBudgetUsd: number | null;
  /** ISO da pausa no mês corrente; `null` quando o agente roda. */
  pausedAt: string | null;
  pausedScope: BudgetPauseScope | null;
};

/** Passo 12 · 20: orçamento mensal da org (gasto de todos os agentes no mês). */
export type OrgBudgetDTO = {
  monthlyBudgetUsd: number | null;
  spentUsd: number;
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
    /** Passo 12 · 20: orçamento mensal da org. */
    org: OrgBudgetDTO;
  };
  alerts: number;
};

/** Campos omitidos mantêm o valor gravado; `switch_model` exige `fallbackModel` (400 `invalid_budget`). */
export type BudgetInput = {
  monthlyBudgetUsd: number | null;
  alertPercent?: number;
  mode?: BudgetMode;
  fallbackModel?: string | null;
  runBudgetUsd?: number | null;
};
export type BudgetSettingsDTO = {
  agentId: string;
  monthlyBudgetUsd: number | null;
  alertPercent: number;
  mode: BudgetMode;
  fallbackModel: string | null;
  runBudgetUsd: number | null;
};
