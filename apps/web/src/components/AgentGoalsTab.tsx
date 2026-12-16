import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { AgentDTO, GoalDTO } from '../chat/types';
import { ruleProblem } from '../rules/text';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Skeleton } from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import { RuleField } from './RuleField';

export const agentGoalsKey = (orgId: string, agentId: string) =>
  ['agentGoals', orgId, agentId] as const;

/**
 * Aba "Objetivos" do agente (passo 11): qualquer membro lê; só o dono adiciona, conclui/reativa e remove.
 * Concluídos aparecem separados e esmaecidos. Texto de 1 a 500 caracteres, como as regras.
 */
export function AgentGoalsTab({
  api,
  orgId,
  agent,
  canManage,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const key = agentGoalsKey(orgId, agent.id);
  const goals = useQuery({
    queryKey: key,
    queryFn: () => api.agentGoals(orgId, agent.id),
  });
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<GoalDTO | null>(null);
  const [removing, setRemoving] = useState(false);

  if (goals.isError)
    return (
      <div>
        <p className="ay-error">{t('goalsLoadFailed')}</p>
        <Button variant="secondary" onClick={() => void goals.refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  if (!goals.data) return <Skeleton height={160} radius={10} />;
  const active = goals.data.filter((g) => g.status === 'active');
  const done = goals.data.filter((g) => g.status === 'done');
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const fail = (e: unknown) => {
    const forbidden = (e as { status?: number } | null)?.status === 403;
    toast.push({
      tone: 'bad',
      text: t(forbidden ? 'goalForbidden' : 'goalFailed'),
    });
    void refresh();
  };

  const add = async () => {
    if (ruleProblem(draft)) return;
    setAdding(true);
    try {
      await api.createGoal(orgId, agent.id, draft.trim());
      setDraft('');
      toast.push({ tone: 'ok', text: t('goalAdded') });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setAdding(false);
    }
  };
  const toggle = async (g: GoalDTO) => {
    try {
      await api.updateGoal(orgId, agent.id, g.id, {
        status: g.status === 'active' ? 'done' : 'active',
      });
      await refresh();
    } catch (e) {
      fail(e);
    }
  };
  const setProgress = async (g: GoalDTO, raw: string) => {
    const value = Number(raw);
    if (
      raw.trim() === '' ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > 100
    )
      return;
    try {
      await api.updateGoal(orgId, agent.id, g.id, { progress: value });
      await refresh();
    } catch (e) {
      fail(e);
    }
  };
  const remove = async () => {
    if (!deleting) return;
    setRemoving(true);
    try {
      await api.deleteGoal(orgId, agent.id, deleting.id);
      toast.push({ tone: 'ok', text: t('goalRemoved') });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setRemoving(false);
      setDeleting(null);
    }
  };

  const item = (g: GoalDTO) => (
    <li
      key={g.id}
      className={`ay-rule ay-goal${g.status === 'done' ? ' done' : ''}`}
    >
      <input
        type="checkbox"
        checked={g.status === 'done'}
        disabled={!canManage}
        aria-label={t(g.status === 'done' ? 'goalReopen' : 'goalDone', {
          text: g.text,
        })}
        onChange={() => void toggle(g)}
      />
      <p className="ay-rule-text">{g.text}</p>
      {canManage ? (
        <input
          type="number"
          className="ay-goal-progress"
          min={0}
          max={100}
          step={1}
          value={g.progress}
          aria-label={t('goalProgressAria', { text: g.text })}
          onChange={(e) => void setProgress(g, e.target.value)}
        />
      ) : (
        <span className="ay-goal-progress">
          {t('goalProgressValue', { value: g.progress })}
        </span>
      )}
      <span
        className="ay-line"
        data-state={g.status === 'done' ? 'done' : 'active'}
        style={{ '--p': g.progress } as CSSProperties}
        aria-hidden="true"
      >
        <i className="ay-line-fill" />
        <i className="ay-line-stop" style={{ left: '25%' }} />
        <i className="ay-line-stop" style={{ left: '50%' }} />
        <i className="ay-line-stop" style={{ left: '75%' }} />
        <i className="ay-line-end" />
        <i className="ay-line-here" />
      </span>
      {canManage && (
        <Button
          variant="ghost"
          aria-label={t('goalRemoveAria', { text: g.text })}
          onClick={() => setDeleting(g)}
        >
          {t('goalRemove')}
        </Button>
      )}
    </li>
  );

  return (
    <div className="ay-rules">
      <div className="ay-rules-head">
        <b>{t('goalsTitle')}</b>
      </div>
      <p className="ay-panel-hint">{t('goalsHint')}</p>
      {canManage ? (
        <form
          className="ay-rule-new"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <RuleField
            label={t('goalNewLabel')}
            placeholder={t('goalNewPlaceholder')}
            value={draft}
            onChange={setDraft}
          />
          <Button
            type="submit"
            variant="primary"
            loading={adding}
            disabled={ruleProblem(draft) !== null}
          >
            {t('goalAdd')}
          </Button>
        </form>
      ) : (
        <p className="ay-panel-hint">{t('goalsReadOnly')}</p>
      )}
      {goals.data.length === 0 ? (
        <div className="ay-empty-sm">
          <h4>{t('goalsEmptyTitle')}</h4>
          <p className="ay-panel-hint">{t('goalsEmptyBody')}</p>
        </div>
      ) : (
        <>
          {active.length > 0 && (
            <>
              <h4 className="ay-goals-sub">{t('goalsActiveTitle')}</h4>
              <ul className="ay-rule-list">{active.map(item)}</ul>
            </>
          )}
          {done.length > 0 && (
            <>
              <h4 className="ay-goals-sub">{t('goalsDoneTitle')}</h4>
              <ul className="ay-rule-list">{done.map(item)}</ul>
            </>
          )}
        </>
      )}
      {deleting && (
        <Dialog
          title={t('goalRemoveTitle')}
          message={t('goalRemoveBody')}
          confirmLabel={t('goalRemoveConfirm')}
          danger
          loading={removing}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void remove()}
        />
      )}
    </div>
  );
}
