import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import {
  BellOff,
  Check,
  Circle,
  Hourglass,
  Plus,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  type ChatApi,
  type TaskPatch,
  type TaskSubmission,
} from '../chat/api';
import type { Realtime } from '../chat/realtime';
import type {
  AgentDTO,
  RunDTO,
  TaskDTO,
  TaskEventDTO,
  TeamDTO,
} from '../chat/types';
import { useActiveScreenRun } from '../screen/useActiveScreenRun';
import { useTaskFeed } from '../tasks/feedContext';
import { followUpOf, hiddenByFollowUp, isCheckup } from '../tasks/followUp';
import {
  criterionView,
  isClosed,
  isVerifying,
  isWaitingSubtasks,
  STATUS_KEY,
  taskErrorKey,
} from '../tasks/model';
import { applyTaskEvent, taskDetailKey } from '../tasks/taskCache';
import { hydrateFeed, liveRunOf, type TaskFeed } from '../tasks/taskFeed';
import { liveRunOfTree, taskRunsKey } from '../tasks/taskRuns';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Tag, type TagTone } from '../ui/Tag';
import { AssigneeAvatar } from './Assignee';
import { DueTag } from './DueTag';
import { Markdown } from './Markdown';
import { PendingDecisions } from './PendingDecisions';
import { ScreenPanel } from './ScreenPanel';
import { SentLabel } from './StepsList';
import { TaskActivity } from './TaskActivity';

/** Bloco "Tela" da execução viva da tarefa; só aparece com sessão de navegador/desktop. */
function TaskScreen(p: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  runIds: string[];
  live: boolean;
  agentName: string;
  memberId: string;
  canControl: (runId: string) => boolean;
}) {
  const active = useActiveScreenRun(p.api, p.realtime, p.orgId, p.runIds, {
    poll: p.live,
  });
  if (!active) return null;
  return (
    <ScreenPanel
      key={active}
      api={p.api}
      realtime={p.realtime}
      orgId={p.orgId}
      runId={active}
      agentName={p.agentName}
      memberId={p.memberId}
      canControl={p.canControl(active)}
    />
  );
}

import { SubmissionModal } from './SubmissionModal';
import { TaskForm } from './TaskForm';

const TONE: Record<TaskDTO['status'], TagTone> = {
  open: 'info',
  in_progress: 'info',
  in_review: 'warn',
  done: 'ok',
  blocked: 'danger',
  canceled: 'accent',
};

const bodyOf = (e: TaskEventDTO, t: TFunction) => {
  const d = e.data as Record<string, unknown> | null;
  if (!d) return '';
  if (e.kind === 'review_verdict') {
    const verdict =
      d.verdict === 'approved'
        ? t('taskReviewApproved')
        : t('taskReviewChangesRequested');
    const findings = Array.isArray(d.findings)
      ? d.findings.map(String).join('; ')
      : '';
    return findings ? `${verdict}: ${findings}` : verdict;
  }
  if (e.kind === 'fix_round' && typeof d.round === 'number')
    return t('taskFixRoundBody', { round: d.round });
  const primary =
    typeof d.body === 'string'
      ? d.body
      : typeof d.reason === 'string'
        ? d.reason
        : typeof d.summary === 'string'
          ? d.summary
          : '';
  const finalText = typeof d.finalText === 'string' ? d.finalText : '';
  return [primary, finalText]
    .filter((text) => text && text !== primary)
    .join('\n\n');
};

export type TaskDetailProps = {
  task: TaskDTO;
  events: TaskEventDTO[];
  /** Título da tarefa mãe (trilha ←); nulo enquanto carrega ou se não for subtarefa. */
  parentTitle: string | null;
  /** Nome do líder, quando a tarefa é de um time. */
  leaderName: string | null;
  verifying: boolean;
  /** Em andamento com filhas abertas e sem execução ativa. */
  waiting?: boolean;
  /** Permissões (a UI só oferece; o servidor decide e erra com 403). */
  canEdit: boolean;
  canReview: boolean;
  canComplete: boolean;
  canCancel: boolean;
  error?: string | null;
  busy?: boolean;
  onOpenTask: (id: string) => void;
  /** `false` = falhou: o texto digitado é preservado (o erro aparece no painel). */
  onComment: (body: string) => void | boolean | Promise<void | boolean>;
  onAddSubtask: (title: string) => void | boolean | Promise<void | boolean>;
  onEdit: () => void;
  onReview: () => void;
  onComplete: () => void;
  onCancel: () => void;
  onSeeConversation?: ((channelId: string) => void) | undefined;
};

