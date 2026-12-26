/**
 * Tela de workflows (GUI-51): lista, editor em lista, versão ativa e linha do tempo por nó.
 * Editor em canvas no desktop (GUI-60), sobre o mesmo grafo.
 * Specs: docs/specs/workflows/02-editor-em-lista.md e 03-editor-em-canvas.md.
 */
import {
  validateWorkflowDefinition,
  type WorkflowDefinition,
} from '@agents-yard/protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  FlaskConical,
  Trash2,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { AgentDTO, RoutineDTO } from '../chat/types';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import { DraftsSection } from './drafts';
import {
  emptyGraph,
  graphFromDefinition,
  graphFromList,
  graphToDefinition,
  graphToList,
  type WorkflowGraph,
} from './graph';
import {
  addStep,
  type BranchRef,
  type ListStep,
  moveStep,
  newStep,
  removeStep,
  type StepKind,
  updateStep,
  type WorkflowList,
} from './model';
import { json, NodeFields, STEP_ICON, STEP_LABEL, TONE } from './parts';
import type {
  WorkflowApi,
  WorkflowRunDTO,
  WorkflowStepDTO,
  WorkflowStepStatus,
} from './types';
import { WorkflowCanvas } from './WorkflowCanvas';

const WIDE_QUERY = '(min-width: 900px)';
export function useWide() {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(WIDE_QUERY);
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

const listRoute = getRouteApi('/app/workflows');
const detailRoute = getRouteApi('/app/workflows/$workflowId');

export function WorkflowsPage() {
  const { api, me } = listRoute.useRouteContext();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <WorkflowsView
      api={api}
      orgId={org?.id ?? ''}
      isOwner={org?.role === 'owner'}
      onOpen={(id) =>
        void navigate({
          to: '/workflows/$workflowId',
          params: { workflowId: id },
        })
      }
      onOpenRoutine={(id) =>
        void navigate({ to: '/routines/$routineId', params: { routineId: id } })
      }
      onOpenDraft={(id) =>
        void navigate({
          to: '/workflows/drafts/$draftId',
          params: { draftId: id },
        })
      }
    />
  );
}

export function WorkflowDetailPage() {
  const { api, me } = detailRoute.useRouteContext();
  const { workflowId } = detailRoute.useParams();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <WorkflowEditorView
      api={api}
      orgId={org?.id ?? ''}
      workflowId={workflowId === 'new' ? null : workflowId}
      isOwner={org?.role === 'owner'}
      onBack={() => void navigate({ to: '/workflows' })}
      onCreated={(id) =>
        void navigate({
          to: '/workflows/$workflowId',
          params: { workflowId: id },
          replace: true,
        })
      }
    />
  );
}

const wfKey = (orgId: string) => ['workflows', orgId] as const;
function Header({ title }: { title: string }) {
  return (
    <header className="ay-chead">
      <h2>
        <span className="hash" aria-hidden="true">
          <WorkflowIcon size={16} aria-hidden="true" />
        </span>{' '}
        {title}
      </h2>
    </header>
  );
}

function routineTrigger(routine: RoutineDTO) {
  return routine.cronExpression
    ? `${routine.scheduleKind} · ${routine.cronExpression}`
    : routine.scheduleKind;
}

