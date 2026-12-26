// biome-ignore-all lint/a11y/useSemanticElements: tabelas em grade CSS: linhas e células `div` com papéis ARIA de tabela (o cabeçalho de colunas fica exposto)
// biome-ignore-all lint/a11y/useFocusableInteractive: as linhas só agrupam células; o foco fica nos botões de cada linha

import {
  type UseQueryResult,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import {
  AlarmClock,
  ChevronLeft,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCw,
  TriangleAlert,
  Webhook,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type {
  RoutineDTO,
  RoutineRunDTO,
  WebhookDeliveryDTO,
} from '../chat/types';
import {
  RoutineStatusTag,
  RoutineSummaryText,
  responsibleName,
  runStatusKey,
  SecretModal,
  useCopy,
  useRoutineActions,
  useRoutinePeople,
} from '../components/RoutineBits';
import { RoutineForm } from '../components/RoutineForm';
import {
  routineDeliveriesKey,
  routineKey,
  routineRunsKey,
  routinesKey,
} from '../routines/cache';
import {
  buildRoutineInput,
  buildRoutinePatch,
  type RoutineFormValues,
  routineErrorKey,
  runsToday,
  webhookUrl,
} from '../routines/model';
import { PanelToggle, SidePanel, usePanel } from '../shell/AppShell';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';
import { Tag, type TagTone } from '../ui/Tag';
import { useToast } from '../ui/Toast';

const listRoute = getRouteApi('/app/routines');
const detailRoute = getRouteApi('/app/routines/$routineId');

export function RoutinesPage() {
  const { api, me } = listRoute.useRouteContext();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <RoutinesView
      api={api}
      orgId={org?.id ?? ''}
      isOwner={org?.role === 'owner'}
      onOpenRoutine={(id) =>
        void navigate({ to: '/routines/$routineId', params: { routineId: id } })
      }
    />
  );
}

export function RoutineDetailPage() {
  const { api, me } = detailRoute.useRouteContext();
  const { routineId } = detailRoute.useParams();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <RoutineDetailView
      api={api}
      orgId={org?.id ?? ''}
      routineId={routineId}
      isOwner={org?.role === 'owner'}
      onBack={() => void navigate({ to: '/routines' })}
      onOpenTask={(id) => void navigate({ to: '/tasks', search: { task: id } })}
    />
  );
}

const fmt = (iso: string | null | undefined, language: string, tz?: string) =>
  iso
    ? new Date(iso).toLocaleString(language, {
        dateStyle: 'short',
        timeStyle: 'short',
        ...(tz ? { timeZone: tz } : {}),
      })
    : '—';

/** Célula de tabela ARIA; o rótulo do campo só aparece no celular, quando a linha vira cartão. */
function Cell({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="cell" {...(className ? { className } : {})}>
      <span className="ay-rt-cl">{label}</span>
      {children}
    </div>
  );
}

function HeadRow({ labels }: { labels: string[] }) {
  return (
    <div className="ay-rt-head" role="row">
      {labels.map((l) => (
        <span key={l} role="columnheader">
          {l}
        </span>
      ))}
    </div>
  );
}

function ListSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      className="ay-rt-skel"
      role="status"
      aria-busy="true"
      aria-label={t('loading')}
    >
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} height={56} radius={12} />
      ))}
    </div>
  );
}

function ErrorBlock({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="ay-rt-err" role="alert">
      <TriangleAlert size={14} aria-hidden="true" />
      <span className="grow">{text}</span>
      <Button size="sm" onClick={onRetry}>
        <RotateCw size={14} aria-hidden="true" /> {t('retry')}
      </Button>
    </div>
  );
}

function OwnerNote({ show }: { show: boolean }) {
  const { t } = useTranslation();
  if (show) return null;
  return (
    <div className="ay-banner warn" role="note">
      <LockKeyhole size={14} aria-hidden="true" /> {t('routinesOwnerOnly')}
    </div>
  );
}