/** Aba "Detalhes" (wireframe 02): faixa, atribuída a, verificador, subtarefas, critérios, origem e ações. */
export function TaskDetailView(p: TaskDetailProps) {
  const { t, i18n } = useTranslation();
  const { task } = p;
  const [comment, setComment] = useState('');
  const [sub, setSub] = useState('');
  const views = criterionView(task, p.events);
  const passed = views.filter((v) => v.verdict === 'passed').length;
  const closed = isClosed(task.status);
  const blocked = task.status === 'blocked';
  const canAddSub = !closed && task.status !== 'in_review';
  const doneSubs = task.subtasks.filter((s) => s.status === 'done').length;
  return (
    <div className="ay-taskdetail">
      {task.parentTaskId && (
        <button
          type="button"
          className="ay-crumb"
          onClick={() => p.onOpenTask(task.parentTaskId as string)}
        >
          {p.parentTitle
            ? t('taskBackToParent', { title: p.parentTitle })
            : t('taskBackToParentGeneric')}
        </button>
      )}
      {blocked ? (
        <div className="ay-banner danger" role="alert">
          <b>
            <TriangleAlert size={14} aria-hidden="true" />{' '}
            {t('taskBannerBlocked')}
          </b>
          {task.blocker && <p>{task.blocker.reason}</p>}
          {task.blocker?.needs && (
            <p>
              <i>{t('taskBlockedNeeds')}</i> {task.blocker.needs}
            </p>
          )}
        </div>
      ) : p.verifying ? (
        <div className="ay-banner info" role="status">
          <b>
            <Hourglass size={14} aria-hidden="true" />{' '}
            {t('taskBannerVerifying')}
          </b>
          <p>
            {t('taskBannerVerifyingBody', { handle: task.verifier.handle })}
          </p>
        </div>
      ) : p.waiting ? (
        <div className="ay-banner info" role="status">
          <b>
            <Hourglass size={14} aria-hidden="true" />{' '}
            {t('taskBannerWaitingSubtasks')}
          </b>
          <p>{t('taskBannerWaitingSubtasksBody')}</p>
        </div>
      ) : task.hasBlockedChild ? (
        <div className="ay-banner danger" role="alert">
          <b>
            <TriangleAlert size={14} aria-hidden="true" />{' '}
            {t('taskBannerChildBlocked')}
          </b>
          <p>{t('taskBannerChildBlockedBody')}</p>
        </div>
      ) : null}

      <div className="ay-td-head">
        <h3>{task.title}</h3>
        <Tag tone={TONE[task.status]} data-status={task.status}>
          {t(STATUS_KEY[task.status])}
        </Tag>
      </div>
      {task.description ? (
        <Markdown text={task.description} />
      ) : (
        <p className="ay-panel-hint">{t('taskNoDescription')}</p>
      )}

      <div className="ay-k">{t('taskAssignedTo')}</div>
      <div className="ay-mem">
        <AssigneeAvatar assignee={task.assignee} size={28} />
        <span>
          {task.assignee.name}
          <small>
            {task.assignee.kind === 'team'
              ? p.leaderName
                ? t('taskAssigneeLeader', { name: p.leaderName })
                : t('assigneeTeam')
              : task.assignee.kind === 'member'
                ? t('taskAssigneePersonRole')
                : t('taskAssigneeResponsible')}
          </small>
        </span>
      </div>
      <div className="ay-mem">
        <span className="ay-ver-dot" aria-hidden="true">
          <Check size={14} aria-hidden="true" />
        </span>
        <span>
          {task.verifier.name}
          <small>{t('taskVerifier')}</small>
        </span>
      </div>
      <div className="ay-k">{t('taskDueRow')}</div>
      <p className="ay-panel-hint ay-due-row">
        {task.dueAt ? (
          <>
            <time dateTime={task.dueAt}>
              {new Date(task.dueAt).toLocaleString(i18n.language, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </time>{' '}
            <DueTag task={task} />
            {!closed && (
              <small className="ay-due-reminder">
                {t('taskDueReminderLine', {
                  n: task.reminderOffsetMinutes ?? 60,
                })}
              </small>
            )}
          </>
        ) : (
          t('taskDueNone')
        )}
      </p>
      <div className="ay-k">{t('followUpTaskRow')}</div>
      <p className="ay-panel-hint">
        {t(`followUp_${followUpOf(task).mode}`)}
        {followUpOf(task).mode === 'checkups' &&
          ` · ${t('followUpMinutes', { n: followUpOf(task).interval })}`}
      </p>

      <div className="ay-k">
        {task.subtasks.length > 0
          ? t('taskSubtasksCount', {
              done: doneSubs,
              total: task.subtasks.length,
            })
          : t('taskSubtasks')}
      </div>
      {task.subtasks.map((s) => (
        <button
          type="button"
          key={s.id}
          className={`ay-sub${s.status === 'done' ? ' d' : ''}`}
          onClick={() => p.onOpenTask(s.id)}
        >
          <span className={`ay-cb${s.status === 'done' ? ' d' : ''}`}>
            {s.status === 'done' ? (
              <Check size={12} aria-hidden="true" />
            ) : null}
          </span>
          <span className="st-t">{s.title}</span>
          <Tag tone={TONE[s.status]}>{t(STATUS_KEY[s.status])}</Tag>
          <AssigneeAvatar assignee={s.assignee} size={20} />
        </button>
      ))}
      {canAddSub && (
        <form
          className="ay-addsub"
          onSubmit={async (e) => {
            e.preventDefault();
            const title = sub.trim();
            if (!title) return;
            if ((await p.onAddSubtask(title)) !== false) setSub('');
          }}
        >
          <Plus size={14} aria-hidden="true" />
          <input
            aria-label={t('taskSubtaskAdd')}
            placeholder={t('taskSubtaskAddPlaceholder')}
            value={sub}
            onChange={(e) => setSub(e.target.value)}
          />
        </form>
      )}
      {task.subtasks.length > 0 && (
        <p className="ay-panel-hint">{t('taskSubtaskHint')}</p>
      )}

      <div className="ay-k">
        {t('taskPanelCriteria', { count: `${passed}/${task.criteria.length}` })}
      </div>
      <ul className="ay-criteria">
        {views.map((c) => (
          <li key={c.id} data-verdict={c.verdict}>
            <div className={`ay-crit${c.verdict === 'passed' ? ' d' : ''}`}>
              <span aria-hidden="true">
                {c.verdict === 'passed' ? (
                  <Check size={14} aria-hidden="true" />
                ) : c.verdict === 'failed' ? (
                  <X size={14} aria-hidden="true" />
                ) : (
                  <Circle size={14} aria-hidden="true" />
                )}
              </span>
              <span>
                {c.text}
                <span className="sr-only">
                  {' '}
                  (
                  {t(
                    c.verdict === 'passed'
                      ? 'taskVerdictPassed'
                      : c.verdict === 'failed'
                        ? 'taskVerdictFailed'
                        : 'taskVerdictPending',
                  )}
                  )
                </span>
              </span>
            </div>
            {c.evidence && (
              <div className="ay-evidence">
                <small>{t('taskEvidence')}</small>
                <Markdown text={c.evidence} />
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="ay-k">{t('taskOrigin')}</div>
      <p className="ay-td-origin">
        {task.origin
          ? t('taskOriginBody', { name: task.origin.channelName })
          : t('taskOriginNone')}{' '}
        {task.origin && p.onSeeConversation && (
          <button
            type="button"
            className="ay-link"
            onClick={() =>
              p.onSeeConversation?.(
                (task.origin as { channelId: string }).channelId,
              )
            }
          >
            {t('taskOriginSee')}
          </button>
        )}
      </p>
      {task.originKind && task.originKind !== 'manual' && (
        <p className="ay-td-origin">
          {t(
            task.originKind === 'routine'
              ? 'taskOriginRoutine'
              : task.originKind === 'webhook'
                ? 'taskOriginWebhook'
                : task.originKind === 'app_event'
                  ? 'taskOriginAppEvent'
                  : 'taskOriginAgent',
          )}
        </p>
      )}

      {!closed && (
        <>
          <div className="ay-k">{t('taskActions')}</div>
          <div className="ay-td-actions">
            {p.canEdit && (
              <Button size="sm" disabled={p.busy} onClick={p.onEdit}>
                {t('taskEdit')}
              </Button>
            )}
            {p.canReview && (
              <Button size="sm" disabled={p.busy} onClick={p.onReview}>
                {t('taskReview')}
              </Button>
            )}
            {p.canComplete && (
              <Button
                size="sm"
                variant="primary"
                disabled={p.busy}
                onClick={p.onComplete}
              >
                {t('taskComplete')}
              </Button>
            )}
            {p.canCancel && (
              <Button
                size="sm"
                variant="danger"
                disabled={p.busy}
                onClick={p.onCancel}
              >
                {t('taskCancel')}
              </Button>
            )}
          </div>
          <form
            className="ay-taskcomment"
            data-blocked={blocked}
            onSubmit={async (e) => {
              e.preventDefault();
              const body = comment.trim();
              if (!body) return;
              if ((await p.onComment(body)) !== false) setComment('');
            }}
          >
            <label>
              {blocked ? t('taskCommentBlocked') : t('taskComment')}
              <textarea
                className="ay-field"
                rows={2}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
            <div className="ay-taskform-actions">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={p.busy || !comment.trim()}
              >
                {t('taskSendComment')}
              </Button>
            </div>
          </form>
        </>
      )}
      {p.error && (
        <p className="ay-error" role="alert">
          {t(p.error)}
        </p>
      )}
    </div>
  );
}

/** Aba "Atividade": linha do tempo dos eventos + o que os agentes estão fazendo (eventos com `taskId`, R5). */
export function TaskActivityView({
  events,
  feed,
  taskId,
  task,
  agentName,
  liveRun,
  onOpenChannel,
}: {
  events: TaskEventDTO[];
  feed: TaskFeed;
  taskId: string;
  /** Acompanhamento da tarefa: em check-ups/só resultado o chat esconde passos; os detalhes continuam inteiros. */
  task?: Pick<TaskDTO, 'followUp' | 'followUpInterval'> | undefined;
  agentName: (agentId: string) => string;
  /** Execução em curso (da árvore); sem ela, vale a do feed. */
  liveRun?: Pick<RunDTO, 'agentId' | 'status'> | undefined;
  /** Abre a conversa de destino de um `message_sent`. */
  onOpenChannel?:
    | ((channelId: string, fromAgentId?: string) => void)
    | undefined;
}) {
  const { t } = useTranslation();
  const items: { key: string; at: string; node: React.ReactNode }[] = [
    ...events.map((e) => ({
      key: `e${e.id}`,
      at: e.createdAt,
      node: (
        <>
          <b>
            {t(`taskEvent_${e.kind}`, { defaultValue: e.kind })}
            {e.kind === 'started' && e.data.reason === 'child_done'
              ? ` · ${t('taskRunReason_child_done')}`
              : ''}
          </b>
          {e.actor.kind !== 'system' && e.actor.name
            ? ` · ${e.actor.name}`
            : ''}
          {e.kind === 'message_sent' && typeof e.data.to === 'string' ? (
            <p className="ay-sent">
              <SentLabel
                keyPrefix="taskActivity"
                to={e.data.to}
                channelId={
                  typeof e.data.channelId === 'string' ? e.data.channelId : null
                }
                onOpen={
                  onOpenChannel
                    ? (cid) =>
                        onOpenChannel(
                          cid,
                          e.actor.kind === 'agent' ? e.actor.id : undefined,
                        )
                    : undefined
                }
              />
            </p>
          ) : (
            bodyOf(e, t) && <Markdown text={bodyOf(e, t)} />
          )}
        </>
      ),
    })),
    ...(feed[taskId]?.messages ?? [])
      .filter(
        (m) =>
          (m.author.kind === 'agent' || isCheckup(m)) &&
          !hiddenByFollowUp(m, task),
      )
      .map((m) => ({
        key: `m${m.id}`,
        at: m.createdAt,
        node: (
          <>
            <b>
              {m.author.kind === 'agent'
                ? m.author.name
                : t('checkupBadge', { n: followUpOf(task ?? {}).interval })}
            </b>
            <Markdown text={m.body} />
          </>
        ),
      })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const live = liveRun ?? liveRunOf(feed, taskId);
  return (
    <div className="ay-tl">
      {followUpOf(task ?? {}).mode !== 'live' && (
        <div className="ay-strip" role="note">
          <BellOff size={14} aria-hidden="true" /> {t('followUpHiddenNote')}
        </div>
      )}
      {items.length === 0 && !live && (
        <p className="ay-panel-hint">{t('taskActivityEmpty')}</p>
      )}
      {items.map((i) => (
        <div className="ay-tl-i ok" key={i.key}>
          {i.node}
          <small>
            <time dateTime={i.at}>{new Date(i.at).toLocaleString()}</time>
          </small>
        </div>
      ))}
      {live && (
        <div className="ay-tl-i now" role="status">
          {live.status === 'running'
            ? t('taskActivityWorking', { name: agentName(live.agentId) })
            : `${agentName(live.agentId)} · ${t(`taskActivityRunStatus_${live.status}`, { defaultValue: live.status })}`}
          <span className="ay-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
    </div>
  );
}

export type TaskPanelProps = {
  api: ChatApi;
  orgId: string;
  taskId: string;
  view: 'details' | 'activity';
  /** Meu id de membro na org (comparação de criador/responsável e cache de pendências). */
  memberId?: string | undefined;
  isOwner?: boolean;
  agents?: AgentDTO[];
  teams?: TeamDTO[];
  onOpenTask: (id: string) => void;
  onSeeConversation?: ((channelId: string) => void) | undefined;
  /** Passo 10: com tempo real, o painel mostra a "Tela" da execução viva da tarefa. */
  realtime?: Realtime | undefined;
};

/** Painel ligado à API (R1): carrega `{task, events}`; as ações devolvem a tarefa e o tempo real atualiza o resto. */
export function TaskPanel({
  api,
  orgId,
  taskId,
  view,
  memberId,
  isOwner = false,
  agents = [],
  teams = [],
  onOpenTask,
  onSeeConversation,
  realtime,
}: TaskPanelProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const feed = useTaskFeed();
  const detail = useQuery({
    queryKey: taskDetailKey(orgId, taskId),
    queryFn: () => api.task(orgId, taskId),
  });
  const parentId = detail.data?.task.parentTaskId ?? null;
  const parent = useQuery({
    queryKey: taskDetailKey(orgId, parentId ?? ''),
    queryFn: () => api.task(orgId, parentId as string),
    enabled: !!parentId,
  });
  const tree = useQuery({
    queryKey: taskRunsKey(orgId, taskId),
    queryFn: () => {
      if (!api.taskRuns) throw new Error('taskRuns indisponível');
      return api.taskRuns(orgId, taskId);
    },
    enabled: !!api.taskRuns,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [submit, setSubmit] = useState<'complete' | 'review' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const apply = (task: TaskDTO) =>
    applyTaskEvent(qc, orgId, { type: 'task.updated', task }, memberId);
  const refetch = () =>
    void qc.invalidateQueries({ queryKey: taskDetailKey(orgId, taskId) });
  const run = async (call: () => Promise<TaskDTO>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      apply(await call());
      return true;
    } catch (e) {
      setError(taskErrorKey(e instanceof ApiError ? e.code : undefined));
      if (e instanceof ApiError && e.status === 409) refetch();
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (detail.isError)
    return (
      <p className="ay-error" role="alert">
        {t('loadError')}
      </p>
    );
  if (!detail.data) return <p className="ay-panel-hint">{t('loading')}</p>;
  const { task, events } = detail.data;
  const fullFeed = hydrateFeed(
    feed,
    task.id,
    detail.data.messages,
    detail.data.runs,
  );
  const treeTaskIds = new Set([
    task.id,
    ...task.subtasks.map((s) => s.id),
    ...(tree.data?.runs ?? []).flatMap((r) => (r.taskId ? [r.taskId] : [])),
  ]);
  // a árvore vem da raiz: numa subtarefa, só o que é dela
  const pending = (
    <PendingDecisions
      api={api}
      orgId={orgId}
      isOwner={isOwner}
      match={({ taskId: id }) =>
        id !== null &&
        (task.parentTaskId ? id === task.id : treeTaskIds.has(id))
      }
    />
  );
  if (view === 'activity')
    return (
      <>
        {pending}
        <TaskActivity
          api={api}
          orgId={orgId}
          taskId={task.id}
          agents={agents}
          titles={{
            [task.id]: task.title,
            ...Object.fromEntries(task.subtasks.map((s) => [s.id, s.title])),
          }}
          onOpenChannel={onSeeConversation}
          defaultOpen
        />
        <TaskActivityView
          events={events}
          feed={fullFeed}
          taskId={task.id}
          task={task}
          agentName={(id) => agents.find((a) => a.id === id)?.name ?? '…'}
          liveRun={liveRunOfTree(tree.data?.runs, task.id)}
          onOpenChannel={onSeeConversation}
        />
      </>
    );
  const isCreator =
    task.createdBy.kind === 'member' && task.createdBy.id === memberId;
  const open = !isClosed(task.status);
  const canEdit = open && (isOwner || isCreator);
  if (editing)
    return (
      <TaskForm
        agents={[]}
        initial={{
          title: task.title,
          description: task.description,
          criteria: task.criteria.map((c) => ({ id: c.id, text: c.text })),
          dueAt: task.dueAt ?? null,
          reminderOffsetMinutes: task.reminderOffsetMinutes ?? 60,
        }}
        onClose={() => setEditing(false)}
        onSubmitEdit={async (patch: TaskPatch) => {
          try {
            apply(await api.updateTask(orgId, taskId, patch));
          } catch (e) {
            // task_closed/task_active: o estado local está velho; o erro aparece no formulário
            if (e instanceof ApiError && e.status === 409) refetch();
            throw e;
          }
        }}
      />
    );
  const liveRun =
    liveRunOfTree(tree.data?.runs, task.id) ?? liveRunOf(fullFeed, task.id);
  const leader =
    task.assignee.kind === 'team'
      ? (teams.find((x) => x.id === task.assignee.id)?.leader.name ?? null)
      : null;
  const screenRunIds = [
    ...new Set([
      ...(liveRun ? [liveRun.id] : []),
      ...(tree.data?.runs ?? [])
        .filter((r) => r.taskId === task.id)
        .map((r) => r.id)
        .sort()
        .reverse()
        .slice(0, 5),
    ]),
  ];
  const agentName =
    agents.find((a) => a.id === liveRun?.agentId)?.name ??
    (task.assignee.kind === 'agent' ? task.assignee.name : '');
  return (
    <>
      {pending}
      {realtime && (
        <TaskScreen
          api={api}
          realtime={realtime}
          orgId={orgId}
          runIds={screenRunIds}
          live={!!liveRun}
          agentName={agentName}
          memberId={memberId ?? ''}
          canControl={(id) =>
            isOwner ||
            (tree.data?.runs ?? []).find((r) => r.id === id)
              ?.startedByMemberId === memberId ||
            (liveRun?.id === id && liveRun.startedByMemberId === memberId)
          }
        />
      )}
      <TaskDetailView
        task={task}
        events={events}
        parentTitle={parent.data?.task.title ?? null}
        leaderName={leader}
        waiting={isWaitingSubtasks(
          task,
          !!liveRun && liveRun.status !== 'waiting_agents',
        )}
        verifying={isVerifying(task, agents, liveRun?.reason === 'verify')}
        canEdit={canEdit}
        canReview={(isOwner || isCreator) && task.status === 'in_progress'}
        canComplete={
          task.assignee.kind === 'member' &&
          task.assignee.id === memberId &&
          task.status === 'in_progress'
        }
        canCancel={open && (isOwner || isCreator)}
        error={error}
        busy={busy}
        onOpenTask={onOpenTask}
        onSeeConversation={onSeeConversation}
        onEdit={() => setEditing(true)}
        onReview={() => setSubmit('review')}
        onComplete={() => setSubmit('complete')}
        onCancel={() => setConfirmCancel(true)}
        onComment={(body) => run(() => api.commentTask(orgId, taskId, body))}
        onAddSubtask={async (title) => {
          setError(null);
          try {
            await api.createTask(orgId, {
              title,
              criteria: [t('taskSubtaskDefaultCriterion')],
              assignee: { kind: task.assignee.kind, id: task.assignee.id },
              parentTaskId: task.id,
            });
            refetch();
            void qc.invalidateQueries({ queryKey: ['tasks', orgId] });
            return true;
          } catch (e) {
            setError(taskErrorKey(e instanceof ApiError ? e.code : undefined));
            return false;
          }
        }}
      />
      {submit && (
        <SubmissionModal
          task={task}
          mode={submit}
          onClose={() => setSubmit(null)}
          onSubmit={async (input: TaskSubmission) => {
            apply(
              submit === 'complete'
                ? await api.completeTask(orgId, taskId, input)
                : await api.reviewTask(orgId, taskId, input),
            );
          }}
        />
      )}
      {confirmCancel && (
        <Dialog
          title={t('taskCancelConfirmTitle')}
          message={t('taskCancelConfirmBody')}
          confirmLabel={t('taskCancelConfirm')}
          danger
          loading={busy}
          onCancel={() => setConfirmCancel(false)}
          onConfirm={async () => {
            await run(() => api.cancelTask(orgId, taskId));
            setConfirmCancel(false);
          }}
        />
      )}
    </>
  );
}
