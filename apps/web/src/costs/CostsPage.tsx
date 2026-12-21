import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import {
  ArrowLeftRight,
  Bell,
  Check,
  CircleAlert,
  CirclePause,
  Coins,
  type LucideIcon,
  Minus,
  Play,
  TrendingUp,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import { MODEL_OPTIONS } from '../team/validate';
import { Button } from '../ui/Button';
import { FormDialog } from '../ui/FormDialog';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import {
  alertList,
  barPercent,
  COST_PERIODS,
  COSTS_REFRESH_MS,
  costsKey,
  formatDay,
  formatMonth,
  formatPercent,
  formatTokens,
  formatUsd,
  parseAlertField,
  parseBudgetField,
} from './model';
import type {
  AgentBudgetDTO,
  BudgetMode,
  BudgetPauseScope,
  BudgetStatus,
  CostPeriod,
  CostReportDTO,
  OrgBudgetDTO,
} from './types';

const route = getRouteApi('/app/costs');

export function CostsPage() {
  const { api, me } = route.useRouteContext();
  const org = me.orgs[0];
  return (
    <CostsView
      api={api}
      orgId={org?.id ?? ''}
      isOwner={org?.role === 'owner'}
    />
  );
}

const PERIOD_LABEL: Record<CostPeriod, string> = {
  month: 'costsPeriodMonth',
  last_month: 'costsPeriodLastMonth',
  '7d': 'costsPeriod7d',
  '30d': 'costsPeriod30d',
};

/**
 * Passo 12 · 14 (GUI-30): gasto por agente, time e dia; orçamento do mês e alertas.
 * Passo 12 · 20 (GUI-45): modo ao estourar, pausa com "Retomar" e orçamento da org (só owner edita).
 */
export function CostsView({
  api,
  orgId,
  isOwner = false,
}: {
  api: ChatApi;
  orgId: string;
  isOwner?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [period, setPeriod] = useState<CostPeriod>('month');
  const load = api.costs?.bind(api);
  const costs = useQuery({
    queryKey: costsKey(orgId, period),
    queryFn: () => (load as NonNullable<ChatApi['costs']>)(orgId, period),
    enabled: !!orgId && !!load,
    refetchInterval: COSTS_REFRESH_MS,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
  });
  const report = costs.data;

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            <Coins size={16} aria-hidden="true" />
          </span>{' '}
          {t('costsTitle')}
        </h2>
      </header>
      <div className="ay-scroll">
        <div className="ay-cost-page">
          <p className="ay-cost-lead">
            {t('costsLead')}
            {report && (
              <>
                {' '}
                {t(report.scope === 'all' ? 'costsScopeAll' : 'costsScopeOwn')}
              </>
            )}
          </p>
          {!load ? (
            <div className="ay-banner info" role="note">
              {t('costsUnavailable')}
            </div>
          ) : (
            <>
              <div className="ay-cost-toolbar">
                <SegmentedControl
                  ariaLabel={t('costsPeriodLabel')}
                  idPrefix="costs"
                  items={COST_PERIODS.map((id) => ({
                    id,
                    label: t(PERIOD_LABEL[id]),
                  }))}
                  value={period}
                  onChange={(id) => setPeriod(id as CostPeriod)}
                />
                {report && (
                  <span className="ay-cost-range">
                    {t('costsRange', {
                      from: formatDay(report.from, lang),
                      to: formatDay(report.to, lang),
                    })}
                  </span>
                )}
              </div>
              <div
                role="tabpanel"
                id={`costs-view-${period}`}
                aria-labelledby={`costs-tab-${period}`}
                aria-busy={costs.isFetching}
                className="ay-cost-body"
              >
                {costs.isError && !report ? (
                  <div className="ay-cost-err" role="alert">
                    <span aria-hidden="true">⚠</span>
                    <span className="grow">{t('costsLoadFailed')}</span>
                    <Button size="sm" onClick={() => void costs.refetch()}>
                      <span aria-hidden="true">↻</span> {t('retry')}
                    </Button>
                  </div>
                ) : !report ? (
                  <div
                    className="ay-cost-skel"
                    role="status"
                    aria-busy="true"
                    aria-label={t('loading')}
                  >
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} height={88} radius={14} />
                    ))}
                  </div>
                ) : (
                  <CostsReport
                    api={api}
                    orgId={orgId}
                    report={report}
                    isOwner={isOwner}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function CostsReport({
  api,
  orgId,
  report,
  isOwner,
}: {
  api: ChatApi;
  orgId: string;
  report: CostReportDTO;
  isOwner: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const usd = (v: number) => formatUsd(v, lang);
  const empty = report.totals.costUsd === 0 && report.byAgent.length === 0;
  const { budget } = report;
  return (
    <>
      <OrgBudget
        api={api}
        orgId={orgId}
        month={budget.month}
        org={budget.org}
        canEdit={isOwner && !!api.setOrgBudget}
      />
      <AlertsBanner report={report} />
      {empty ? (
        <div className="ay-state">
          <div className="big" aria-hidden="true">
            <Coins size={30} aria-hidden="true" />
          </div>
          <h3>{t('costsEmptyTitle')}</h3>
          <p>{t('costsEmptyBody')}</p>
        </div>
      ) : (
        <>
          <section aria-label={t('costsSummary')}>
            <dl className="ay-cost-stats">
              <div>
                <dt>{t('costsTotal')}</dt>
                <dd className="num">{usd(report.totals.costUsd)}</dd>
                <dd className="sub">
                  {t('costsApiPart', { value: usd(report.totals.apiCostUsd) })}
                  {' · '}
                  {t('costsRuns', { count: report.totals.runs })}
                </dd>
              </div>
              <div>
                <dt>{t('costsTokens')}</dt>
                <dd className="num">
                  {formatTokens(
                    report.totals.inputTokens +
                      report.totals.outputTokens +
                      report.totals.cacheReadTokens +
                      report.totals.cacheWriteTokens,
                    lang,
                  )}
                </dd>
                <dd className="sub">
                  {t('costsTokensValue', {
                    input: formatTokens(report.totals.inputTokens, lang),
                    output: formatTokens(report.totals.outputTokens, lang),
                  })}
                </dd>
              </div>
            </dl>
          </section>
          <DailyChart report={report} />
          <div className="ay-cost-split">
            <CostBars
              title={t('costsByAgent')}
              total={report.totals.costUsd}
              rows={report.byAgent.map((a) => ({
                key: a.agentId ?? 'none',
                label:
                  a.agentId === null
                    ? t('costsNoAgent')
                    : a.deleted
                      ? t('costsDeleted', { name: a.name })
                      : (a.name ?? ''),
                costUsd: a.costUsd,
              }))}
            />
            <CostBars
              title={t('costsByTeam')}
              hint={t('costsByTeamHint')}
              total={report.totals.costUsd}
              rows={report.byTeam.map((team) => ({
                key: team.teamId ?? 'none',
                label:
                  team.teamId === null ? t('costsNoTeam') : (team.name ?? ''),
                costUsd: team.costUsd,
              }))}
            />
          </div>
        </>
      )}
      <section className="ay-cost-section">
        <dl className="ay-cost-stats">
          <div>
            <dt>{t('costsBudgetTotal')}</dt>
            <dd className="num">
              {budget.totals.budgetUsd > 0
                ? usd(budget.totals.budgetUsd)
                : t('costsBudgetNone')}
            </dd>
          </div>
          {budget.totals.budgetUsd > 0 && (
            <>
              <div>
                <dt>{t('costsRemaining')}</dt>
                <dd className="num">{usd(budget.totals.remainingUsd)}</dd>
              </div>
              <div>
                <dt>{t('costsProjection')}</dt>
                <dd className="num">{usd(budget.totals.projectedUsd)}</dd>
                <dd className="sub">
                  {t('costsProjectionHint', {
                    day: budget.dayOfMonth,
                    days: budget.daysInMonth,
                  })}
                </dd>
              </div>
            </>
          )}
        </dl>
        <BudgetTable api={api} orgId={orgId} report={report} />
      </section>
    </>
  );
}

const STATUS_ICON: Record<BudgetStatus, LucideIcon> = {
  none: Minus,
  ok: Check,
  projected: TrendingUp,
  warning: CircleAlert,
  over: X,
};

function StatusIcon({ status }: { status: BudgetStatus }) {
  const Icon = STATUS_ICON[status];
  return <Icon size={14} aria-hidden="true" />;
}

function AlertsBanner({ report }: { report: CostReportDTO }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const usd = (v: number) => formatUsd(v, i18n.language);
  const alerts = alertList(report);
  if (!alerts.length) return null;
  const text = (a: AgentBudgetDTO) => {
    const budget = usd(a.monthlyBudgetUsd ?? 0);
    if (a.status === 'over')
      return t('costsAlertOver', {
        name: a.name,
        spent: usd(a.spentUsd),
        budget,
      });
    if (a.status === 'warning')
      return t('costsAlertWarning', {
        name: a.name,
        percent: a.alertPercent,
        spent: usd(a.spentUsd),
        budget,
      });
    return t('costsAlertProjected', {
      name: a.name,
      projected: usd(a.projectedUsd),
      budget,
    });
  };
  return (
    <section className="ay-cost-alerts" aria-labelledby={id}>
      <h3 id={id}>
        <TriangleAlert size={16} aria-hidden="true" />{' '}
        {t('costsAlertsTitle', { count: alerts.length })}
      </h3>
      <ul>
        {alerts.map((a) => (
          <li key={a.agentId} data-status={a.status}>
            <span className="ico" aria-hidden="true">
              <StatusIcon status={a.status} />
            </span>
            <span>{text(a)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DailyChart({ report }: { report: CostReportDTO }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const id = useId();
  const [table, setTable] = useState(false);
  const days = report.byDay;
  const max = Math.max(0, ...days.map((d) => d.costUsd));
  const top = days.reduce<(typeof days)[number] | null>(
    (best, d) => (d.costUsd > (best?.costUsd ?? 0) ? d : best),
    null,
  );
  const total = days.reduce((sum, d) => sum + d.costUsd, 0);
  const summary = top
    ? t('costsDailySummary', {
        total: formatUsd(total, lang),
        days: days.length,
        value: formatUsd(top.costUsd, lang),
        day: formatDay(top.day, lang),
      })
    : t('costsDailyNone', { days: days.length });
  return (
    <figure className="ay-cost-chart" aria-labelledby={`${id}-h`}>
      <figcaption>
        <h3 id={`${id}-h`}>{t('costsDaily')}</h3>
        <p>{summary}</p>
      </figcaption>
      <div className="ay-cost-plot" aria-hidden="true">
        <span className="ay-cost-ymax">{formatUsd(max, lang)}</span>
        <ol className="ay-cost-days">
          {days.map((d) => (
            <li
              key={d.day}
              title={`${formatDay(d.day, lang)}: ${formatUsd(d.costUsd, lang)}`}
              data-zero={d.costUsd === 0 || undefined}
              data-top={d === top || undefined}
            >
              <span style={{ height: `${barPercent(d.costUsd, max)}%` }} />
            </li>
          ))}
        </ol>
        <div className="ay-cost-xaxis">
          <span>{days[0] ? formatDay(days[0].day, lang) : ''}</span>
          <span>
            {days.at(-1) ? formatDay(days.at(-1)?.day ?? '', lang) : ''}
          </span>
        </div>
      </div>
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={table}
        aria-controls={`${id}-table`}
        onClick={() => setTable(!table)}
      >
        {t(table ? 'costsHideTable' : 'costsShowTable')}
      </Button>
      {table && (
        <table id={`${id}-table`} className="ay-cost-table">
          <caption className="sr-only">{t('costsDaily')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('costsColDay')}</th>
              <th scope="col">{t('costsColCost')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <th scope="row">{formatDay(d.day, lang)}</th>
                <td className="num">{formatUsd(d.costUsd, lang)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}

function CostBars({
  title,
  hint,
  total,
  rows,
}: {
  title: string;
  hint?: string;
  total: number;
  rows: { key: string; label: string; costUsd: number }[];
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const id = useId();
  const max = Math.max(0, ...rows.map((r) => r.costUsd));
  return (
    <section className="ay-cost-section">
      <h3 id={id}>{title}</h3>
      {hint && <p className="ay-cost-hint">{hint}</p>}
      <ul className="ay-cost-bars" aria-labelledby={id}>
        {rows.map((r) => (
          <li key={r.key}>
            <span className="name">{r.label}</span>
            <span className="track" aria-hidden="true">
              <span
                className="bar"
                style={{ width: `${barPercent(r.costUsd, max)}%` }}
              />
            </span>
            <span className="num">{formatUsd(r.costUsd, lang)}</span>
            <span className="share">
              {t('costsShare', {
                percent: formatPercent(total > 0 ? r.costUsd / total : 0, lang),
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatusTag({
  status,
  alertPercent,
}: {
  status: BudgetStatus;
  alertPercent: number;
}) {
  const { t } = useTranslation();
  const label =
    status === 'warning'
      ? t('costsStatusWarning', { percent: alertPercent })
      : t(
          {
            none: 'costsStatusNone',
            ok: 'costsStatusOk',
            projected: 'costsStatusProjected',
            over: 'costsStatusOver',
          }[status],
        );
  const icon = (
    <span className="ico" aria-hidden="true">
      <StatusIcon status={status} />
    </span>
  );
  if (status === 'none')
    return (
      <span className="ay-cost-none">
        {icon} <span>{label}</span>
      </span>
    );
  const tone = status === 'ok' ? 'ok' : status === 'over' ? 'danger' : 'warn';
  return (
    <Tag tone={tone} data-status={status}>
      {icon} <span>{label}</span>
    </Tag>
  );
}

/** Passo 12 · 20: o modo ao estourar em palavras simples, com ícone ao lado. */
const MODE_LABEL: Record<BudgetMode, string> = {
  warn: 'costsModeWarn',
  pause: 'costsModePause',
  switch_model: 'costsModeSwitch',
};
const MODE_HINT: Record<BudgetMode, string> = {
  warn: 'costsModeWarnHint',
  pause: 'costsModePauseHint',
  switch_model: 'costsModeSwitchHint',
};
const MODE_ICON: Record<BudgetMode, LucideIcon> = {
  warn: Bell,
  pause: CirclePause,
  switch_model: ArrowLeftRight,
};
const BUDGET_MODES: readonly BudgetMode[] = ['warn', 'pause', 'switch_model'];
const SCOPE_LABEL: Record<BudgetPauseScope, string> = {
  agent: 'costsPausedScopeAgent',
  run: 'costsPausedScopeRun',
  org: 'costsPausedScopeOrg',
};

function ModeCell({ row }: { row: AgentBudgetDTO }) {
  const { t, i18n } = useTranslation();
  const mode = row.mode ?? 'warn';
  const Icon = MODE_ICON[mode];
  return (
    <div className="ay-cost-mode" data-mode={mode}>
      <span className="label">
        <Icon size={14} aria-hidden="true" />
        <span>{t(MODE_LABEL[mode])}</span>
      </span>
      {mode === 'switch_model' && row.fallbackModel && (
        <span className="model">{row.fallbackModel}</span>
      )}
      {row.runBudgetUsd !== null && row.runBudgetUsd !== undefined && (
        <span className="sub">
          {t('costsRunLimit', {
            value: formatUsd(row.runBudgetUsd, i18n.language),
          })}
        </span>
      )}
    </div>
  );
}

function PausedTag({ scope }: { scope: BudgetPauseScope | null }) {
  const { t } = useTranslation();
  return (
    <span className="ay-cost-paused">
      <Tag tone="danger" data-paused="true">
        <CirclePause size={14} aria-hidden="true" />{' '}
        <span>{t('costsPaused')}</span>
      </Tag>
      {scope && <span className="sub">{t(SCOPE_LABEL[scope])}</span>}
    </span>
  );
}

function ResumeButton({
  api,
  orgId,
  row,
}: {
  api: ChatApi;
  orgId: string;
  row: AgentBudgetDTO;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="primary"
      loading={busy}
      aria-label={t('costsResumeAria', { name: row.name })}
      onClick={async () => {
        if (!api.resumeAgentBudget) return;
        setBusy(true);
        try {
          await api.resumeAgentBudget(orgId, row.agentId);
          await qc.invalidateQueries({ queryKey: ['costs', orgId] });
          toast.push({ tone: 'ok', text: t('costsResumed') });
        } catch {
          toast.push({ tone: 'bad', text: t('costsResumeFailed') });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Play size={14} aria-hidden="true" /> {t('costsResume')}
    </Button>
  );
}

function BudgetTable({
  api,
  orgId,
  report,
}: {
  api: ChatApi;
  orgId: string;
  report: CostReportDTO;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const usd = (v: number) => formatUsd(v, lang);
  const id = useId();
  const [editing, setEditing] = useState<AgentBudgetDTO | null>(null);
  // O relatório só traz agentes que a pessoa vê; a API recusa (403) quem não gerencia.
  const canEdit = !!api.setAgentBudget;
  const canResume = !!api.resumeAgentBudget;
  const rows = report.budget.agents;
  const withActions =
    canEdit || (canResume && rows.some((row) => !!row.pausedAt));
  return (
    <>
      <h3 id={id}>
        {t('costsBudgetTitle', {
          month: formatMonth(report.budget.month, lang),
        })}
      </h3>
      <p className="ay-cost-hint">{t('costsBudgetHint')}</p>
      <div className="ay-cost-tablewrap">
        <table className="ay-cost-table ay-cost-budget" aria-labelledby={id}>
          <thead>
            <tr>
              <th scope="col">{t('costsColAgent')}</th>
              <th scope="col">{t('costsColSpent')}</th>
              <th scope="col">{t('costsColBudget')}</th>
              <th scope="col">{t('costsColProjection')}</th>
              <th scope="col">{t('costsColStatus')}</th>
              <th scope="col">{t('costsColMode')}</th>
              {withActions && <th scope="col">{t('costsColActions')}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.agentId}
                data-status={row.status}
                data-paused={row.pausedAt ? 'true' : undefined}
              >
                <th scope="row">
                  <span className="name">{row.name}</span>
                  <span className="handle">@{row.handle}</span>
                </th>
                <td>
                  {row.monthlyBudgetUsd !== null ? (
                    <BudgetMeter row={row} />
                  ) : (
                    <span className="num">{usd(row.spentUsd)}</span>
                  )}
                </td>
                <td className="num">
                  {row.monthlyBudgetUsd !== null
                    ? usd(row.monthlyBudgetUsd)
                    : t('costsNoBudget')}
                </td>
                <td className="num">{usd(row.projectedUsd)}</td>
                <td>
                  <div className="ay-cost-statuscell">
                    <StatusTag
                      status={row.status}
                      alertPercent={row.alertPercent}
                    />
                    {row.pausedAt && (
                      <PausedTag scope={row.pausedScope ?? null} />
                    )}
                  </div>
                </td>
                <td>
                  <ModeCell row={row} />
                </td>
                {withActions && (
                  <td>
                    <div className="ay-cost-actions">
                      {canResume && row.pausedAt && (
                        <ResumeButton api={api} orgId={orgId} row={row} />
                      )}
                      {canEdit && (
                        <Button
                          size="sm"
                          aria-label={t('costsEditBudgetAria', {
                            name: row.name,
                          })}
                          onClick={() => setEditing(row)}
                        >
                          {t('costsEditBudget')}
                        </Button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <BudgetDialog
          api={api}
          orgId={orgId}
          row={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** Medidor: parte gasta cheia, parte projetada tracejada, marca do limiar; o texto ao lado diz tudo. */
function Meter({
  spentUsd,
  projectedUsd,
  budgetUsd,
  alertPercent,
}: {
  spentUsd: number;
  projectedUsd?: number;
  budgetUsd: number;
  alertPercent?: number;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  return (
    <div className="ay-cost-meter">
      <span className="track" aria-hidden="true">
        {projectedUsd !== undefined && (
          <span
            className="proj"
            style={{ width: `${barPercent(projectedUsd, budgetUsd)}%` }}
          />
        )}
        <span
          className="fill"
          style={{ width: `${barPercent(spentUsd, budgetUsd)}%` }}
        />
        {alertPercent !== undefined && (
          <span className="mark" style={{ left: `${alertPercent}%` }} />
        )}
      </span>
      <span className="num">
        {t('costsMeterLabel', {
          spent: formatUsd(spentUsd, lang),
          budget: formatUsd(budgetUsd, lang),
          percent: formatPercent(
            budgetUsd > 0 ? spentUsd / budgetUsd : 0,
            lang,
          ),
        })}
      </span>
    </div>
  );
}

function BudgetMeter({ row }: { row: AgentBudgetDTO }) {
  return (
    <Meter
      spentUsd={row.spentUsd}
      projectedUsd={row.projectedUsd}
      budgetUsd={row.monthlyBudgetUsd ?? 0}
      alertPercent={row.alertPercent}
    />
  );
}

/** Passo 12 · 20 (R9): orçamento mensal da org no topo; só o owner edita. */
function OrgBudget({
  api,
  orgId,
  month,
  org,
  canEdit,
}: {
  api: ChatApi;
  orgId: string;
  month: string;
  org: OrgBudgetDTO;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const id = useId();
  const [editing, setEditing] = useState(false);
  const budget = org.monthlyBudgetUsd;
  return (
    <section
      className="ay-cost-org"
      aria-labelledby={id}
      data-status={org.status}
    >
      <div className="head">
        <h3 id={id}>
          {t('costsOrgBudgetTitle', { month: formatMonth(month, lang) })}
        </h3>
        {canEdit && (
          <Button size="sm" onClick={() => setEditing(true)}>
            {t('costsOrgBudgetEdit')}
          </Button>
        )}
      </div>
      <p className="ay-cost-hint">{t('costsOrgBudgetHint')}</p>
      {budget !== null ? (
        <div className="body">
          <Meter spentUsd={org.spentUsd} budgetUsd={budget} />
          <StatusTag status={org.status} alertPercent={80} />
        </div>
      ) : (
        <div className="body">
          <span className="ay-cost-none">{t('costsOrgBudgetNone')}</span>
          <span className="num">
            {t('costsOrgBudgetSpent', { spent: formatUsd(org.spentUsd, lang) })}
          </span>
        </div>
      )}
      {editing && (
        <OrgBudgetDialog
          api={api}
          orgId={orgId}
          org={org}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}

function OrgBudgetDialog({
  api,
  orgId,
  org,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  org: OrgBudgetDTO;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [budget, setBudget] = useState(
    org.monthlyBudgetUsd === null ? '' : String(org.monthlyBudgetUsd),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      title={t('costsOrgBudgetDialogTitle')}
      lead={t('costsOrgBudgetDialogLead')}
      onClose={onClose}
      submitLabel={t('costsBudgetSave')}
      cancelLabel={t('cancel')}
      busy={busy}
      error={error ?? undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        const monthlyBudgetUsd = parseBudgetField(budget);
        if (monthlyBudgetUsd === 'invalid') {
          setError(t('costsOrgBudgetInvalid'));
          return;
        }
        if (!api.setOrgBudget) return;
        setBusy(true);
        setError(null);
        try {
          await api.setOrgBudget(orgId, monthlyBudgetUsd);
          await qc.invalidateQueries({ queryKey: ['costs', orgId] });
          toast.push({ tone: 'ok', text: t('costsOrgBudgetSaved') });
          onClose();
        } catch (err) {
          setError(
            t(
              err instanceof ApiError && err.status === 400
                ? 'costsOrgBudgetInvalid'
                : 'costsBudgetFailed',
            ),
          );
          setBusy(false);
        }
      }}
    >
      <label className="ay-label">
        {t('costsBudgetField')}
        <input
          className="ay-field"
          inputMode="decimal"
          // biome-ignore lint/a11y/noAutofocus: o diálogo abre no primeiro campo (README §5)
          autoFocus
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}

function BudgetDialog({
  api,
  orgId,
  row,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  row: AgentBudgetDTO;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const id = useId();
  const [budget, setBudget] = useState(
    row.monthlyBudgetUsd === null ? '' : String(row.monthlyBudgetUsd),
  );
  const [alert, setAlert] = useState(String(row.alertPercent));
  const [mode, setMode] = useState<BudgetMode>(row.mode ?? 'warn');
  const [fallback, setFallback] = useState(row.fallbackModel ?? '');
  const [runBudget, setRunBudget] = useState(
    row.runBudgetUsd === null || row.runBudgetUsd === undefined
      ? ''
      : String(row.runBudgetUsd),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      title={t('costsBudgetDialogTitle', { name: row.name })}
      lead={t('costsBudgetDialogLead')}
      onClose={onClose}
      submitLabel={t('costsBudgetSave')}
      cancelLabel={t('cancel')}
      busy={busy}
      error={error ?? undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        const monthlyBudgetUsd = parseBudgetField(budget);
        const alertPercent = parseAlertField(alert);
        const runBudgetUsd = parseBudgetField(runBudget);
        if (
          monthlyBudgetUsd === 'invalid' ||
          alertPercent === 'invalid' ||
          runBudgetUsd === 'invalid'
        ) {
          setError(t('costsBudgetInvalid'));
          return;
        }
        const fallbackModel = fallback.trim();
        if (mode === 'switch_model' && !fallbackModel) {
          setError(t('costsFallbackRequired'));
          return;
        }
        if (!api.setAgentBudget) return;
        setBusy(true);
        setError(null);
        try {
          await api.setAgentBudget(orgId, row.agentId, {
            monthlyBudgetUsd,
            alertPercent,
            mode,
            // fora de "Trocar de modelo" o modelo gravado fica como está
            ...(mode === 'switch_model' ? { fallbackModel } : {}),
            runBudgetUsd,
          });
          await qc.invalidateQueries({ queryKey: ['costs', orgId] });
          toast.push({ tone: 'ok', text: t('costsBudgetSaved') });
          onClose();
        } catch (err) {
          setError(
            t(
              err instanceof ApiError && err.status === 400
                ? 'costsBudgetRejected'
                : 'costsBudgetFailed',
            ),
          );
          setBusy(false);
        }
      }}
    >
      <label className="ay-label">
        {t('costsBudgetField')}
        <input
          className="ay-field"
          inputMode="decimal"
          // biome-ignore lint/a11y/noAutofocus: o diálogo abre no primeiro campo (README §5)
          autoFocus
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
        />
      </label>
      <label className="ay-label">
        {t('costsAlertField')}
        <input
          className="ay-field"
          type="number"
          inputMode="numeric"
          min={1}
          max={100}
          step={1}
          value={alert}
          onChange={(e) => setAlert(e.target.value)}
        />
      </label>
      <div className="ay-cost-modefield">
        <label className="ay-label">
          {t('costsModeField')}
          <select
            className="ay-field"
            value={mode}
            aria-describedby={`${id}-mode-hint`}
            onChange={(e) => setMode(e.target.value as BudgetMode)}
          >
            {BUDGET_MODES.map((m) => (
              <option key={m} value={m}>
                {t(MODE_LABEL[m])}
              </option>
            ))}
          </select>
        </label>
        <p id={`${id}-mode-hint`} className="ay-cost-hint">
          {t(MODE_HINT[mode])}
        </p>
      </div>
      {mode === 'switch_model' && (
        <label className="ay-label">
          {t('costsFallbackField')}
          <input
            className="ay-field"
            required
            aria-required="true"
            list={`${id}-models`}
            autoComplete="off"
            spellCheck={false}
            value={fallback}
            onChange={(e) => setFallback(e.target.value)}
          />
          <datalist id={`${id}-models`}>
            {MODEL_OPTIONS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </label>
      )}
      <label className="ay-label">
        {t('costsRunBudgetField')}
        <input
          className="ay-field"
          inputMode="decimal"
          value={runBudget}
          onChange={(e) => setRunBudget(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}
