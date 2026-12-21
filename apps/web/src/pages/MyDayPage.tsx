import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useRouter } from '@tanstack/react-router';
import { WhatsappDigestCard } from '../whatsapp/DigestCard';
import {
  CircleAlert,
  CircleCheck,
  CircleDot,
  Hourglass,
  MessageCircleQuestion,
  OctagonAlert,
  PackageCheck,
  RotateCcw,
  Sun,
} from 'lucide-react';
import { type CSSProperties, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import type {
  MyDayBlocked,
  MyDayDTO,
  MyDayGoal,
  MyDayRisk,
  MyDayScope,
} from '../chat/types';
import { ApprovalCard } from '../components/ApprovalCard';
import { QuestionCard } from '../components/QuestionCard';
import { agentRulesKey } from '../rules/cache';
import { panelTabKey, writeString } from '../shell/prefs';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';

// Passo 12 · 13 (GUI-28): "Meu dia". Spec: docs/specs/passo-12/13-meu-dia.md.

const route = getRouteApi('/app/my-day');

/** Chave do cache do "Meu dia"; o tempo real invalida pelo prefixo `['myDay', orgId]`. */
export const myDayKey = (orgId: string, scope?: MyDayScope) =>
  scope ? ['myDay', orgId, scope] : ['myDay', orgId];

export function MyDayPage() {
  const { api, me } = route.useRouteContext();
  const router = useRouter();
  const org = me.orgs[0];
  return (
    <MyDayView
      api={api}
      orgId={org?.id ?? ''}
      isOwner={org?.role === 'owner'}
      userId={me.user.id}
      onNavigate={(href) => router.history.push(href)}
    />
  );
}

type CardError = 'forbidden' | 'failed' | 'ruleLimit';

const RISK: Record<
  MyDayRisk,
  { label: string; hint?: string; tone: 'danger' | 'warn' | 'ok' }
> = {
  blocked: {
    label: 'myDayRiskBlocked',
    hint: 'myDayRiskBlockedHint',
    tone: 'danger',
  },
  stalled: {
    label: 'myDayRiskStalled',
    hint: 'myDayRiskStalledHint',
    tone: 'warn',
  },
  on_track: { label: 'myDayRiskOnTrack', tone: 'ok' },
};

function RiskIcon({ risk }: { risk: MyDayRisk }) {
  if (risk === 'blocked') return <OctagonAlert aria-hidden="true" size={14} />;
  if (risk === 'stalled') return <Hourglass aria-hidden="true" size={14} />;
  return <CircleCheck aria-hidden="true" size={14} />;
}

/** Página sem roteador (testável): o que precisa da pessoa, objetivos e entregas. */
export function MyDayView({
  api,
  orgId,
  isOwner,
  userId,
  onNavigate,
}: {
  api: ChatApi;
  orgId: string;
  isOwner: boolean;
  userId?: string | undefined;
  onNavigate: (href: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [scope, setScope] = useState<MyDayScope>('me');
  const day = useQuery({
    queryKey: myDayKey(orgId, scope),
    queryFn: () => api.myDay(orgId, scope),
    enabled: !!orgId,
  });
  const refresh = () =>
    void qc.invalidateQueries({ queryKey: myDayKey(orgId) });
  const ids = {
    needs: useId(),
    goals: useId(),
    deliveries: useId(),
  };
  const data = day.data;
  const needsCount = data ? data.approvals.length + data.blocked.length : 0;
  const when = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));

  return (
    <>
      <header className="ay-chead">
        <h2>
          <Sun aria-hidden="true" size={18} className="ay-myday-sun" />{' '}
          {t('myDayTitle')}
        </h2>
        <span className="grow" />
        {isOwner && (
          <fieldset className="ay-myday-scope">
            <legend className="sr-only">{t('myDayScopeLabel')}</legend>
            {(['me', 'team'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`ay-btn sm ${scope === value ? 'primary' : 'secondary'}`}
                aria-pressed={scope === value}
                onClick={() => setScope(value)}
              >
                {t(value === 'me' ? 'myDayScopeMe' : 'myDayScopeTeam')}
              </button>
            ))}
          </fieldset>
        )}
      </header>
      <div className="ay-scroll">
        <div className="ay-myday">
          <p className="ay-myday-lead">
            {t(scope === 'team' ? 'myDayLeadTeam' : 'myDayLead')}
          </p>
          {day.isError ? (
            <div className="ay-myday-error" role="alert">
              <p>{t('myDayLoadFailed')}</p>
              <Button onClick={() => void day.refetch()}>
                {t('myDayReload')}
              </Button>
            </div>
          ) : !data ? (
            <div className="ay-myday-skel" aria-busy="true">
              <span />
              <span />
              <span />
            </div>
          ) : (
            <>
              <section
                className="ay-myday-sec"
                aria-labelledby={ids.needs}
                data-section="needs"
              >
                <div className="ay-myday-hrow">
                  <h3 id={ids.needs} className="ay-myday-h">
                    {t('myDayNeedsTitle')}
                  </h3>
                  {needsCount > 0 && (
                    <span className="ay-myday-count">
                      {t('myDayNeedsCount', { count: needsCount })}
                    </span>
                  )}
                </div>
                {needsCount === 0 ? (
                  <div className="ay-myday-empty" role="status">
                    <CircleCheck aria-hidden="true" size={20} />
                    <div>
                      <p className="ay-myday-empty-t">{t('myDayNothing')}</p>
                      <p className="ay-myday-note">{t('myDayNothingBody')}</p>
                    </div>
                  </div>
                ) : (
                  <ul className="ay-myday-list">
                    {data.approvals.map((approval) => (
                      <li key={`ap:${approval.id}`} className="ay-myday-item">
                        <p className="ay-myday-meta">
                          {t('myDayApprovalFrom', {
                            handle: approval.agent.handle,
                          })}
                        </p>
                        <ApprovalBox
                          api={api}
                          orgId={orgId}
                          approval={approval}
                          isOwner={isOwner}
                          onDone={refresh}
                        />
                      </li>
                    ))}
                    {data.blocked.map((item) => (
                      <li
                        key={`${item.kind}:${item.id}`}
                        className="ay-myday-item"
                        data-kind={item.kind}
                      >
                        <BlockedItem
                          api={api}
                          orgId={orgId}
                          item={item}
                          when={when}
                          onDone={refresh}
                          onNavigate={onNavigate}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section
                className="ay-myday-sec"
                aria-labelledby={ids.goals}
                data-section="goals"
              >
                <h3 id={ids.goals} className="ay-myday-h">
                  {t('myDayGoalsTitle')}
                </h3>
                {data.goals.length === 0 ? (
                  <div className="ay-myday-quiet">
                    <p className="ay-myday-empty-t">{t('myDayGoalsEmpty')}</p>
                    <p className="ay-myday-note">{t('myDayGoalsEmptyBody')}</p>
                  </div>
                ) : (
                  <ul className="ay-myday-goals">
                    {data.goals.map((goal) => (
                      <GoalRow
                        key={goal.id}
                        goal={goal}
                        onOpen={() => {
                          if (userId)
                            writeString(panelTabKey(userId, 'agent'), 'goals');
                          onNavigate(`/agents?tab=agents&id=${goal.agent.id}`);
                        }}
                      />
                    ))}
                  </ul>
                )}
              </section>

              <section
                className="ay-myday-sec"
                aria-labelledby={ids.deliveries}
                data-section="deliveries"
              >
                <h3 id={ids.deliveries} className="ay-myday-h">
                  {t('myDayDeliveriesTitle')}
                </h3>
                {data.deliveries.length === 0 ? (
                  <p className="ay-myday-quiet">{t('myDayDeliveriesEmpty')}</p>
                ) : (
                  <ul className="ay-myday-deliv">
                    {data.deliveries.map((delivery) => (
                      <li key={delivery.id}>
                        <PackageCheck aria-hidden="true" size={16} />
                        <button
                          type="button"
                          className="ay-myday-link"
                          onClick={() =>
                            onNavigate(`/tasks?task=${delivery.id}`)
                          }
                        >
                          {delivery.title}
                        </button>
                        <span className="ay-myday-sub">
                          {delivery.agent
                            ? `${t('myDayDeliveredBy', { handle: delivery.agent.handle })} · `
                            : ''}
                          <time dateTime={delivery.completedAt}>
                            {when(delivery.completedAt)}
                          </time>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {isOwner && api.whatsapp && (
                <WhatsappDigestCard
                  api={api.whatsapp}
                  orgId={orgId}
                  onNavigate={onNavigate}
                />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function GoalRow({ goal, onOpen }: { goal: MyDayGoal; onOpen: () => void }) {
  const { t } = useTranslation();
  const risk = RISK[goal.risk];
  return (
    <li className="ay-myday-goal" data-risk={goal.risk}>
      <p className="ay-myday-goal-t">{goal.text}</p>
      <Tag
        tone={risk.tone}
        className={`ay-tag ${risk.tone} ay-myday-risk`}
        title={risk.hint ? t(risk.hint) : undefined}
      >
        <RiskIcon risk={goal.risk} />
        {t(risk.label)}
      </Tag>
      <span className="ay-myday-pct" aria-hidden="true">
        {t('myDayProgress', { value: goal.progress })}
      </span>
      <span
        className="ay-line"
        role="progressbar"
        aria-label={goal.text}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={goal.progress}
        data-state={goal.progress >= 100 ? 'done' : 'active'}
        style={{ '--p': goal.progress } as CSSProperties}
      >
        <i className="ay-line-fill" />
        <i className="ay-line-stop" style={{ left: '25%' }} />
        <i className="ay-line-stop" style={{ left: '50%' }} />
        <i className="ay-line-stop" style={{ left: '75%' }} />
        <i className="ay-line-end" />
        <i className="ay-line-here" />
      </span>
      <button type="button" className="ay-myday-link sm" onClick={onOpen}>
        <CircleDot aria-hidden="true" size={14} />
        {t('myDayOpenGoals', { name: goal.agent.name })}
      </button>
    </li>
  );
}

function ApprovalBox({
  api,
  orgId,
  approval,
  isOwner,
  onDone,
}: {
  api: ChatApi;
  orgId: string;
  approval: MyDayDTO['approvals'][number];
  isOwner: boolean;
  onDone: () => void;
}) {
  const [error, setError] = useState<CardError>();
  return (
    <ApprovalCard
      approval={approval}
      error={error}
      isOwner={isOwner}
      agentName={approval.agent.name}
      onDecide={async (id, decision, opts) => {
        setError(undefined);
        try {
          if (opts) await api.decideApproval(orgId, id, decision, opts);
          else await api.decideApproval(orgId, id, decision);
          onDone();
        } catch (e) {
          if (
            e instanceof ApiError &&
            e.status === 409 &&
            e.code === 'rule_limit'
          )
            setError('ruleLimit');
          else if (e instanceof ApiError && e.status === 409) onDone();
          else
            setError(
              e instanceof ApiError && e.status === 403
                ? 'forbidden'
                : 'failed',
            );
        }
      }}
    />
  );
}

function BlockedItem({
  api,
  orgId,
  item,
  when,
  onDone,
  onNavigate,
}: {
  api: ChatApi;
  orgId: string;
  item: MyDayBlocked;
  when: (iso: string) => string;
  onDone: () => void;
  onNavigate: (href: string) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [error, setError] = useState<CardError>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const fieldId = useId();
  const since = (
    <time className="ay-myday-sub" dateTime={item.createdAt}>
      {t('myDayWaitingSince', { when: when(item.createdAt) })}
    </time>
  );
  const openChannel = item.channelId ? (
    <button
      type="button"
      className="ay-myday-link sm"
      onClick={() => onNavigate(`/channels/${item.channelId}`)}
    >
      {t('myDayOpenChannel')}
    </button>
  ) : null;

  if (item.kind === 'question')
    return (
      <>
        <p className="ay-myday-meta">
          <MessageCircleQuestion aria-hidden="true" size={14} />
          {t('myDayQuestionFrom', { handle: item.agent.handle })} · {since}
        </p>
        <QuestionCard
          question={item.question}
          error={error}
          onAnswer={async (id, answer, opts) => {
            setError(undefined);
            try {
              await api.answerQuestion(orgId, id, answer);
            } catch (e) {
              if (e instanceof ApiError && e.status === 409) onDone();
              else
                setError(
                  e instanceof ApiError && e.status === 403
                    ? 'forbidden'
                    : 'failed',
                );
              return;
            }
            if (opts?.rememberRule) {
              try {
                await api.createRule(orgId, item.agent.id, opts.rememberRule);
                void qc.invalidateQueries({
                  queryKey: agentRulesKey(orgId, item.agent.id),
                });
                toast.push({ tone: 'ok', text: t('ruleFromAnswerSaved') });
              } catch {
                toast.push({ tone: 'bad', text: t('ruleFromAnswerFailed') });
              }
            }
            onDone();
          }}
        />
        <div className="ay-myday-actions">{openChannel}</div>
      </>
    );

  if (item.kind === 'run_failed')
    return (
      <div className="ay-myday-card" data-tone="danger">
        <p className="ay-myday-meta">
          <CircleAlert aria-hidden="true" size={14} />
          {t('myDayRunFailed', { handle: item.agent.handle })} · {since}
        </p>
        <p className="ay-myday-body">
          {item.errorMessage ?? t('myDayRunFailedGeneric')}
        </p>
        <div className="ay-myday-actions">
          {item.retryable && (
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.retryRun(orgId, item.id);
                  toast.push({ tone: 'ok', text: t('myDayRetried') });
                  onDone();
                } catch {
                  toast.push({ tone: 'bad', text: t('myDayRetryFailed') });
                } finally {
                  setBusy(false);
                }
              }}
            >
              <RotateCcw aria-hidden="true" size={14} />
              {busy ? t('myDayRetrying') : t('myDayRetry')}
            </Button>
          )}
          {openChannel}
        </div>
      </div>
    );

  return (
    <div className="ay-myday-card" data-tone="danger">
      <p className="ay-myday-meta">
        <OctagonAlert aria-hidden="true" size={14} />
        {item.agent
          ? t('myDayTaskBlockedBy', { handle: item.agent.handle })
          : t('myDayTaskBlocked')}{' '}
        · {since}
      </p>
      <p className="ay-myday-title">{item.title}</p>
      {item.blocker && (
        <>
          <p className="ay-myday-body">{item.blocker.reason}</p>
          {item.blocker.needs && (
            <p className="ay-myday-body">
              <b>{t('myDayNeeds')}</b> {item.blocker.needs}
            </p>
          )}
        </>
      )}
      <form
        className="ay-myday-answer"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = note.trim();
          if (!body) return;
          setBusy(true);
          try {
            await api.commentTask(orgId, item.id, body);
            setNote('');
            toast.push({ tone: 'ok', text: t('myDayAnswerSent') });
            onDone();
          } catch {
            toast.push({ tone: 'bad', text: t('myDayAnswerFailed') });
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={fieldId} className="ay-label">
          {t('myDayAnswerBlocker')}
        </label>
        <textarea
          id={fieldId}
          className="ay-field"
          rows={2}
          value={note}
          placeholder={t('myDayAnswerPlaceholder')}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="ay-myday-actions">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!note.trim()}
          >
            {t('myDayAnswerSend')}
          </Button>
          <button
            type="button"
            className="ay-myday-link sm"
            onClick={() => onNavigate(`/tasks?task=${item.id}`)}
          >
            {t('myDayOpenTask')}
          </button>
        </div>
      </form>
    </div>
  );
}
