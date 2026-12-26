import { useQueries, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { RoutineDTO, RoutineRunDTO } from '../chat/types';
import {
  routineDeliveriesKey,
  routineKey,
  routineRunsKey,
  routinesKey,
} from '../routines/cache';
import { routineErrorKey, webhookUrl } from '../routines/model';
import { routineSummary } from '../routines/summary';
import { agentsKey, teamsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import type { RoutineFormPeople } from './RoutineForm';

/** Chave de i18n do status de um disparo (o ignorado por teto diário tem texto próprio). */
export const runStatusKey = (r: Pick<RoutineRunDTO, 'status' | 'errorCode'>) =>
  r.status === 'skipped' && r.errorCode === 'daily_limit'
    ? 'routineRunStatus_skipped_daily_limit'
    : `routineRunStatus_${r.status}`;

const isSkippedRun = (out: unknown): out is RoutineRunDTO =>
  typeof out === 'object' &&
  out !== null &&
  (out as { status?: unknown }).status === 'skipped';

/** Texto do gatilho (preset legível, cron, filtro do webhook ou evento do app). */
export function RoutineSummaryText({ routine }: { routine: RoutineDTO }) {
  const { t, i18n } = useTranslation();
  const { key, params } = routineSummary(routine, i18n.language);
  const event = params.event;
  return (
    <>
      {t(key, {
        ...params,
        ...(typeof event === 'string'
          ? { event: t(`routineAppEvent_${event}`, { defaultValue: event }) }
          : {}),
      })}
    </>
  );
}

export function RoutineStatusTag({
  routine,
  today,
}: {
  routine: RoutineDTO;
  /** Disparos de hoje, quando conhecidos (detalhe): marca "teto atingido". */
  today?: number | undefined;
}) {
  const { t } = useTranslation();
  if (!routine.enabled)
    return <Tag tone="accent">{t('routineStatusPaused')}</Tag>;
  if (today !== undefined && today >= routine.dailyLimit)
    return <Tag tone="warn">{t('routineStatusCapped')}</Tag>;
  return <Tag tone="ok">{t('routineStatusActive')}</Tag>;
}

/** Agentes, times, pessoas e canais para os campos do formulário e para nomear responsáveis. */
export function useRoutinePeople(
  api: ChatApi,
  orgId: string,
): RoutineFormPeople & { ready: boolean } {
  const [agents, teams, people, channels] = useQueries({
    queries: [
      {
        queryKey: agentsKey(orgId),
        queryFn: () => api.agents(orgId),
        enabled: !!orgId,
      },
      {
        queryKey: teamsKey(orgId),
        queryFn: () => api.teams(orgId),
        enabled: !!orgId,
      },
      {
        queryKey: ['orgMembers', orgId],
        queryFn: () => api.orgMembers(orgId),
        enabled: !!orgId,
      },
      {
        queryKey: ['channels', orgId],
        queryFn: () => api.channels(orgId),
        enabled: !!orgId,
      },
    ],
  });
  return {
    agents: (agents.data ?? []).map(({ id, name, handle, avatar }) => ({
      id,
      name,
      handle,
      avatar,
    })),
    teams: (teams.data ?? []).map(({ id, name }) => ({ id, name })),
    people: people.data ?? [],
    channels: (channels.data ?? [])
      .filter((c) => c.kind === 'channel')
      .map(({ id, name }) => ({ id, name })),
    ready: !!agents.data && !!teams.data && !!channels.data,
  };
}

export const responsibleName = (
  routine: RoutineDTO,
  people: RoutineFormPeople,
): string => {
  if (routine.assigneeKind === 'team')
    return (
      people.teams.find((x) => x.id === routine.assigneeTeamId)?.name ?? '…'
    );
  return (
    people.agents.find((a) => a.id === routine.assigneeAgentId)?.name ?? '…'
  );
};

/** Pausar, retomar e rodar agora com toast; erro mapeado por código e lista revalidada. */
export function useRoutineActions(api: ChatApi, orgId: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = (id: string) => {
    void qc.invalidateQueries({ queryKey: routinesKey(orgId) });
    void qc.invalidateQueries({ queryKey: routineKey(orgId, id) });
    void qc.invalidateQueries({ queryKey: routineRunsKey(orgId, id) });
    void qc.invalidateQueries({ queryKey: routineDeliveriesKey(orgId, id) });
  };
  const wrap =
    (work: (r: RoutineDTO) => Promise<unknown>, done: string) =>
    async (r: RoutineDTO) => {
      try {
        const out = await work(r);
        // "Rodar agora" responde 202 mesmo quando o teto diário ignora o disparo: o motivo vai ao toast
        if (isSkippedRun(out))
          toast.push({
            tone: 'neutral',
            text: t('routineRunSkippedToast', {
              name: r.name,
              reason: t(runStatusKey(out)),
            }),
          });
        else toast.push({ tone: 'ok', text: t(done, { name: r.name }) });
      } catch (e) {
        toast.push({ tone: 'bad', text: t(routineErrorKey(e)) });
      } finally {
        refresh(r.id);
      }
    };
  return {
    pause: wrap((r) => api.pauseRoutine(orgId, r.id), 'routinePausedToast'),
    resume: wrap((r) => api.resumeRoutine(orgId, r.id), 'routineResumedToast'),
    run: wrap((r) => api.runRoutine(orgId, r.id), 'routineRunToast'),
    refresh,
  };
}

export function useCopy() {
  const { t } = useTranslation();
  const toast = useToast();
  return async (text: string, okKey: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.push({ tone: 'ok', text: t(okKey) });
    } catch {
      toast.push({ tone: 'bad', text: t('routineCopyFailed') });
    }
  };
}

/** Segredo do webhook: aparece só aqui, uma única vez (criação ou rotação); depois só "•••• definido". */
export function SecretModal({
  routineId,
  secret,
  onClose,
}: {
  routineId: string;
  secret: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const copy = useCopy();
  const url = webhookUrl(location.origin, routineId);
  return (
    <Modal title={t('routineSecretTitle')} onClose={onClose}>
      <div className="ay-rt-secret">
        <p className="ay-banner warn" role="note">
          <TriangleAlert size={14} aria-hidden="true" />{' '}
          {t('routineSecretOnce')}
        </p>
        <div className="ay-k">{t('routineHookUrl')}</div>
        <div className="ay-rt-urlrow">
          <code>POST {url}</code>
          <Button size="sm" onClick={() => void copy(url, 'routineUrlCopied')}>
            {t('routineCopyUrl')}
          </Button>
        </div>
        <div className="ay-k">{t('routineHookSecret')}</div>
        <div className="ay-rt-urlrow">
          <code>{secret}</code>
          <Button
            size="sm"
            onClick={() => void copy(secret, 'routineSecretCopied')}
          >
            {t('routineCopySecret')}
          </Button>
        </div>
        <p className="ay-panel-hint">{t('routineSignHelp')}</p>
        <div className="ay-form-footer">
          <Button variant="primary" onClick={onClose}>
            {t('routineSecretDone')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
