import { AgentAvatar } from '@agents-yard/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import {
  AtSign,
  Hash,
  ListChecks,
  Mail,
  MonitorOff,
  Plus,
  RotateCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelPatch, ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import {
  type HelpTarget,
  liveDot,
  liveLabel,
  liveStateOf,
} from '../chat/liveState';
import { offlineAgents } from '../chat/offline';
import type { Realtime } from '../chat/realtime';
import type { ChannelDTO, MemberRef } from '../chat/types';
import { useChannel } from '../chat/useChannel';
import { AgentConnectionsTab } from '../components/AgentConnectionsTab';
import { AgentConversations } from '../components/AgentConversations';
import {
  AgentActivityTab,
  AgentProfile,
  AgentTasksTab,
} from '../components/AgentPanel';
import {
  AgentMemoryTab,
  AgentSkillsTab,
  AgentToolsTab,
} from '../components/AgentTabs7';
import { MembersTab, TaskTab } from '../components/ChannelPanel';
import { ChannelSettings } from '../components/ChannelSettings';
import { Composer } from '../components/Composer';
import { LiveHelpButton, LiveLabel } from '../components/LivePresence';
import { MessageList } from '../components/MessageList';
import { PendingDecisions } from '../components/PendingDecisions';
import { PersonAvatar } from '../components/PersonAvatar';
import { ScreenPanel } from '../components/ScreenPanel';
import { TaskActivity } from '../components/TaskActivity';
import { TaskForm, type TaskFormInitial } from '../components/TaskForm';
import { ConversationCard } from '../conversations/ConversationCard';
import { bannerConversations } from '../conversations/model';
import { useConversations } from '../conversations/useConversations';
import { agentRulesKey } from '../rules/cache';
import { ruleErrorKey } from '../rules/errors';
import {
  screenCandidateRunIds,
  useActiveScreenRun,
} from '../screen/useActiveScreenRun';
import {
  PanelToggle,
  SidePanel,
  usePanel,
  usePanelTab,
} from '../shell/AppShell';
import { panelTabKey, writeString } from '../shell/prefs';
import { presenceFromAgents } from '../shell/presence';
import { applyTaskEvent, taskDetailKey, tasksKey } from '../tasks/taskCache';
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
import { normalizeSettingsSearch } from './SettingsPage';

const route = getRouteApi('/app/channels/$channelId');
const TABS = [
  'tarefa',
  'membros',
  'config',
  'agente',
  'ferramentas',
  'conexoes',
  'skills',
  'memoria',
  'conversas',
  'tarefas',
  'atividade',
  'tela',
] as const;
type Tab = (typeof TABS)[number];
const CHANNEL_TABS: readonly Tab[] = ['tarefa', 'membros', 'config'];
/** Tela de DM = tela de canal sem configurar (README): perfil e conversas só existem com agente. */
const DM_AGENT_TABS: readonly Tab[] = [
  'agente',
  'ferramentas',
  'conexoes',
  'skills',
  'memoria',
  'conversas',
  'tarefas',
  'atividade',
];
const DM_PERSON_TABS: readonly Tab[] = ['tarefa'];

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
  const howId = useId();
  return (
    <div className="ay-scroll">
      <div className="ay-state">
        <div className="big" aria-hidden="true">
          <Hash size={40} />
        </div>
        <h3>{t('channelEmptyTitle', { name })}</h3>
        <p>{t('channelEmptyBody')}</p>
        <div className="act">
          <Button variant="primary" onClick={onNewTask}>
            {t('taskNew')}
          </Button>
        </div>
        <h4 className="ay-how-title" id={howId}>
          {t('channelHowTitle')}
        </h4>
        <ul className="ay-how" aria-labelledby={howId}>
          <li>
            <AtSign aria-hidden="true" size={16} />
            {t('channelHowMention')}
          </li>
          <li>
            <ListChecks aria-hidden="true" size={16} />
            {t('channelHowTask')}
          </li>
          <li>
            <ShieldCheck aria-hidden="true" size={16} />
            {t('channelHowApproval')}
          </li>
        </ul>
      </div>
    </div>
  );
}

