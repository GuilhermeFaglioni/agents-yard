import { AgentAvatar } from '@agents-yard/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelPatch, ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { offlineAgents } from '../chat/offline';
import type { Realtime } from '../chat/realtime';
import type { ChannelDTO } from '../chat/types';
import { useChannel } from '../chat/useChannel';
import { MembersTab, TaskTab } from '../components/ChannelPanel';
import { ChannelSettings } from '../components/ChannelSettings';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { PersonAvatar } from '../components/PersonAvatar';
import { TaskForm, type TaskFormInitial } from '../components/TaskForm';
import {
  PanelToggle,
  SidePanel,
  usePanel,
  usePanelTab,
} from '../shell/AppShell';
import { presenceFromAgents } from '../shell/presence';
import { applyTaskEvent } from '../tasks/taskCache';
import {
  agentsKey,
  applyTeamEvent,
  membersKey,
  teamsKey,
} from '../team/teamCache';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Skeleton } from '../ui/Skeleton';
import { useToast } from '../ui/Toast';

const route = getRouteApi('/app/channels/$channelId');
const TABS = ['tarefa', 'membros', 'config'] as const;
type Tab = (typeof TABS)[number];

export function ChannelSkeleton() {
  return (
    <div className="ay-scroll" aria-busy="true">
      <div className="ay-col ay-skel-list">
        {[0, 1].map((i) => (
          <div className="ay-msg" key={i}>
            <Skeleton width={40} height={40} radius={12} />
            <div className="ay-skel-lines">
              <Skeleton width={i ? 100 : 140} />
              <Skeleton width={i ? '65%' : '80%'} />
              {!i && <Skeleton width="55%" />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ChannelEmpty({
  name,
  onNewTask,
}: {
  name: string;
  onNewTask: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-scroll">
      <div className="ay-state">
        <div className="big" aria-hidden="true">
          #
        </div>
        <h3>{t('channelEmptyTitle', { name })}</h3>
        <p>{t('channelEmptyBody')}</p>
        <div className="act">
          <Button variant="primary" onClick={onNewTask}>
            {t('taskNew')}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ChannelError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="ay-scroll">
      <div className="ay-state err" role="alert">
        <div className="big" aria-hidden="true">
          ⚠
        </div>
        <h3>{t('channelErrorTitle')}</h3>
        <p>{t('channelErrorBody')}</p>
        <div className="act">
          <Button onClick={onRetry}>↻ {t('retry')}</Button>
        </div>
      </div>
    </div>
  );
}

export function ChannelPage() {
  const { channelId } = route.useParams();
  const { api, realtime, me, session } = route.useRouteContext();
  const org = me.orgs[0];
  const navigate = useNavigate();
  return (
    <ChannelView
      api={api}
      realtime={realtime}
      orgId={org?.id ?? ''}
      memberId={org?.memberId ?? ''}
      userName={session.user.name}
      channelId={channelId}
      onOpenTask={(id) => void navigate({ to: '/tasks', search: { task: id } })}
    />
  );
}

/** Canal sem roteador: testável. Renderiza dentro do `AppShell`. */
export function ChannelView({
  api,
  realtime,
  orgId,
  memberId,
  userName,
  channelId,
  onOpenTask,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  /** Id da PESSOA na organização (`org.memberId`): é o autor das mensagens e o "(você)". */
  memberId: string;
  userName: string;
  channelId: string;
  onOpenTask: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const channels = useQuery({
    queryKey: ['channels', orgId],
    queryFn: () => api.channels(orgId),
  });
  const members = useQuery({
    queryKey: ['members', orgId, channelId],
    queryFn: () => api.members(orgId, channelId),
  });
  const orgPeople = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
    enabled: !!orgId,
  });
  const qc = useQueryClient();
  const allAgents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
  });
  const teams = useQuery({
    queryKey: teamsKey(orgId),
    queryFn: () => api.teams(orgId),
    enabled: !!orgId,
  });
  const [taskForm, setTaskForm] = useState<TaskFormInitial | null>(null);
  const [tab, setTab] = usePanelTab<Tab>('channel', TABS, 'tarefa');
  const panel = usePanel();
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const {
    state,
    loadStatus,
    refresh,
    send,
    retry,
    loadOlder,
    decideApproval,
    answerQuestion,
  } = useChannel({
    api,
    realtime,
    orgId,
    channelId,
    author: { kind: 'member', id: memberId, name: userName },
  });
  const summary = channels.data?.find((c) => c.id === channelId);
  const name = summary?.name ?? '';
  const channel: ChannelDTO = {
    id: channelId,
    name,
    topic: '',
    chiefAgentId: null,
    agentsAlwaysReply: false,
    createdAt: '',
    ...summary,
  };
  const guard = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch {
      toast.push({ tone: 'bad', text: t('errGeneric') });
    }
  };
  const patch = (p: ChannelPatch) =>
    guard(async () =>
      applyTeamEvent(qc, orgId, {
        type: 'channel.updated',
        channel: await api.updateChannel(orgId, channelId, p),
      }),
    );
  const refreshMembers = () =>
    qc.invalidateQueries({ queryKey: membersKey(orgId, channelId) });
  const addAgent = (id: string) =>
    guard(async () => {
      await api.addMember(orgId, channelId, { kind: 'agent', id });
      await refreshMembers();
    });
  const removeAgent = (id: string) =>
    guard(async () => {
      await api.removeMember(orgId, channelId, 'agent', id);
      await refreshMembers();
      // remover o chefe zera o chefe (§6)
      if (channel.chiefAgentId === id)
        applyTeamEvent(qc, orgId, {
          type: 'channel.updated',
          channel: { ...channel, chiefAgentId: null },
        });
    });
  const addPerson = (id: string) =>
    guard(async () => {
      await api.addMember(orgId, channelId, { kind: 'member', id });
      await refreshMembers();
    });
  const removePerson = (id: string) =>
    guard(async () => {
      await api.removeMember(orgId, channelId, 'member', id);
      await refreshMembers();
    });
  const agents = members.data?.agents ?? [];
  const people = members.data?.members ?? [];
  const lang = i18n.language === 'en-US' ? 'en-US' : 'pt-BR';
  const presence = presenceFromAgents(allAgents.data ?? [], state.runs);
  const offline = offlineAgents(state, agents);
  const selectTask = (id: string) => {
    setSelectedTask(id);
    setTab('tarefa');
    panel.setOpen(true);
  };
  const openTaskForm = (initial: TaskFormInitial) => setTaskForm(initial);
  const empty =
    state.messages.length === 0 && Object.keys(state.runs).length === 0;

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            #
          </span>{' '}
          {name}
        </h2>
        {channel.topic && (
          <span className="meta ay-topic">{channel.topic}</span>
        )}
        {members.data && (
          <>
            <div className="ay-stack">
              {people.slice(0, 3).map((p) => (
                <PersonAvatar key={p.id} id={p.id} name={p.name} small />
              ))}
              {agents.slice(0, 4).map((a) => (
                <AgentAvatar
                  key={a.id}
                  config={avatarConfig(a.avatar)}
                  seed={a.id}
                  state="idle"
                  size={24}
                  label={a.name}
                />
              ))}
            </div>
            <span className="meta">
              {t('members', { members: people.length, agents: agents.length })}
            </span>
          </>
        )}
        <span className="grow" />
        <Button variant="primary" onClick={() => openTaskForm({})}>
          <span aria-hidden="true">＋</span> {t('taskNew')}
        </Button>
        <PanelToggle />
      </header>
      {loadStatus === 'loading' ? (
        <ChannelSkeleton />
      ) : loadStatus === 'error' ? (
        <ChannelError onRetry={refresh} />
      ) : empty ? (
        <ChannelEmpty name={name} onNewTask={() => openTaskForm({})} />
      ) : (
        <MessageList
          key={`messages-${channelId}`}
          state={state}
          agents={allAgents.data ?? agents}
          lang={lang}
          onRetry={retry}
          onNearTop={loadOlder}
          onDecide={decideApproval}
          onAnswer={answerQuestion}
          selectedTaskId={panel.open && tab === 'tarefa' ? selectedTask : null}
          onSelectTask={selectTask}
          onOpenTask={onOpenTask}
          onMakeTask={(m) =>
            openTaskForm({
              title: m.body.split('\n')[0]?.slice(0, 200) ?? '',
              description: m.body,
              sourceMessageId: m.id,
            })
          }
        />
      )}
      {offline.length > 0 && (
        <div className="ay-offwrap">
          <div className="ay-offbar" role="status">
            <span aria-hidden="true">⚠</span>
            {t('offlineBar', { handle: offline[0]?.handle ?? '' })}
          </div>
        </div>
      )}
      <Composer
        key={`composer-${channelId}`}
        channelId={channelId}
        agents={agents}
        onSend={send}
      />
      {taskForm && (
        <Modal title={t('taskNew')} onClose={() => setTaskForm(null)}>
          <TaskForm
            key={taskForm.sourceMessageId ?? 'new'}
            inModal
            originChannelId={channelId}
            agents={(allAgents.data ?? []).map(
              ({ id, name, handle, avatar }) => ({ id, name, handle, avatar }),
            )}
            teams={(teams.data ?? []).map(({ id, name }) => ({ id, name }))}
            people={orgPeople.data ?? []}
            selfId={memberId}
            initial={taskForm}
            onClose={() => setTaskForm(null)}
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
          { id: 'tarefa', label: t('panelTabTask') },
          { id: 'membros', label: t('panelTabMembers') },
          { id: 'config', label: t('panelTabConfig') },
        ]}
        tab={tab}
        onTab={setTab}
      >
        {tab === 'tarefa' ? (
          <TaskTab
            api={api}
            orgId={orgId}
            task={selectedTask ? state.tasks[selectedTask] : undefined}
            onOpenFull={onOpenTask}
          />
        ) : tab === 'membros' ? (
          <MembersTab
            people={people}
            agents={agents}
            chiefId={channel.chiefAgentId}
            selfId={memberId}
            presence={presence}
          />
        ) : (
          <ChannelSettings
            key={channelId}
            channel={channel}
            people={people}
            orgPeople={orgPeople.data ?? []}
            memberAgents={(allAgents.data ?? []).filter((a) =>
              agents.some((m) => m.id === a.id),
            )}
            allAgents={allAgents.data ?? []}
            onPatch={patch}
            onAddAgent={addAgent}
            onRemoveAgent={removeAgent}
            onAddPerson={addPerson}
            onRemovePerson={removePerson}
          />
        )}
      </SidePanel>
    </>
  );
}