/** Lista de workflows e as rotinas como workflows de um passo (R6). */
export function WorkflowsView({
  api,
  orgId,
  isOwner,
  onOpen,
  onOpenRoutine,
  onOpenDraft = () => {},
}: {
  api: ChatApi;
  orgId: string;
  isOwner: boolean;
  onOpen: (id: string) => void;
  onOpenRoutine: (id: string) => void;
  onOpenDraft?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const wf = api.workflowsApi;
  const workflows = useQuery({
    queryKey: wfKey(orgId),
    queryFn: () => (wf as WorkflowApi).workflows(orgId),
    enabled: !!orgId && !!wf,
  });
  const routines = useQuery({
    queryKey: ['routines', orgId],
    queryFn: () => api.routines(orgId),
    enabled: !!orgId,
  });
  return (
    <>
      <Header title={t('wfTitle')} />
      <div className="ay-scroll">
        <div className="ay-wf-page">
          <p className="ay-wf-lead">{t('wfLead')}</p>
          {!wf ? (
            <div className="ay-banner info" role="note">
              {t('wfUnavailable')}
            </div>
          ) : (
            <>
              {isOwner && (
                <div className="ay-wf-toolbar">
                  <Button variant="primary" onClick={() => onOpen('new')}>
                    {t('wfNew')}
                  </Button>
                </div>
              )}
              <DraftsSection
                api={api}
                orgId={orgId}
                onOpenDraft={onOpenDraft}
              />
              {workflows.isError && (
                <div className="ay-banner warn" role="alert">
                  {t('wfLoadFailed')}
                </div>
              )}
              {workflows.data && workflows.data.length === 0 && (
                <p className="ay-wf-empty">{t('wfEmpty')}</p>
              )}
              {!!workflows.data?.length && (
                <ul className="ay-wf-cards" aria-label={t('wfListLabel')}>
                  {workflows.data.map((w) => (
                    <li key={w.id}>
                      <button
                        type="button"
                        className="ay-wf-card"
                        onClick={() => onOpen(w.id)}
                      >
                        <strong>{w.name}</strong>
                        <span className="muted">
                          {w.triggerKind === 'cron'
                            ? `${t('wfTriggerCron')} · ${w.cronExpression}`
                            : t('wfTriggerManual')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {!!routines.data?.length && (
            <section className="ay-wf-routines">
              <h3>{t('wfRoutinesTitle')}</h3>
              <p className="muted">{t('wfRoutinesLead')}</p>
              <ul className="ay-wf-cards" aria-label={t('wfRoutinesLabel')}>
                {routines.data.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="ay-wf-card"
                      onClick={() => onOpenRoutine(r.id)}
                    >
                      <strong>{r.name}</strong>
                      <span className="muted">{routineTrigger(r)}</span>
                      <span className="ay-wf-onestep">
                        <Bot size={14} aria-hidden="true" />{' '}
                        {t('wfRoutineStep', { title: r.taskTitle })}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

/** Editor em lista (R1–R3) e execuções com linha do tempo (R4–R5). */
export function WorkflowEditorView({
  api,
  orgId,
  workflowId,
  isOwner,
  onBack,
  onCreated,
}: {
  api: ChatApi;
  orgId: string;
  workflowId: string | null;
  isOwner: boolean;
  onBack: () => void;
  onCreated: (id: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const wf = api.workflowsApi as WorkflowApi | undefined;
  const detail = useQuery({
    queryKey: ['workflow', orgId, workflowId],
    queryFn: () => (wf as WorkflowApi).workflow(orgId, workflowId as string),
    enabled: !!orgId && !!wf && !!workflowId,
  });
  const agents = useQuery({
    queryKey: ['agents', orgId],
    queryFn: () => api.agents(orgId),
    enabled: !!orgId,
  });
  const [name, setName] = useState('');
  const [graph, setGraph] = useState<WorkflowGraph>(emptyGraph);
  const wide = useWide();
  const [mode, setMode] = useState<'canvas' | 'list'>('canvas');
  const canvas = wide && mode === 'canvas';
  // A lista é derivada do grafo; null quando ele não cabe na lista (junção, duas saídas).
  const list = useMemo(() => graphToList(graph), [graph]);
  const readOnly = !list;
  const setList = (next: WorkflowList) =>
    setGraph((g) => ({
      ...graphFromList(next, g.layout),
      ...(g.errorWorkflowId ? { errorWorkflowId: g.errorWorkflowId } : {}),
    }));
  const setTrigger = (next: WorkflowList) =>
    setGraph((g) => ({
      ...g,
      trigger: next.trigger,
      ...(next.limits ? { limits: next.limits } : {}),
    }));
  const [error, setError] = useState<string | null>(null);
  const [pickedRun, setPickedRun] = useState<string | null>(null);
  const loaded = detail.data;
  useEffect(() => {
    if (!loaded) return;
    setName(loaded.workflow.name);
    if (loaded.version)
      setGraph(graphFromDefinition(loaded.version.definition));
  }, [loaded]);
  const others = useQuery({
    queryKey: wfKey(orgId),
    queryFn: () => (wf as WorkflowApi).workflows(orgId),
    enabled: !!orgId && !!wf,
  });
  const workflowOptions = (others.data ?? [])
    .filter((w) => w.id !== workflowId)
    .map((w) => ({ id: w.id, name: w.name }));
  const runState = useRunState(
    wf,
    orgId,
    workflowId && loaded?.version ? workflowId : null,
    pickedRun,
  );

  const save = useMutation({
    mutationFn: async (definition: WorkflowDefinition) => {
      if (!wf) throw new Error('unavailable');
      if (!workflowId) {
        const { workflow } = await wf.createWorkflow(orgId, {
          name: name.trim(),
          definition,
        });
        return { id: workflow.id, version: 1 };
      }
      const version = await wf.publishWorkflow(orgId, workflowId, definition);
      return { id: workflowId, version: version.version };
    },
    onSuccess: ({ id, version }) => {
      toast.push({ tone: 'ok', text: t('wfPublished', { version }) });
      void qc.invalidateQueries({ queryKey: wfKey(orgId) });
      void qc.invalidateQueries({ queryKey: ['workflow', orgId, id] });
      if (!workflowId) onCreated(id);
    },
    onError: () => setError(t('wfSaveFailed')),
  });

  const publish = () => {
    setError(null);
    const definition = graphToDefinition(graph);
    if (!definition) return setError(t('wfNeedStep'));
    const checked = validateWorkflowDefinition(definition);
    if (!checked.ok)
      return setError(t('wfInvalid', { details: checked.errors.join('; ') }));
    save.mutate(checked.value);
  };

  const editable = isOwner && (canvas || !readOnly);
  const triggerList: WorkflowList = list ?? {
    trigger: graph.trigger,
    steps: [],
  };
  return (
    <>
      <Header title={loaded?.workflow.name || t('wfNew')} />
      <div className="ay-scroll">
        <div className={canvas ? 'ay-wf-page canvas' : 'ay-wf-page'}>
          <Button variant="ghost" size="sm" onClick={onBack}>
            {t('wfBack')}
          </Button>
          {!wf ? (
            <div className="ay-banner info" role="note">
              {t('wfUnavailable')}
            </div>
          ) : (
            <>
              <div className="ay-stack-form ay-wf-meta">
                <label className="ay-label">
                  {t('wfName')}
                  <input
                    className="ay-field"
                    value={name}
                    placeholder={t('wfNamePlaceholder')}
                    disabled={!isOwner || !!workflowId}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <TriggerFields
                  list={triggerList}
                  setList={setTrigger}
                  disabled={!editable}
                />
                <label className="ay-label">
                  {t('wfErrorWorkflow')}
                  <select
                    className="ay-field"
                    value={graph.errorWorkflowId ?? ''}
                    disabled={!editable}
                    onChange={(e) => {
                      const id = e.target.value;
                      setGraph(({ errorWorkflowId: _old, ...g }) =>
                        id ? { ...g, errorWorkflowId: id } : g,
                      );
                    }}
                  >
                    <option value="">{t('wfErrorWorkflowNone')}</option>
                    {workflowOptions.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="muted">
                  {loaded?.version
                    ? t('wfActiveVersion', { version: loaded.version.version })
                    : t('wfNoVersion')}
                </p>
              </div>
              {wide && (
                <fieldset className="ay-wf-mode">
                  <legend className="sr-only">{t('wfModeLabel')}</legend>
                  {(['canvas', 'list'] as const).map((m) => (
                    <label key={m} className={mode === m ? 'on' : ''}>
                      <input
                        type="radio"
                        name="wf-mode"
                        checked={mode === m}
                        onChange={() => setMode(m)}
                      />
                      {m === 'canvas' ? t('wfModeCanvas') : t('wfModeList')}
                    </label>
                  ))}
                </fieldset>
              )}
              {canvas && (
                <WorkflowCanvas
                  graph={graph}
                  setGraph={setGraph}
                  agents={agents.data ?? []}
                  disabled={!isOwner}
                  steps={runState.run.data?.steps ?? []}
                  workflows={workflowOptions}
                />
              )}
              {!canvas && readOnly && (
                <div className="ay-banner warn" role="note">
                  {t('wfReadOnly')}
                </div>
              )}
              {!canvas && list && (
                <section
                  aria-label={t('wfStepsLabel')}
                  className="ay-wf-editor"
                >
                  <h3>{t('wfSteps')}</h3>
                  <StepList
                    steps={list.steps}
                    where={null}
                    list={list}
                    setList={setList}
                    agents={agents.data ?? []}
                    disabled={!editable}
                  />
                </section>
              )}
              {error && (
                <p className="ay-error" role="alert">
                  {error}
                </p>
              )}
              {editable && (
                <div className="ay-form-actions">
                  <Button
                    variant="primary"
                    loading={save.isPending}
                    disabled={!name.trim()}
                    onClick={publish}
                  >
                    {workflowId ? t('wfPublish') : t('wfPublishFirst')}
                  </Button>
                </div>
              )}
              {workflowId && loaded?.version && (
                <Runs
                  wf={wf}
                  orgId={orgId}
                  workflowId={workflowId}
                  isOwner={isOwner}
                  graph={graph}
                  state={runState}
                  onPick={setPickedRun}
                />
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function TriggerFields({
  list,
  setList,
  disabled,
}: {
  list: WorkflowList;
  setList: (l: WorkflowList) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const trigger = list.trigger;
  return (
    <>
      <label className="ay-label">
        {t('wfTrigger')}
        <select
          className="ay-field"
          value={trigger.kind}
          disabled={disabled}
          onChange={(e) =>
            setList({
              ...list,
              trigger:
                e.target.value === 'cron'
                  ? {
                      kind: 'cron',
                      cron: '0 9 * * 1',
                      timezone:
                        Intl.DateTimeFormat().resolvedOptions().timeZone ||
                        'UTC',
                    }
                  : { kind: 'manual' },
            })
          }
        >
          <option value="manual">{t('wfTriggerManual')}</option>
          <option value="cron">{t('wfTriggerCron')}</option>
        </select>
      </label>
      {trigger.kind === 'cron' && (
        <label className="ay-label">
          {t('wfCron')}
          <input
            className="ay-field"
            value={trigger.cron}
            disabled={disabled}
            onChange={(e) =>
              setList({
                ...list,
                trigger: { ...trigger, cron: e.target.value },
              })
            }
          />
        </label>
      )}
    </>
  );
}

function StepList({
  steps,
  where,
  list,
  setList,
  agents,
  disabled,
}: {
  steps: ListStep[];
  where: BranchRef;
  list: WorkflowList;
  setList: (l: WorkflowList) => void;
  agents: AgentDTO[];
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const closed = steps.at(-1)?.type === 'condition';
  const add = (kind: StepKind) =>
    setList(addStep(list, where, newStep(list, kind)));
  return (
    <>
      <ol className="ay-wf-steps">
        {steps.map((step, i) => (
          <StepCard
            key={step.id}
            step={step}
            index={i}
            count={steps.length}
            list={list}
            setList={setList}
            agents={agents}
            disabled={disabled}
          />
        ))}
      </ol>
      {!disabled &&
        (closed ? (
          <p className="muted ay-wf-hint">{t('wfAfterCondition')}</p>
        ) : (
          <fieldset className="ay-wf-add">
            <legend>{t('wfAddLabel')}</legend>
            <Button size="sm" onClick={() => add('agent')}>
              + {t('wfAddAgent')}
            </Button>
            <Button size="sm" onClick={() => add('wait')}>
              + {t('wfAddWait')}
            </Button>
            <Button size="sm" onClick={() => add('condition')}>
              + {t('wfAddCondition')}
            </Button>
          </fieldset>
        ))}
    </>
  );
}

function StepCard({
  step,
  index,
  count,
  list,
  setList,
  agents,
  disabled,
}: {
  step: ListStep;
  index: number;
  count: number;
  list: WorkflowList;
  setList: (l: WorkflowList) => void;
  agents: AgentDTO[];
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const Icon = STEP_ICON[step.type];
  const label = t(STEP_LABEL[step.type]);
  const patch = (p: Record<string, unknown>) =>
    setList(updateStep(list, step.id, p as never));
  return (
    <li
      className={`ay-wf-step ${step.type}`}
      aria-label={`${label} ${step.id}`}
    >
      <div className="ay-wf-step-head">
        <Icon size={16} aria-hidden="true" />
        <strong>{label}</strong>
        <code className="muted">{step.id}</code>
        <span className="grow" />
        {!disabled && (
          <>
            <button
              type="button"
              className="ay-icon-btn"
              aria-label={t('wfMoveUp', { id: step.id })}
              disabled={index === 0}
              onClick={() => setList(moveStep(list, step.id, -1))}
            >
              <ArrowUp size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ay-icon-btn"
              aria-label={t('wfMoveDown', { id: step.id })}
              disabled={index === count - 1}
              onClick={() => setList(moveStep(list, step.id, 1))}
            >
              <ArrowDown size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ay-icon-btn"
              aria-label={t('wfRemove', { id: step.id })}
              onClick={() => setList(removeStep(list, step.id))}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      <NodeFields
        node={step}
        patch={patch}
        agents={agents}
        disabled={disabled}
      />
      {step.type === 'condition' &&
        (['yes', 'no'] as const).map((branch) => (
          <div key={branch} className={`ay-wf-branch ${branch}`}>
            <h4>{branch === 'yes' ? t('wfBranchYes') : t('wfBranchNo')}</h4>
            {step[branch].length === 0 && (
              <p className="muted">{t('wfBranchEmpty')}</p>
            )}
            <StepList
              steps={step[branch]}
              where={{ stepId: step.id, branch }}
              list={list}
              setList={setList}
              agents={agents}
              disabled={disabled}
            />
          </div>
        ))}
    </li>
  );
}

/** Execuções do workflow e a escolhida (a mais recente por padrão); recarrega enquanto roda. */
function useRunState(
  wf: WorkflowApi | undefined,
  orgId: string,
  workflowId: string | null,
  picked: string | null,
) {
  const runs = useQuery({
    queryKey: ['workflow-runs', orgId, workflowId],
    queryFn: () =>
      (wf as WorkflowApi).workflowRuns(orgId, workflowId as string),
    enabled: !!wf && !!workflowId,
    refetchInterval: (q) =>
      q.state.data?.some((r: WorkflowRunDTO) => r.status === 'running')
        ? 5000
        : false,
  });
  const runId = picked ?? runs.data?.[0]?.id ?? null;
  const run = useQuery({
    queryKey: ['workflow-run', orgId, runId],
    queryFn: () => (wf as WorkflowApi).workflowRun(orgId, runId as string),
    enabled: !!wf && !!runId,
    refetchInterval: (q) =>
      q.state.data?.run.status === 'running' ? 5000 : false,
  });
  return { runs, runId, run };
}
type RunState = ReturnType<typeof useRunState>;

function Runs({
  wf,
  orgId,
  workflowId,
  isOwner,
  graph,
  state,
  onPick,
}: {
  wf: WorkflowApi;
  orgId: string;
  workflowId: string;
  isOwner: boolean;
  graph: WorkflowGraph;
  state: RunState;
  onPick: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { runs, runId, run } = state;
  const setPicked = onPick;
  const refresh = () => {
    void qc.invalidateQueries({
      queryKey: ['workflow-runs', orgId, workflowId],
    });
    void qc.invalidateQueries({ queryKey: ['workflow-run', orgId] });
  };
  const start = useMutation({
    mutationFn: () => wf.startWorkflowRun(orgId, workflowId),
    onSuccess: (created) => {
      toast.push({ tone: 'ok', text: t('wfRunStarted') });
      setPicked(created.id);
      refresh();
    },
  });
  const [rehearsing, setRehearsing] = useState(false);
  const [payload, setPayload] = useState('{}');
  const [payloadError, setPayloadError] = useState(false);
  const rehearse = useMutation({
    mutationFn: (input: Record<string, unknown>) =>
      wf.startWorkflowRun(orgId, workflowId, input, { rehearsal: true }),
    onSuccess: (created) => {
      toast.push({ tone: 'ok', text: t('wfRehearsalStarted') });
      setRehearsing(false);
      setPicked(created.id);
      refresh();
    },
  });
  const submitRehearsal = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload.trim() || '{}');
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setPayloadError(true);
      return;
    }
    setPayloadError(false);
    rehearse.mutate(parsed as Record<string, unknown>);
  };
  const selectedRehearsal = run.data?.run.rehearsal === true;
  const report = useQuery({
    queryKey: ['workflow-rehearsal', orgId, runId],
    queryFn: () =>
      (wf.rehearsalReport as NonNullable<WorkflowApi['rehearsalReport']>)(
        orgId,
        runId as string,
      ),
    enabled: !!wf.rehearsalReport && !!runId && selectedRehearsal,
    refetchInterval: run.data?.run.status === 'running' ? 5000 : false,
  });
  const retry = useMutation({
    mutationFn: (step: WorkflowStepDTO) =>
      wf.retryWorkflowStep(orgId, runId as string, step.id),
    onSuccess: (_r, step) => {
      toast.push({ tone: 'ok', text: t('wfRetried', { id: step.nodeId }) });
      refresh();
    },
  });
  const when = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  const decide = useMutation({
    mutationFn: (input: {
      step: WorkflowStepDTO;
      decision: 'approve' | 'deny';
    }) => wf.decideApproval(orgId, input.step.id, input.decision),
    onSuccess: () => {
      toast.push({ tone: 'ok', text: t('wfDecided') });
      refresh();
    },
  });
  const titleOf = (nodeId: string) => {
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (node?.type === 'agent' || node?.type === 'approval') return node.title;
    if (node?.type === 'decide') return node.question;
    if (node?.type === 'tool') return node.tool;
    return '';
  };
  /** Pedido de aprovação aberto no passo (GUI-68), guardado na saída enquanto espera. */
  const approvalOf = (s: WorkflowStepDTO) =>
    s.status === 'waiting'
      ? ((
          s.output as {
            approval?: { detail: string | null; expiresAt: string };
          } | null
        )?.approval ?? null)
      : null;
  const finished = run.data && run.data.run.status !== 'running';
  return (
    <section className="ay-wf-runs" aria-label={t('wfRunsLabel')}>
      <div className="ay-wf-toolbar">
        <h3>{t('wfRuns')}</h3>
        <span className="grow" />
        {isOwner && (
          <Button
            variant="ghost"
            aria-expanded={rehearsing}
            onClick={() => setRehearsing((open) => !open)}
          >
            <FlaskConical size={16} aria-hidden />
            {t('wfRehearse')}
          </Button>
        )}
        {isOwner && (
          <Button loading={start.isPending} onClick={() => start.mutate()}>
            {t('wfRunNow')}
          </Button>
        )}
      </div>
      {isOwner && rehearsing && (
        <form
          className="ay-wf-rehearsal-form"
          aria-label={t('wfRehearsalTitle')}
          onSubmit={(event) => {
            event.preventDefault();
            submitRehearsal();
          }}
        >
          <p className="muted">{t('wfRehearsalHint')}</p>
          <label>
            <span>{t('wfRehearsalPayload')}</span>
            <textarea
              rows={4}
              spellCheck={false}
              value={payload}
              aria-invalid={payloadError || undefined}
              onChange={(event) => setPayload(event.target.value)}
            />
          </label>
          {payloadError && (
            <p className="ay-error" role="alert">
              {t('wfRehearsalPayloadInvalid')}
            </p>
          )}
          <div className="ay-wf-rehearsal-actions">
            <Button type="submit" loading={rehearse.isPending}>
              {t('wfRehearsalStart')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRehearsing(false)}
            >
              {t('wfRehearsalCancel')}
            </Button>
          </div>
        </form>
      )}
      {runs.data?.length === 0 && <p className="muted">{t('wfNoRuns')}</p>}
      {!!runs.data?.length && (
        <ul className="ay-wf-runlist">
          {runs.data.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-pressed={r.id === runId}
                aria-label={t('wfRunPick', { when: when(r.createdAt) })}
                onClick={() => setPicked(r.id)}
              >
                <Tag tone={TONE[r.status]}>{t(`wfStatus_${r.status}`)}</Tag>
                {r.rehearsal && <Tag>{t('wfRehearsalTag')}</Tag>}
                <span>{when(r.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {run.data && selectedRehearsal && (
        <section
          className="ay-wf-rehearsal-report"
          aria-label={t('wfRehearsalReportLabel')}
        >
          <h4>
            <FlaskConical size={16} aria-hidden />
            {t('wfRehearsalReport')}
          </h4>
          {report.data?.length ? (
            <ol>
              {report.data.map((w) => (
                <li key={w.id}>{w.summary}</li>
              ))}
            </ol>
          ) : (
            <p className="muted">{t('wfRehearsalEmpty')}</p>
          )}
        </section>
      )}
      {run.data && (
        <>
          <h4>{t('wfTimeline')}</h4>
          <ol className="ay-wf-timeline" aria-label={t('wfTimelineLabel')}>
            {run.data.steps.map((s) => (
              <li key={s.id} className={`ay-wf-tl ${s.status}`}>
                <div className="ay-wf-step-head">
                  <strong>{titleOf(s.nodeId) || s.nodeId}</strong>
                  <Tag tone={TONE[s.status]}>
                    {t(`wfStatus_${s.status as WorkflowStepStatus}`)}
                  </Tag>
                </div>
                {s.errorCode && (
                  <p className="ay-error">
                    {t('wfError', { code: s.errorCode })}
                  </p>
                )}
                {(() => {
                  const approval = approvalOf(s);
                  if (!approval) return null;
                  return (
                    <div className="ay-wf-approval">
                      {approval.detail && <p>{approval.detail}</p>}
                      <p className="muted">
                        {t('wfApprovalWaiting', {
                          when: when(approval.expiresAt),
                        })}
                      </p>
                      {isOwner && (
                        <div className="ay-wf-approval-actions">
                          <Button
                            size="sm"
                            loading={
                              decide.isPending &&
                              decide.variables?.decision === 'approve'
                            }
                            onClick={() =>
                              decide.mutate({ step: s, decision: 'approve' })
                            }
                          >
                            {t('wfApprove')}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={
                              decide.isPending &&
                              decide.variables?.decision === 'deny'
                            }
                            onClick={() =>
                              decide.mutate({ step: s, decision: 'deny' })
                            }
                          >
                            {t('wfDeny')}
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })()}
                <details>
                  <summary>{t('wfInput')}</summary>
                  <pre>{json(s.input)}</pre>
                </details>
                <details>
                  <summary>{t('wfOutput')}</summary>
                  <pre>{json(s.output)}</pre>
                </details>
                {isOwner && finished && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={retry.isPending && retry.variables?.id === s.id}
                    onClick={() => retry.mutate(s)}
                  >
                    {t('wfRetry')}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