export function DmEmpty({ who }: { who: MemberRef }) {
  const { t } = useTranslation();
  return (
    <div className="ay-scroll">
      <div className="ay-state">
        <div className="big" aria-hidden="true">
          <Mail size={30} aria-hidden="true" />
        </div>
        <h3>{t('dmEmptyTitle', { name: who.name })}</h3>
        <p>
          {who.kind === 'agent'
            ? t('dmEmptyBody')
            : t('dmEmptyPersonBody', { name: who.name })}
        </p>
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
          <TriangleAlert size={30} aria-hidden="true" />
        </div>
        <h3>{t('channelErrorTitle')}</h3>
        <p>{t('channelErrorBody')}</p>
        <div className="act">
          <Button onClick={onRetry}>
            <RotateCw size={14} aria-hidden="true" /> {t('retry')}
          </Button>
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
  const qc = useQueryClient();
  return (
    <ChannelView
      api={api}
      realtime={realtime}
      orgId={org?.id ?? ''}
      memberId={org?.memberId ?? ''}
      isOwner={org?.role === 'owner'}
      userName={session.user.name}
      channelId={channelId}
      onOpenTask={(id) => void navigate({ to: '/tasks', search: { task: id } })}
      onOpenChannel={(id) =>
        void navigate({ to: '/channels/$channelId', params: { channelId: id } })
      }
      onManageConnections={(tab) =>
        void navigate({
          to: '/settings',
          search: normalizeSettingsSearch({ tab }),
        })
      }
      onOpenRules={(agentId) => {
        writeString(panelTabKey(session.user.id, 'agent'), 'rules');
        void navigate({
          to: '/agents',
          search: { tab: 'agents', id: agentId },
        });
      }}
      onOpenDm={async (target) => {
        const channel = await api.openDm(org?.id ?? '', target);
        applyTeamEvent(qc, org?.id ?? '', { type: 'channel.created', channel });
        void navigate({
          to: '/channels/$channelId',
          params: { channelId: channel.id },
        });
      }}
    />
  );
}

/** Canal sem roteador: testável. Renderiza dentro do `AppShell`. */
export function ChannelView({
  api,
  realtime,
  orgId,
  memberId,
  isOwner = false,
  userName,
  channelId,
  onOpenTask,
  onOpenChannel,
  onManageConnections,
  onOpenRules,
  onOpenDm,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  /** Id da PESSOA na organização (`org.memberId`): é o autor das mensagens e o "(você)". */
  memberId: string;
  /** Só o dono edita ferramentas, memória e skills do agente. */
  isOwner?: boolean;
  userName: string;
  channelId: string;
  onOpenTask: (id: string) => void;
  /** Link de passo "Enviou para…": abre a conversa de destino. */
  onOpenChannel?: ((channelId: string) => void) | undefined;
  /** Conexões do agente: abre Configurações → MCPs/CLIs. */
  onManageConnections?: ((tab: 'mcps' | 'clis') => void) | undefined;
  /** "Ver regras" no cartão de aprovação negada: abre a aba Regras do agente. */
  onOpenRules?: ((agentId: string) => void) | undefined;
  /** ✉ Mensagem (lista de membros): abre (ou cria) a DM com a pessoa ou o agente. */
  onOpenDm?:
    | ((target: {
        kind: 'agent' | 'member';
        id: string;
      }) => void | Promise<void>)
    | undefined;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const channels = useQuery({
    queryKey: ['channels', orgId],
    queryFn: () => api.channels(orgId),
  });
  const summary = channels.data?.find((c) => c.id === channelId);
  const isDm = summary?.kind === 'dm';
  // canal carregado sem a conversa (ex.: DM agente↔agente): somente leitura
  const readOnlyRoute = channels.isSuccess && !summary;
  const members = useQuery({
    queryKey: ['members', orgId, channelId],
    queryFn: () => api.members(orgId, channelId),
    enabled: !!summary && !isDm,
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
  // DM agente↔agente aberta a partir de um link "Enviou DM para @x": painel somente leitura
  const [roConv, setRoConv] = useState<{
    agentId: string;
    channelId: string;
  } | null>(null);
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
  const convs = useConversations(api, orgId, channelId);
  const convAgents = allAgents.data ?? [];
  const convByOpening = new Map(
    convs.conversations.flatMap((c) =>
      c.openingMessageId ? [[c.openingMessageId, c] as const] : [],
    ),
  );
  const convBanner = bannerConversations(
    convs.conversations,
    new Set(state.messages.map((m) => m.id)),
  );
  /** Responder ao agente com "Lembrar como regra": a regra só é salva se a resposta valeu (R10). */
  const answerWithRule = async (
    id: string,
    answer: string,
    opts?: { rememberRule: string },
  ) => {
    const ok = await answerQuestion(id, answer);
    const agentId = state.questions[id]?.agentId;
    if (!ok || !opts || !agentId) return;
    try {
      await api.createRule(orgId, agentId, opts.rememberRule);
      void qc.invalidateQueries({ queryKey: agentRulesKey(orgId, agentId) });
      toast.push({ tone: 'ok', text: t('ruleFromAnswerSaved') });
    } catch (e) {
      // 409 `rule_limit`: a resposta valeu, só a regra não coube nas 50
      toast.push({
        tone: 'bad',
        text: t(
          ruleErrorKey(e) === 'ruleLimitReached'
            ? 'ruleFromAnswerLimit'
            : 'ruleFromAnswerFailed',
        ),
      });
    }
  };
  const name = summary?.name ?? '';
  const channel: ChannelDTO = {
    id: channelId,
    name,
    topic: '',
    chiefAgentId: null,
    agentsAlwaysReply: false,
    createdAt: '',
    kind: 'channel',
    dmWith: null,
    unread: 0,
    ...summary,
  };
  const dmAgentId = channel.dmWith?.kind === 'agent' ? channel.dmWith.id : '';
  const dmTasks = useQuery({
    queryKey: tasksKey(orgId, {
      assignee: { kind: 'agent', id: dmAgentId },
      includeSubtasks: true,
    }),
    queryFn: () =>
      api.tasks(orgId, {
        assignee: { kind: 'agent', id: dmAgentId },
        includeSubtasks: true,
      }),
    enabled: !!dmAgentId,
  });
  const other = channel.kind === 'dm' ? channel.dmWith : null;
  const dmAgent =
    other?.kind === 'agent'
      ? (allAgents.data ?? []).find((a) => a.id === other.id)
      : undefined;
  const guard = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch {
      toast.push({ tone: 'bad', text: t('errGeneric') });
    }
  };
  const navigateTo = useNavigate();
  const removeChannel = () =>
    guard(async () => {
      await api.deleteChannel(orgId, channelId);
      await qc.invalidateQueries({ queryKey: ['channels', orgId] });
      void navigateTo({ to: '/' });
    });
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
  const agents = dmAgent
    ? [
        {
          id: dmAgent.id,
          name: dmAgent.name,
          handle: dmAgent.handle,
          avatar: dmAgent.avatar,
        },
      ]
    : (members.data?.agents ?? []);
  const people = members.data?.members ?? [];
  const lang = i18n.language === 'en-US' ? 'en-US' : 'pt-BR';
  const presence = presenceFromAgents(allAgents.data ?? [], state.runs);
  const offline = offlineAgents(state, agents);
  const offlineFirst = offline[0];
  const navigateToAgent = useNavigate();
  const dmTabs = other?.kind === 'agent' ? DM_AGENT_TABS : DM_PERSON_TABS;
  const baseTabs = other ? dmTabs : CHANNEL_TABS;
  const screenRunId = useActiveScreenRun(
    api,
    realtime,
    orgId,
    screenCandidateRunIds(state.runs),
    {
      poll: Object.values(state.runs).some(
        (r) => !['done', 'failed', 'canceled'].includes(r.status),
      ),
    },
  );
  const screenRun = screenRunId ? state.runs[screenRunId] : undefined;
  const screenAgent = screenRun
    ? (allAgents.data ?? []).find((a) => a.id === screenRun.agentId)
    : undefined;
  const startedByMe =
    screenRun?.startedByMemberId != null &&
    screenRun.startedByMemberId === memberId;
  const withScreen = screenRunId ? [...baseTabs, 'tela' as Tab] : baseTabs;
  const validTabs: readonly Tab[] =
    roConv && !withScreen.includes('conversas')
      ? [...withScreen, 'conversas']
      : withScreen;
  const convAgent = roConv
    ? (allAgents.data ?? []).find((a) => a.id === roConv.agentId)
    : dmAgent;
  const openChannel = (id: string, fromAgentId?: string) => {
    const known = channels.data?.some((c) => c.id === id);
    const from = (allAgents.data ?? []).find((a) => a.id === fromAgentId);
    if (known || !from) return onOpenChannel?.(id);
    setRoConv({ agentId: from.id, channelId: id });
    setTab('conversas');
    panel.setOpen(true);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando a execução com tela muda
  useEffect(() => {
    if (!screenRunId) return;
    setTab('tela');
    panel.setOpenTransient(true);
  }, [screenRunId]);
  const shownTab: Tab = validTabs.includes(tab) ? tab : (validTabs[0] as Tab);
  const openPanelTab = (next: Tab) => {
    setTab(next);
    panel.setOpen(true);
  };
  const localTask = selectedTask ? state.tasks[selectedTask] : undefined;
  // "via tarefa": a tarefa pode não estar no canal (as mensagens só trazem id e título)
  const fetchedTask = useQuery({
    queryKey: taskDetailKey(orgId, selectedTask ?? ''),
    queryFn: () => api.task(orgId, selectedTask as string),
    enabled: !!selectedTask && !localTask,
  });
  const panelTask = localTask ?? fetchedTask.data?.task;
  const lastReadable = [...state.messages]
    .reverse()
    .find((m) => m.status === 'sent' && !m.id.startsWith('run-'))?.id;
  // marca como lida ao ver a última mensagem (só com a aba visível)
  const [seen, setSeen] = useState(() => !document.hidden);
  useEffect(() => {
    const on = () => setSeen(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: roda quando a última mensagem muda
  useEffect(() => {
    if (!seen || loadStatus !== 'ready' || !lastReadable) return;
    let live = true;
    api
      .markRead(orgId, channelId, lastReadable)
      .then(() => {
        if (live)
          applyTeamEvent(qc, orgId, {
            type: 'channel.unread',
            channelId,
            unread: 0,
          });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seen, loadStatus, lastReadable, channelId, orgId]);
  const selectTask = (id: string) => {
    setSelectedTask(id);
    // na DM com agente, a tarefa abre dentro da aba Tarefas (com "← Tarefas")
    setTab(other?.kind === 'agent' ? 'tarefas' : 'tarefa');
    panel.setOpen(true);
  };
  const stateText = (id: string) => {
    const d = presence[id]?.dot;
    return d === 'wait'
      ? t('presenceWaiting')
      : d === 'work'
        ? t('presenceWorking')
        : d === 'off'
          ? t('presenceOffline')
          : t('presenceIdle');
  };
  /** GUI-24: estado vivo do agente; "digitando" só existe aqui, pelos deltas deste canal. */
  const liveOfAgent = (id: string) => {
    const activity = (allAgents.data ?? []).find((a) => a.id === id)?.activity;
    const typing = Object.values(state.runs).some(
      (r) => r.agentId === id && r.status === 'running' && r.delta.length > 0,
    );
    return liveStateOf(activity ?? { state: 'idle' }, { typing });
  };
  const openHelp = (help: HelpTarget) => {
    if (help.kind === 'task') return onOpenTask(help.id);
    if (help.id === channelId && screenRunId) return openPanelTab('tela');
    return openChannel(help.id);
  };
  const otherLive = other?.kind === 'agent' ? liveOfAgent(other.id) : null;
  const otherLegacy =
    !otherLive ||
    otherLive.legacy ||
    (otherLive.state === 'idle' && presence[other?.id ?? '']?.dot !== 'idle');
  const openTaskForm = (initial: TaskFormInitial) => setTaskForm(initial);
  const empty =
    state.messages.length === 0 && Object.keys(state.runs).length === 0;

  return (
    <>
      {readOnlyRoute ? (
        <header className="ay-chead">
          <h2>{t('dmAgentConvBadge')}</h2>
        </header>
      ) : other ? (
        <header className="ay-chead">
          {other.kind === 'agent' ? (
            <span className="ay-av-wrap">
              <AgentAvatar
                config={avatarConfig(dmAgent?.avatar ?? null)}
                seed={other.id}
                state={otherLive?.avatar ?? 'idle'}
                size={34}
                label={other.name}
              />
              <i
                className={`ay-st ${
                  otherLegacy || !otherLive
                    ? (presence[other.id]?.dot ?? 'idle')
                    : liveDot(otherLive)
                }`}
                role="img"
                aria-label={
                  otherLegacy || !otherLive
                    ? stateText(other.id)
                    : liveLabel(t, otherLive)
                }
              />
            </span>
          ) : (
            <PersonAvatar id={other.id} name={other.name} />
          )}
          <div className="ay-dm-id">
            <h2>{other.name}</h2>
            <span className="meta">
              {other.kind === 'agent' ? (
                <>
                  {otherLegacy || !otherLive ? (
                    <span
                      className={`ay-dm-state ${presence[other.id]?.dot ?? 'idle'}`}
                    >
                      {stateText(other.id)}
                    </span>
                  ) : (
                    <LiveLabel live={otherLive} />
                  )}
                  {` · ${
                    other.role === 'workspace_bot'
                      ? t('workspaceBot')
                      : `@${other.handle}`
                  }`}
                </>
              ) : (
                t('dmPerson')
              )}
            </span>
          </div>
          <span className="grow" />
          {otherLive && <LiveHelpButton live={otherLive} onOpen={openHelp} />}
          {other.kind === 'agent' && (
            <Button variant="ghost" onClick={() => openPanelTab('agente')}>
              {t('dmProfile')}
            </Button>
          )}
          <PanelToggle />
        </header>
      ) : (
        <header className="ay-chead">
          <h2 title={name}>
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
                {agents.slice(0, 4).map((a) => {
                  const live = liveOfAgent(a.id);
                  return (
                    <AgentAvatar
                      key={a.id}
                      config={avatarConfig(a.avatar)}
                      seed={a.id}
                      state={live.avatar}
                      size={24}
                      label={`${a.name} · ${liveLabel(t, live)}`}
                    />
                  );
                })}
              </div>
              <span className="meta ay-chead-count ay-members">
                {`${t('memberCount', { count: people.length })} · ${t('agentCount', { count: agents.length })}`}
              </span>
            </>
          )}
          <span className="grow" />
          <Button
            variant="primary"
            className="ay-chead-new"
            onClick={() => openTaskForm({})}
          >
            <Plus size={14} aria-hidden="true" />{' '}
            <span className="ay-chead-new-label">{t('taskNew')}</span>
          </Button>
          <PanelToggle />
        </header>
      )}
      {convBanner.length > 0 && (
        <section className="ay-conv-banners" aria-label={t('convBanner')}>
          {convBanner.map((c) => (
            <ConversationCard
              key={c.id}
              banner
              conversation={c}
              agents={convAgents}
              onStop={convs.stop}
            />
          ))}
        </section>
      )}
      {loadStatus === 'loading' ? (
        <ChannelSkeleton />
      ) : loadStatus === 'error' ? (
        <ChannelError onRetry={refresh} />
      ) : empty && readOnlyRoute ? (
        <p className="ay-panel-hint">{t('dmConvEmpty')}</p>
      ) : empty && other ? (
        <DmEmpty who={other} />
      ) : empty ? (
        <ChannelEmpty name={name} onNewTask={() => openTaskForm({})} />
      ) : (
        <MessageList
          key={`messages-${channelId}`}
          orgId={orgId}
          readOnly={readOnlyRoute}
          state={state}
          agents={allAgents.data ?? agents}
          lang={lang}
          onRetry={retry}
          onNearTop={loadOlder}
          onDecide={decideApproval}
          isOwner={isOwner}
          onOpenMcpSettings={() => onManageConnections?.('mcps')}
          onAnswer={answerWithRule}
          onOpenRules={onOpenRules}
          selectedTaskId={
            panel.open && shownTab === 'tarefa' ? selectedTask : null
          }
          onSelectTask={selectTask}
          onOpenTask={onOpenTask}
          onRetryRun={(runId) => api.retryRun(orgId, runId)}
          onLoadRunLog={(runId) => api.runLog(orgId, runId)}
          renderConversation={(messageId) => {
            const c = convByOpening.get(messageId);
            return c ? (
              <ConversationCard
                conversation={c}
                agents={convAgents}
                onStop={convs.stop}
              />
            ) : null;
          }}
          renderTaskActivity={(id) => (
            <TaskActivity
              api={api}
              orgId={orgId}
              taskId={id}
              agents={allAgents.data ?? agents}
              titles={Object.fromEntries(
                Object.values(state.tasks).flatMap((x) => [
                  [x.id, x.title] as const,
                  ...x.subtasks.map((s) => [s.id, s.title] as const),
                ]),
              )}
              onOpenChannel={openChannel}
            />
          )}
          onOpenChannel={openChannel}
          onMakeTask={
            other
              ? undefined
              : (m) =>
                  openTaskForm({
                    title: m.body.split('\n')[0]?.slice(0, 200) ?? '',
                    description: m.body,
                    sourceMessageId: m.id,
                  })
          }
        />
      )}
      {other?.kind === 'agent' && !readOnlyRoute && (
        <PendingDecisions
          api={api}
          orgId={orgId}
          isOwner={isOwner}
          match={(item) =>
            item.agentId === other.id && item.channelId !== channelId
          }
          onOpenTask={onOpenTask}
        />
      )}
      {offlineFirst && (
        <div className="ay-offwrap">
          <div className="ay-offbar" role="status">
            <span aria-hidden="true">
              <MonitorOff size={16} />
            </span>
            <span>{t('offlineBar', { handle: offlineFirst.handle })}</span>
            <button
              type="button"
              className="ay-offsee"
              onClick={() =>
                void navigateToAgent({
                  to: '/agents',
                  search: { tab: 'agents', id: offlineFirst.id },
                })
              }
            >
              {t('offlineSee')}
            </button>
          </div>
        </div>
      )}
      {readOnlyRoute ? (
        <div className="ay-rofoot">{t('dmReadOnlyFoot')}</div>
      ) : (
        <Composer
          key={`composer-${channelId}`}
          channelId={channelId}
          agents={other ? [] : agents}
          onSend={send}
          placeholder={
            other ? t('dmComposer', { name: other.name }) : undefined
          }
        />
      )}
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
      {!readOnlyRoute && (
        <SidePanel
          tabs={[
            ...(other
              ? [
                  ...(other.kind === 'agent'
                    ? [
                        { id: 'agente' as const, label: t('dmProfile') },
                        {
                          id: 'ferramentas' as const,
                          label: t('agentPanelTools'),
                        },
                        {
                          id: 'conexoes' as const,
                          label: t('agentPanelConnections'),
                        },
                        { id: 'skills' as const, label: t('agentPanelSkills') },
                        {
                          id: 'memoria' as const,
                          label: t('agentPanelMemory'),
                        },
                        {
                          id: 'conversas' as const,
                          label: t('panelTabConversations'),
                        },
                        { id: 'tarefas' as const, label: t('panelTabTasks') },
                        {
                          id: 'atividade' as const,
                          label: t('agentPanelActivity'),
                        },
                      ]
                    : [{ id: 'tarefa' as const, label: t('panelTabTask') }]),
                ]
              : [
                  { id: 'tarefa' as const, label: t('panelTabTask') },
                  { id: 'membros' as const, label: t('panelTabMembers') },
                  { id: 'config' as const, label: t('panelTabConfig') },
                ]),
            ...(screenRunId
              ? [{ id: 'tela' as const, label: t('agentPanelScreen') }]
              : []),
            ...(roConv && !(other?.kind === 'agent')
              ? [
                  {
                    id: 'conversas' as const,
                    label: t('panelTabConversations'),
                  },
                ]
              : []),
          ]}
          tab={shownTab}
          onTab={setTab}
        >
          {shownTab === 'tela' && screenRunId ? (
            <ScreenPanel
              key={screenRunId}
              api={api}
              realtime={realtime}
              orgId={orgId}
              runId={screenRunId}
              agentName={screenAgent?.name ?? ''}
              memberId={memberId}
              canControl={isOwner || startedByMe}
            />
          ) : shownTab === 'tarefa' ? (
            <TaskTab
              api={api}
              orgId={orgId}
              task={panelTask}
              onOpenFull={onOpenTask}
            />
          ) : shownTab === 'tarefas' ? (
            selectedTask ? (
              <>
                <Button variant="ghost" onClick={() => setSelectedTask(null)}>
                  {t('dmBackTasks')}
                </Button>
                <TaskTab
                  api={api}
                  orgId={orgId}
                  task={panelTask}
                  onOpenFull={onOpenTask}
                />
              </>
            ) : (
              <AgentTasksTab
                tasks={dmTasks.data ?? []}
                onOpenTask={selectTask}
              />
            )
          ) : shownTab === 'atividade' && dmAgent ? (
            <AgentActivityTab
              agent={dmAgent}
              tasks={dmTasks.data ?? []}
              onOpenTask={selectTask}
            />
          ) : shownTab === 'ferramentas' && dmAgent ? (
            <AgentToolsTab
              api={api}
              orgId={orgId}
              agent={dmAgent}
              isOwner={isOwner}
            />
          ) : shownTab === 'conexoes' && dmAgent ? (
            <AgentConnectionsTab
              key={dmAgent.id}
              api={api}
              orgId={orgId}
              agent={dmAgent}
              isOwner={isOwner}
              onManage={onManageConnections}
              onOpenTools={() => setTab('ferramentas')}
            />
          ) : shownTab === 'skills' && dmAgent ? (
            <AgentSkillsTab
              key={dmAgent.id}
              api={api}
              orgId={orgId}
              agent={dmAgent}
              isOwner={isOwner}
            />
          ) : shownTab === 'memoria' && dmAgent ? (
            <AgentMemoryTab
              key={dmAgent.id}
              api={api}
              orgId={orgId}
              agent={dmAgent}
              isOwner={isOwner}
            />
          ) : shownTab === 'agente' && dmAgent ? (
            <AgentProfile
              agent={dmAgent}
              tasks={dmTasks.data ?? []}
              onOpenTask={selectTask}
              onOpenChannel={(id) => openHelp({ kind: 'channel', id })}
            />
          ) : shownTab === 'conversas' && convAgent ? (
            <AgentConversations
              key={`${convAgent.id}:${roConv?.channelId ?? ''}`}
              api={api}
              realtime={realtime}
              orgId={orgId}
              agent={convAgent}
              agents={allAgents.data ?? []}
              initialOpen={roConv?.channelId ?? null}
              onOpenTask={selectTask}
              onOpenChannel={openChannel}
            />
          ) : shownTab === 'membros' ? (
            <MembersTab
              people={people}
              agents={agents}
              chiefId={channel.chiefAgentId}
              selfId={memberId}
              presence={presence}
              onMessage={onOpenDm}
            />
          ) : shownTab === 'config' ? (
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
              onDelete={isOwner ? removeChannel : undefined}
            />
          ) : null}
        </SidePanel>
      )}
    </>
  );
}