/** Criar = modal (README §5). O segredo do webhook sai no corpo da criação e vai a um segundo modal, uma única vez. */
function NewRoutineModal({
  api,
  orgId,
  onClose,
  onCreated,
}: {
  api: ChatApi;
  orgId: string;
  onClose: () => void;
  onCreated: (created: { routine: RoutineDTO; secret?: string }) => void;
}) {
  const { t } = useTranslation();
  const people = useRoutinePeople(api, orgId);
  const settings = useQuery({
    queryKey: ['orgSettings', orgId],
    queryFn: () => api.orgSettings(orgId),
  });
  const qc = useQueryClient();
  const toast = useToast();
  return (
    <Modal
      title={t('routineNewTitle')}
      onClose={onClose}
      size="wide"
      className="ay-modal-wizard"
    >
      <RoutineForm
        inModal
        orgTimezone={settings.data?.timezone}
        people={people}
        onClose={onClose}
        onSubmit={async (values: RoutineFormValues) => {
          const out = await api.createRoutine(orgId, buildRoutineInput(values));
          void qc.invalidateQueries({ queryKey: routinesKey(orgId) });
          toast.push({
            tone: 'ok',
            text: t('routineCreatedToast', { name: out.routine.name }),
          });
          onCreated({
            routine: out.routine,
            ...(out.webhookSecret ? { secret: out.webhookSecret } : {}),
          });
        }}
      />
    </Modal>
  );
}

function RoutineRow({
  routine,
  responsible,
  isOwner,
  busy,
  onOpen,
  actions,
}: {
  routine: RoutineDTO;
  responsible: string;
  isOwner: boolean;
  busy: boolean;
  onOpen: () => void;
  actions: ReturnType<typeof useRoutineActions>;
}) {
  const { t, i18n } = useTranslation();
  const off = !routine.enabled;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o teclado usa o botão com o nome da rotina
    <div
      role="row"
      className={`ay-rt-row${off ? ' off' : ''}`}
      onClick={onOpen}
    >
      <div role="cell" className="ay-rt-c1">
        <span
          className={`ay-rt-ico ${routine.scheduleKind}`}
          aria-hidden="true"
        >
          {routine.scheduleKind === 'cron' ? (
            <AlarmClock size={16} aria-hidden="true" />
          ) : routine.scheduleKind === 'webhook' ? (
            <Webhook size={16} aria-hidden="true" />
          ) : (
            <Zap size={16} aria-hidden="true" />
          )}
        </span>
        <button
          type="button"
          className="ay-rt-name"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
        >
          {routine.name}
        </button>
      </div>
      <Cell label={t('routineColTrigger')} className="ay-rt-c2">
        <Tag tone="accent">{t(`routineTrigger_${routine.scheduleKind}`)}</Tag>
        <span>
          <RoutineSummaryText routine={routine} />
        </span>
      </Cell>
      <Cell label={t('routineColResponsible')} className="ay-rt-c3">
        {responsible}
      </Cell>
      <Cell label={t('routineColNext')} className="ay-rt-c3">
        {off || routine.scheduleKind !== 'cron'
          ? '—'
          : fmt(routine.nextRunAt, i18n.language, routine.timezone)}
      </Cell>
      <Cell label={t('routineColCap')} className="ay-rt-c4">
        {t('routineCap', { n: routine.dailyLimit })}
      </Cell>
      <Cell label={t('routineColStatus')} className="ay-rt-c5">
        <RoutineStatusTag routine={routine} />
        {isOwner && (
          <span className="ay-rt-acts">
            <button
              type="button"
              className="ay-icon-btn"
              disabled={busy}
              aria-label={t(off ? 'routineResumeAria' : 'routinePauseAria', {
                name: routine.name,
              })}
              title={t(off ? 'routineResume' : 'routinePause')}
              onClick={(e) => {
                e.stopPropagation();
                void (off ? actions.resume(routine) : actions.pause(routine));
              }}
            >
              {off ? (
                <Play size={14} aria-hidden="true" />
              ) : (
                <Pause size={14} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="ay-icon-btn"
              disabled={off || busy}
              aria-label={t('routineRunAria', { name: routine.name })}
              title={t('routineRunNow')}
              onClick={(e) => {
                e.stopPropagation();
                void actions.run(routine);
              }}
            >
              <Zap size={14} aria-hidden="true" />
            </button>
          </span>
        )}
      </Cell>
    </div>
  );
}

/** Lista de rotinas (wireframe 10): tabela com pausar/retomar/rodar agora; criar em modal. Sem roteador (testável). */
export function RoutinesView({
  api,
  orgId,
  isOwner,
  onOpenRoutine,
}: {
  api: ChatApi;
  orgId: string;
  isOwner: boolean;
  onOpenRoutine: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ id: string; value: string } | null>(
    null,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const routines = useQuery({
    queryKey: routinesKey(orgId),
    queryFn: () => api.routines(orgId),
    enabled: !!orgId,
  });
  const people = useRoutinePeople(api, orgId);
  const base = useRoutineActions(api, orgId);
  const actions = {
    ...base,
    pause: async (r: RoutineDTO) => {
      setBusyId(r.id);
      await base.pause(r);
      setBusyId(null);
    },
    resume: async (r: RoutineDTO) => {
      setBusyId(r.id);
      await base.resume(r);
      setBusyId(null);
    },
    run: async (r: RoutineDTO) => {
      setBusyId(r.id);
      await base.run(r);
      setBusyId(null);
    },
  };
  const list = routines.data ?? [];
  const empty = routines.isSuccess && list.length === 0;

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            <Repeat size={16} aria-hidden="true" />
          </span>{' '}
          {t('routinesTitle')}
        </h2>
        <span className="grow" />
        {isOwner && routines.isSuccess && !empty && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden="true" /> {t('routineNew')}
          </Button>
        )}
      </header>
      <div className="ay-scroll">
        <div className="ay-rt-page">
          <p className="ay-rt-lead">{t('routinesLead')}</p>
          <OwnerNote show={isOwner} />
          {routines.isError ? (
            <ErrorBlock
              text={t('routinesLoadFailed')}
              onRetry={() => void routines.refetch()}
            />
          ) : routines.isLoading ? (
            <ListSkeleton />
          ) : empty ? (
            <div className="ay-state">
              <div className="big" aria-hidden="true">
                <Repeat size={30} aria-hidden="true" />
              </div>
              <h3>{t('routinesEmptyTitle')}</h3>
              <p>{t('routinesEmptyBody')}</p>
              {isOwner ? (
                <div className="act">
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    <Plus size={14} aria-hidden="true" />{' '}
                    {t('routineCreateFirst')}
                  </Button>
                </div>
              ) : (
                <p className="ay-panel-hint">{t('routinesEmptyAsk')}</p>
              )}
            </div>
          ) : (
            <>
              <div
                className="ay-rt-table"
                role="table"
                aria-label={t('routinesTitle')}
              >
                <HeadRow
                  labels={[
                    t('routineColRoutine'),
                    t('routineColTrigger'),
                    t('routineColResponsible'),
                    t('routineColNext'),
                    t('routineColCap'),
                    t('routineColStatus'),
                  ]}
                />
                <div className="ay-rt-list" role="rowgroup">
                  {list.map((r) => (
                    <RoutineRow
                      key={r.id}
                      routine={r}
                      responsible={responsibleName(r, people)}
                      isOwner={isOwner}
                      busy={busyId === r.id}
                      onOpen={() => onOpenRoutine(r.id)}
                      actions={actions}
                    />
                  ))}
                </div>
              </div>
              <p className="ay-panel-hint">{t('routinesFootnote')}</p>
            </>
          )}
        </div>
      </div>
      {creating && (
        <NewRoutineModal
          api={api}
          orgId={orgId}
          onClose={() => setCreating(false)}
          onCreated={({ routine, secret: value }) => {
            setCreating(false);
            if (value) setSecret({ id: routine.id, value });
          }}
        />
      )}
      {secret && (
        <SecretModal
          routineId={secret.id}
          secret={secret.value}
          onClose={() => setSecret(null)}
        />
      )}
    </>
  );
}

