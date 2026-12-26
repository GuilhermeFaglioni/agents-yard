import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { CircleCheck, Plus, RotateCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { type BoardView, TaskBoard } from '../components/TaskBoard';
import { AssigneeOptions, TaskForm } from '../components/TaskForm';
import { TaskPanel } from '../components/TaskPanel';
import {
  PanelToggle,
  SidePanel,
  usePanel,
  usePanelTab,
} from '../shell/AppShell';
import { useTaskFeed } from '../tasks/feedContext';
import {
  isActive,
  isVerifying,
  isWaitingSubtasks,
  parseAssignee,
  type TaskFilter,
} from '../tasks/model';
import { applyTaskEvent, tasksKey } from '../tasks/taskCache';
import { liveRunOf } from '../tasks/taskFeed';
import { agentsKey, teamsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { useToast } from '../ui/Toast';

const route = getRouteApi('/app/tasks');
const TABS = ['details', 'activity'] as const;

export type TasksSearch = { task?: string; new?: '1' };
/** `?task=` abre o painel; `?new=1` abre o modal "Nova tarefa" (paleta ⌘K, GUI-26). */
export function normalizeTasksSearch(
  search: Record<string, unknown>,
): TasksSearch {
  return {
    ...(search.new === '1' || search.new === 1 ? { new: '1' as const } : {}),
    ...(typeof search.task === 'string' && search.task
      ? { task: search.task }
      : {}),
  };
}

export function TasksPage() {
  const { api, me, realtime } = route.useRouteContext();
  const { task: openId, new: startNew } = route.useSearch();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <TasksView
      api={api}
      orgId={org?.id ?? ''}
      memberId={org?.memberId}
      isOwner={org?.role === 'owner'}
      realtime={realtime}
      openId={openId}
      startCreating={startNew === '1'}
      onCreatingDone={() =>
        void navigate({ to: '/tasks', search: openId ? { task: openId } : {} })
      }
      onOpen={(id) =>
        void navigate({ to: '/tasks', search: id ? { task: id } : {} })
      }
      onSeeConversation={(channelId) =>
        void navigate({ to: '/channels/$channelId', params: { channelId } })
      }
    />
  );
}

/** Página sem roteador (testável): filtros, quadro, painel da tarefa e modal "Nova tarefa". Renderiza no `AppShell`. */
export function TasksView({
  api,
  orgId,
  memberId,
  isOwner,
  realtime,
  openId,
  onOpen,
  onSeeConversation,
  startCreating = false,
  onCreatingDone,
}: {
  api: ChatApi;
  orgId: string;
  memberId?: string | undefined;
  isOwner?: boolean;
  realtime?: import('../chat/realtime').Realtime | undefined;
  openId?: string | undefined;
  onOpen: (id: string | undefined) => void;
  onSeeConversation?: ((channelId: string) => void) | undefined;
  /** Abre o modal "Nova tarefa" ao montar ou quando passa a valer (`/tasks?new=1`). */
  startCreating?: boolean;
  onCreatingDone?: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const panel = usePanel();
  const feed = useTaskFeed();
  const [tab, setTab] = usePanelTab('tasks', TABS, 'details');
  const [mine, setMine] = useState(false);
  const [view, setView] = useState<BoardView>('status');
  const [assignee, setAssignee] = useState('');
  const [subs, setSubs] = useState(false);
  const [creating, setCreatingState] = useState(startCreating);
  useEffect(() => {
    if (startCreating) setCreatingState(true);
  }, [startCreating]);
  const setCreating = (next: boolean) => {
    setCreatingState(next);
    if (!next && startCreating) onCreatingDone?.();
  };

  const ref = parseAssignee(assignee);
  const filter: TaskFilter = {
    ...(mine ? { mine: true } : {}),
    ...(ref ? { assignee: ref } : {}),
    ...(subs ? { includeSubtasks: true } : {}),
  };
  const tasks = useQuery({
    queryKey: tasksKey(orgId, filter),
    queryFn: () => api.tasks(orgId, filter),
    enabled: !!orgId,
  });
  const agents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
    enabled: !!orgId,
  });
  const teams = useQuery({
    queryKey: teamsKey(orgId),
    queryFn: () => api.teams(orgId),
    enabled: !!orgId,
  });
  const people = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
    enabled: !!orgId,
  });
  const pickers = {
    agents: (agents.data ?? []).map(({ id, name, handle, avatar }) => ({
      id,
      name,
      handle,
      avatar,
    })),
    teams: (teams.data ?? []).map(({ id, name }) => ({ id, name })),
    people: people.data ?? [],
    selfId: memberId,
  };
  // O painel nasce fechado: só abre ao escolher uma tarefa (ou pelo ▥). A preferência salva não vale aqui.
  const { setOpenTransient, restoreOpen } = panel;
  const initialOpenId = useRef(openId);
  useEffect(() => {
    setOpenTransient(!!initialOpenId.current);
    return restoreOpen;
  }, [setOpenTransient, restoreOpen]);
  // Seleção que muda depois do mount (link de dentro do app, busca ⌘K): abre o painel sem gravar a preferência.
  useEffect(() => {
    if (openId) setOpenTransient(true);
  }, [openId, setOpenTransient]);
  // Fechar o painel limpa a seleção.
  const wasOpen = useRef(panel.open);
  useEffect(() => {
    if (wasOpen.current && !panel.open && openId) onOpen(undefined);
    wasOpen.current = panel.open;
  }, [panel.open, openId, onOpen]);
  const select = (id: string) => {
    onOpen(id);
    panel.setOpen(true);
  };

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            <CircleCheck size={16} aria-hidden="true" />
          </span>{' '}
          {t('tasksTitle')}
        </h2>
        <span className="grow" />
        <Button variant="primary" onClick={() => setCreating(true)}>
          <Plus size={14} aria-hidden="true" /> {t('taskNew')}
        </Button>
        <PanelToggle />
      </header>
      <div className="ay-toolbar">
        <SegmentedControl
          idPrefix="tasks-filter"
          ariaLabel={t('tasksTitle')}
          value={mine ? 'mine' : 'all'}
          onChange={(id) => setMine(id === 'mine')}
          items={[
            { id: 'all', label: t('tasksTabAll') },
            { id: 'mine', label: t('tasksFilterMine') },
          ]}
        />
        <SegmentedControl
          idPrefix="tasks-view"
          ariaLabel={t('tasksViewLabel')}
          value={view}
          onChange={(id) => setView(id as BoardView)}
          items={[
            { id: 'status', label: t('tasksViewStatus') },
            { id: 'assignee', label: t('tasksViewAssignee') },
          ]}
        />
        <select
          className="ay-selbox"
          aria-label={t('tasksFilterAssignee')}
          value={assignee}
          onChange={(e) => setAssignee(e.target.value)}
        >
          <option value="">{t('tasksAllAssignees')}</option>
          <AssigneeOptions {...pickers} />
        </select>
        <button
          type="button"
          className={`ay-toggle${subs ? ' on' : ''}`}
          aria-pressed={subs}
          title={t('tasksSubtasksHint')}
          onClick={() => setSubs(!subs)}
        >
          {t('tasksSubtasks')}
        </button>
      </div>
      {tasks.isError ? (
        <div className="ay-scroll">
          <div className="ay-state err" role="alert">
            <div className="big" aria-hidden="true">
              <TriangleAlert size={30} aria-hidden="true" />
            </div>
            <h3>{t('tasksErrorTitle')}</h3>
            <p>{t('tasksErrorBody')}</p>
            <div className="act">
              <Button onClick={() => void tasks.refetch()}>
                <RotateCw size={14} aria-hidden="true" /> {t('retry')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <TaskBoard
          tasks={(tasks.data ?? []).filter((x) => !mine || isActive(x.status))}
          view={view}
          emptyHint={!mine && !ref}
          loading={tasks.isLoading}
          selectedId={openId ?? null}
          onSelect={select}
          isWaiting={(task) =>
            isWaitingSubtasks(task, !!liveRunOf(feed, task.id))
          }
          isVerifying={(task) =>
            isVerifying(
              task,
              agents.data ?? [],
              liveRunOf(feed, task.id)?.reason === 'verify',
            )
          }
        />
      )}
      {creating && (
        <Modal title={t('taskNew')} onClose={() => setCreating(false)}>
          <TaskForm
            inModal
            {...pickers}
            onClose={() => setCreating(false)}
            onSubmit={async (input) => {
              const task = await api.createTask(orgId, input);
              applyTaskEvent(
                qc,
                orgId,
                { type: 'task.updated', task },
                memberId,
              );
              void qc.invalidateQueries({ queryKey: ['tasks', orgId] });
              toast.push({
                tone: 'ok',
                text: t('taskCreatedToast', { title: task.title }),
              });
            }}
          />
        </Modal>
      )}
      <SidePanel
        tabs={[
          { id: 'details', label: t('taskPanelTabDetails') },
          { id: 'activity', label: t('taskPanelTabActivity') },
        ]}
        tab={tab}
        onTab={setTab}
      >
        {openId ? (
          <TaskPanel
            key={openId}
            api={api}
            orgId={orgId}
            taskId={openId}
            view={tab}
            memberId={memberId}
            isOwner={isOwner ?? false}
            agents={agents.data ?? []}
            teams={teams.data ?? []}
            onOpenTask={select}
            onSeeConversation={onSeeConversation}
            realtime={realtime}
          />
        ) : (
          <p className="ay-panel-hint">{t('taskPanelSelect')}</p>
        )}
      </SidePanel>
    </>
  );
}
