import type { AgentBudgetDTO, CostPeriod, CostReportDTO } from './types';

/** Passo 12 · 14: formatação e derivações do painel de custo (puro, sem React). */
export const COST_PERIODS: readonly CostPeriod[] = [
  'month',
  'last_month',
  '7d',
  '30d',
];
export const costsKey = (orgId: string, period: CostPeriod) =>
  ['costs', orgId, period] as const;
/** Recarga do painel e do contador da lateral (o uso entra no fim de cada turno). */
export const COSTS_REFRESH_MS = 60_000;

/** Dólar no formato do idioma; abaixo de 1 mostra até 4 casas para não virar "0,00". */
export function formatUsd(value: number, language: string) {
  const small = Math.abs(value) > 0 && Math.abs(value) < 1;
  return new Intl.NumberFormat(language, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: small ? 4 : 2,
  }).format(value);
}

export function formatTokens(value: number, language: string) {
  return new Intl.NumberFormat(language, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatPercent(ratio: number, language: string) {
  return new Intl.NumberFormat(language, {
    style: 'percent',
    maximumFractionDigits: ratio > 0 && ratio < 0.01 ? 1 : 0,
  }).format(ratio);
}

/** Dia civil `AAAA-MM-DD` curto ("3 de mar."), sem mudar de dia pelo fuso de quem vê. */
export function formatDay(day: string, language: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(language, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function formatMonth(month: string, language: string) {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString(language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Largura da barra em % do maior valor, entre 0 e 100. */
export function barPercent(value: number, max: number) {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(100, (value / max) * 100);
}

const ALERT_ORDER: Record<string, number> = {
  over: 0,
  warning: 1,
  projected: 2,
};

/** Agentes em alerta: estourou, passou do limiar, vai estourar (nessa ordem). */
export function alertList(report: CostReportDTO): AgentBudgetDTO[] {
  return report.budget.agents
    .filter((a) => a.status in ALERT_ORDER)
    .sort(
      (a, b) => (ALERT_ORDER[a.status] ?? 9) - (ALERT_ORDER[b.status] ?? 9),
    );
}

/** Converte o campo do diálogo: vazio = sem orçamento; aceita vírgula decimal. */
export function parseBudgetField(text: string): number | null | 'invalid' {
  const clean = text.trim().replace(/\s/g, '').replace(',', '.');
  if (!clean) return null;
  const value = Number(clean);
  if (!Number.isFinite(value) || value <= 0 || value > 1_000_000)
    return 'invalid';
  return value;
}

export function parseAlertField(text: string): number | 'invalid' {
  const value = Number(text.trim());
  if (!Number.isInteger(value) || value < 1 || value > 100) return 'invalid';
  return value;
}