const RUN_TONE: Record<RoutineRunDTO['status'], TagTone> = {
  queued: 'info',
  running: 'info',
  created: 'ok',
  failed: 'danger',
  skipped: 'accent',
};
const DELIVERY_TONE: Record<WebhookDeliveryDTO['status'], TagTone> = {
  accepted: 'ok',
  created: 'ok',
  queued: 'info',
  rejected: 'warn',
  failed: 'danger',
};
const httpTone = (code: number): TagTone =>
  code < 300 ? 'ok' : code === 429 ? 'warn' : 'danger';
const KNOWN_HTTP = new Set([
  200, 202, 400, 401, 404, 409, 410, 413, 429, 500, 503,
]);

function TaskLink({
  id,
  onOpen,
}: {
  id: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (!id) return <span className="ay-panel-hint">—</span>;
  return (
    <button
      type="button"
      className="ay-link"
      aria-label={t('routineOpenTask', { id: id.slice(0, 8) })}
      onClick={() => onOpen(id)}
    >
      #{id.slice(0, 8)}
    </button>
  );
}

function RunsTable({
  runs,
  onOpenTask,
}: {
  runs: RoutineRunDTO[];
  onOpenTask: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div
      className="ay-rt-hist runs"
      role="table"
      aria-label={t('routineTabRuns')}
    >
      <HeadRow
        labels={[
          t('routineColDate'),
          t('routineColOrigin'),
          t('routineColTask'),
          t('routineColStatus'),
        ]}
      />
      <div className="ay-rt-list" role="rowgroup">
        {runs.map((r) => (
          <div className="ay-rt-row static" role="row" key={r.id}>
            <Cell label={t('routineColDate')}>
              {fmt(r.scheduledFor, i18n.language)}
            </Cell>
            <Cell label={t('routineColOrigin')}>
              {t(`routineRunTrigger_${r.triggerKind}`)}
            </Cell>
            <Cell label={t('routineColTask')}>
              <TaskLink id={r.taskId} onOpen={onOpenTask} />
            </Cell>
            <Cell label={t('routineColStatus')}>
              <Tag tone={RUN_TONE[r.status]}>{t(runStatusKey(r))}</Tag>
            </Cell>
          </div>
        ))}
      </div>
    </div>
  );
}

function DeliveriesTable({
  deliveries,
  onOpenTask,
}: {
  deliveries: WebhookDeliveryDTO[];
  onOpenTask: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <div
        className="ay-rt-hist deliveries"
        role="table"
        aria-label={t('routineTabDeliveries')}
      >
        <HeadRow
          labels={[
            t('routineColDate'),
            t('routineColEvent'),
            t('routineColHttp'),
            t('routineColResult'),
            t('routineColTask'),
          ]}
        />
        <div className="ay-rt-list" role="rowgroup">
          {deliveries.map((d) => (
            <div className="ay-rt-row static" role="row" key={d.id}>
              <Cell label={t('routineColDate')}>
                {fmt(d.receivedAt, i18n.language)}
              </Cell>
              <Cell label={t('routineColEvent')} className="ay-mono">
                {d.eventName ?? <span className="ay-panel-hint">—</span>}
              </Cell>
              <Cell label={t('routineColHttp')}>
                <Tag tone={httpTone(d.httpStatus)}>
                  {KNOWN_HTTP.has(d.httpStatus)
                    ? `${d.httpStatus} ${t(`routineHttp_${d.httpStatus}`)}`
                    : String(d.httpStatus)}
                </Tag>
              </Cell>
              <Cell label={t('routineColResult')}>
                <Tag tone={DELIVERY_TONE[d.status]}>
                  {t(`routineDeliveryStatus_${d.status}`)}
                </Tag>
              </Cell>
              <Cell label={t('routineColTask')}>
                <TaskLink id={d.taskId} onOpen={onOpenTask} />
              </Cell>
            </div>
          ))}
        </div>
      </div>
      <p className="ay-panel-hint">{t('routineDeliveriesNote', { n: 50 })}</p>
    </>
  );
}

function History({
  api,
  orgId,
  routine,
  runs,
  onOpenTask,
}: {
  api: ChatApi;
  orgId: string;
  routine: RoutineDTO;
  runs: UseQueryResult<RoutineRunDTO[]>;
  onOpenTask: (id: string) => void;
}) {
  const { t } = useTranslation();
  const isHook = routine.scheduleKind === 'webhook';
  const [tab, setTab] = useState<'runs' | 'deliveries'>('runs');
  const active = isHook ? tab : 'runs';
  const deliveries = useQuery({
    queryKey: routineDeliveriesKey(orgId, routine.id),
    queryFn: () => api.routineDeliveries(orgId, routine.id),
    enabled: isHook && active === 'deliveries',
  });
  const result = active === 'runs' ? runs : deliveries;
  return (
    <section className="ay-rt-histwrap">
      <h2 className="sr-only">{t('routineHistory')}</h2>
      <div className="ay-rt-tabs">
        <SegmentedControl
          idPrefix="routine-hist"
          ariaLabel={t('routineHistory')}
          value={active}
          onChange={(id) => setTab(id as 'runs' | 'deliveries')}
          items={[
            { id: 'runs', label: t('routineTabRuns') },
            ...(isHook
              ? [{ id: 'deliveries', label: t('routineTabDeliveries') }]
              : []),
          ]}
        />
        <span className="ay-panel-hint">
          {active === 'runs'
            ? t('routineRunsHint', { name: routine.name })
            : t('routineDeliveriesHint')}
        </span>
      </div>
      <div
        role="tabpanel"
        id={`routine-hist-view-${active}`}
        aria-labelledby={`routine-hist-tab-${active}`}
      >
        {result.isError ? (
          <ErrorBlock
            text={t('routineHistoryFailed')}
            onRetry={() => void result.refetch()}
          />
        ) : result.isLoading ? (
          <ListSkeleton />
        ) : active === 'runs' ? (
          (runs.data ?? []).length === 0 ? (
            <div className="ay-rt-empty">
              <h3>{t('routineRunsEmptyTitle')}</h3>
              <p>
                {t(
                  routine.scheduleKind === 'cron'
                    ? 'routineRunsEmptyCron'
                    : 'routineRunsEmptyOther',
                )}
              </p>
            </div>
          ) : (
            <RunsTable runs={runs.data ?? []} onOpenTask={onOpenTask} />
          )
        ) : (deliveries.data ?? []).length === 0 ? (
          <div className="ay-rt-empty">
            <h3>{t('routineDeliveriesEmptyTitle')}</h3>
            <p>{t('routineDeliveriesEmptyBody')}</p>
          </div>
        ) : (
          <DeliveriesTable
            deliveries={deliveries.data ?? []}
            onOpenTask={onOpenTask}
          />
        )}
      </div>
    </section>
  );
}

/** Editar = painel direito (README §5): o mesmo formulário, mais "zona de perigo" para excluir. */
function EditPanel({
  api,
  orgId,
  routine,
  onClose,
  onDeleted,
}: {
  api: ChatApi;
  orgId: string;
  routine: RoutineDTO;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const people = useRoutinePeople(api, orgId);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const remove = async () => {
    setRemoving(true);
    try {
      await api.deleteRoutine(orgId, routine.id);
      void qc.invalidateQueries({ queryKey: routinesKey(orgId) });
      toast.push({
        tone: 'ok',
        text: t('routineDeletedToast', { name: routine.name }),
      });
      onDeleted();
    } catch (e) {
      toast.push({ tone: 'bad', text: t(routineErrorKey(e)) });
      setConfirming(false);
    } finally {
      setRemoving(false);
    }
  };
  return (
    <>
      <RoutineForm
        key={routine.id}
        routine={routine}
        people={people}
        onClose={onClose}
        onSubmit={async (values, baseline) => {
          const saved = await api.updateRoutine(
            orgId,
            routine.id,
            buildRoutinePatch(values, routine, baseline),
          );
          qc.setQueryData(routineKey(orgId, routine.id), saved);
          void qc.invalidateQueries({ queryKey: routinesKey(orgId) });
          toast.push({
            tone: 'ok',
            text: t('routineSavedToast', { name: saved.name }),
          });
          onClose();
        }}
      />
      <div className="ay-rt-danger">
        <h4>{t('routineDangerTitle')}</h4>
        <p className="ay-panel-hint">{t('routineDangerBody')}</p>
        <Button variant="danger" onClick={() => setConfirming(true)}>
          {t('routineDelete')}
        </Button>
      </div>
      {confirming && (
        <Dialog
          danger
          loading={removing}
          title={t('routineDeleteTitle')}
          message={t('routineDeleteBody', { name: routine.name })}
          confirmLabel={t('routineDeleteConfirm')}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

/** Detalhe (wireframe 10): resumo, webhook (URL e segredo), modelo de tarefa e históricos. Sem roteador (testável). */
export function RoutineDetailView({
  api,
  orgId,
  routineId,
  isOwner,
  onBack,
  onOpenTask,
}: {
  api: ChatApi;
  orgId: string;
  routineId: string;
  isOwner: boolean;
  onBack: () => void;
  onOpenTask: (taskId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const copy = useCopy();
  const panel = usePanel();
  const people = useRoutinePeople(api, orgId);
  const actions = useRoutineActions(api, orgId);
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [rotating, setRotating] = useState<'confirm' | 'busy' | null>(null);
  const routine = useQuery({
    queryKey: routineKey(orgId, routineId),
    queryFn: () => api.routine(orgId, routineId),
    enabled: !!orgId,
  });
  const runs = useQuery({
    queryKey: routineRunsKey(orgId, routineId),
    queryFn: () => api.routineRuns(orgId, routineId),
    enabled: !!orgId,
  });

  // O painel só abre ao pedir "Editar" (não grava a preferência); fechá-lo encerra a edição.
  const { setOpenTransient, restoreOpen } = panel;
  useEffect(() => {
    setOpenTransient(false);
    return restoreOpen;
  }, [setOpenTransient, restoreOpen]);
  const wasOpen = useRef(panel.open);
  useEffect(() => {
    if (wasOpen.current && !panel.open && editing) setEditing(false);
    wasOpen.current = panel.open;
  }, [panel.open, editing]);
  const startEdit = () => {
    setEditing(true);
    panel.setOpen(true);
  };
  const stopEdit = () => {
    setEditing(false);
    panel.setOpen(false);
  };

  const r = routine.data;
  if (routine.isError) {
    const notFound = (routine.error as { status?: number }).status === 404;
    return (
      <>
        <header className="ay-chead">
          <Button variant="ghost" onClick={onBack}>
            <ChevronLeft size={14} aria-hidden="true" /> {t('routinesTitle')}
          </Button>
        </header>
        <div className="ay-scroll">
          <div className="ay-rt-page">
            <ErrorBlock
              text={t(notFound ? 'routineErrNotFound' : 'routineLoadFailed')}
              onRetry={() => void routine.refetch()}
            />
          </div>
        </div>
      </>
    );
  }
  if (!r)
    return (
      <>
        <header className="ay-chead">
          <Button variant="ghost" onClick={onBack}>
            <ChevronLeft size={14} aria-hidden="true" /> {t('routinesTitle')}
          </Button>
        </header>
        <div className="ay-scroll">
          <div className="ay-rt-page">
            <ListSkeleton />
          </div>
        </div>
      </>
    );

  const isHook = r.scheduleKind === 'webhook';
  const url = webhookUrl(location.origin, r.id);
  const today = runs.data ? runsToday(runs.data, r.timezone) : undefined;
  const capped = today !== undefined && today >= r.dailyLimit;
  const destination = people.channels.find(
    (c) => c.id === r.destinationChannelId,
  );
  const rotate = async () => {
    setRotating('busy');
    try {
      setSecret(await api.rotateWebhookSecret(orgId, r.id));
      actions.refresh(r.id);
    } catch (e) {
      toast.push({ tone: 'bad', text: t(routineErrorKey(e)) });
    } finally {
      setRotating(null);
    }
  };
  const FOLLOW = {
    live: t('followUp_live'),
    checkups: t('followUp_checkups'),
    result_only: t('followUp_result_only'),
  } as const;

  return (
    <>
      <header className="ay-chead">
        <Button variant="ghost" onClick={onBack}>
          <ChevronLeft size={14} aria-hidden="true" /> {t('routinesTitle')}
        </Button>
        <span className="grow" />
        <PanelToggle />
      </header>
      <div className="ay-scroll">
        <div className="ay-rt-page">
          <div className="ay-rt-title">
            <div>
              <h1>{r.name}</h1>
              <p className="ay-panel-hint">
                {t('routineSubtitle', {
                  trigger: t(`routineTrigger_${r.scheduleKind}`).toLowerCase(),
                  tz: r.timezone,
                })}
              </p>
            </div>
            <RoutineStatusTag routine={r} today={today} />
            {isOwner && (
              <div className="ay-rt-actions">
                <Button
                  onClick={() =>
                    void (r.enabled ? actions.pause(r) : actions.resume(r))
                  }
                >
                  {r.enabled ? (
                    <>
                      <Pause size={14} aria-hidden="true" /> {t('routinePause')}
                    </>
                  ) : (
                    <>
                      <Play size={14} aria-hidden="true" /> {t('routineResume')}
                    </>
                  )}
                </Button>
                <Button
                  disabled={!r.enabled}
                  onClick={() => void actions.run(r)}
                >
                  <Zap size={14} aria-hidden="true" /> {t('routineRunNow')}
                </Button>
                <Button variant="primary" onClick={startEdit}>
                  {t('routineEdit')}
                </Button>
              </div>
            )}
          </div>
          <OwnerNote show={isOwner} />
          {!r.enabled ? (
            <div className="ay-banner warn" role="status">
              <Pause size={14} aria-hidden="true" /> {t('routinePausedBanner')}
            </div>
          ) : capped ? (
            <div className="ay-banner warn" role="status">
              <TriangleAlert size={14} aria-hidden="true" />{' '}
              {t('routineCapBanner', { n: today, max: r.dailyLimit })}
            </div>
          ) : null}

          <div className="ay-rt-facts">
            <div className="fact">
              <span className="k">{t('routineFactTrigger')}</span>
              <span className="v">
                <Tag tone="accent">{t(`routineTrigger_${r.scheduleKind}`)}</Tag>{' '}
                <RoutineSummaryText routine={r} />
              </span>
            </div>
            <div className="fact">
              <span className="k">{t('routineFactResponsible')}</span>
              <span className="v">{responsibleName(r, people)}</span>
            </div>
            <div className="fact">
              <span className="k">{t('routineFactDestination')}</span>
              <span className="v">
                {destination
                  ? `#${destination.name}`
                  : r.destinationChannelId
                    ? people.ready
                      ? t('routineDestinationRemoved')
                      : '…'
                    : t('routineDestinationNone')}
              </span>
            </div>
            <div className="fact">
              <span className="k">{t('routineColNext')}</span>
              <span className="v">
                {!r.enabled
                  ? t('routineNextPaused')
                  : r.scheduleKind === 'cron'
                    ? fmt(r.nextRunAt, i18n.language, r.timezone)
                    : '—'}
              </span>
            </div>
            <div className="fact">
              <span className="k">{t('routineFactToday')}</span>
              <span className="v">
                {today === undefined ? '…' : today} / {r.dailyLimit}
              </span>
            </div>
            <div className="fact">
              <span className="k">{t('routineFollowUp')}</span>
              <span className="v">
                {FOLLOW[r.followUp]}
                {r.followUp === 'checkups' &&
                  ` · ${t('followUpMinutes', { n: r.followUpInterval })}`}
              </span>
            </div>
          </div>

          {isHook && (
            <>
              <h2 className="ay-rt-gt">{t('routineHookTitle')}</h2>
              <div className="ay-rt-box">
                <div className="ay-rt-urlrow">
                  <code>POST {url}</code>
                  <Button
                    size="sm"
                    onClick={() => void copy(url, 'routineUrlCopied')}
                  >
                    {t('routineCopyUrl')}
                  </Button>
                </div>
                <div className="ay-rt-urlrow">
                  <span className="ay-rt-secretset">
                    {t('routineSecretSet')}
                  </span>
                  {isOwner && (
                    <Button size="sm" onClick={() => setRotating('confirm')}>
                      {t('routineRotate')}
                    </Button>
                  )}
                </div>
                <p className="ay-panel-hint">{t('routineSignHelp')}</p>
                <p className="ay-panel-hint">{t('routineHookLimits')}</p>
              </div>
            </>
          )}

          <h2 className="ay-rt-gt">{t('routineSecTemplate')}</h2>
          <div className="ay-rt-box">
            <div>
              <span className="k">{t('routineTaskTitle')}</span>
              <div>{r.taskTitle}</div>
            </div>
            {r.taskDescription && (
              <div>
                <span className="k">{t('routineTaskDescription')}</span>
                <div className="ay-panel-hint">{r.taskDescription}</div>
              </div>
            )}
            <div>
              <span className="k">{t('routineCriteria')}</span>
              <ul>
                {r.taskCriteria.map((c, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: critérios podem repetir; índice + texto é estável
                  <li key={`${i}-${c}`}>{c}</li>
                ))}
              </ul>
            </div>
          </div>

          <History
            api={api}
            orgId={orgId}
            routine={r}
            runs={runs}
            onOpenTask={onOpenTask}
          />
        </div>
      </div>

      {editing && isOwner && (
        <SidePanel
          tabs={[{ id: 'edit', label: t('routineEditTitle') }]}
          tab="edit"
          onTab={() => {}}
        >
          <EditPanel
            api={api}
            orgId={orgId}
            routine={r}
            onClose={stopEdit}
            onDeleted={() => {
              stopEdit();
              void qc.removeQueries({ queryKey: routineKey(orgId, r.id) });
              onBack();
            }}
          />
        </SidePanel>
      )}
      {rotating && (
        <Dialog
          danger
          loading={rotating === 'busy'}
          title={t('routineRotateTitle')}
          message={t('routineRotateBody')}
          confirmLabel={t('routineRotateConfirm')}
          onConfirm={() => void rotate()}
          onCancel={() => setRotating(null)}
        />
      )}
      {secret && (
        <SecretModal
          routineId={r.id}
          secret={secret}
          onClose={() => setSecret(null)}
        />
      )}
    </>
  );
}
