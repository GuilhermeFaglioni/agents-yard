import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { Plus, RotateCw, TriangleAlert, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentInput, AgentPatch, ChatApi } from '../chat/api';
import type { Realtime } from '../chat/realtime';
import type { AgentDTO, TeamDTO } from '../chat/types';
import { AgentBrowserDesktopTab } from '../components/AgentBrowserDesktopTab';
import { AgentCard, TeamCard } from '../components/AgentCards';
import { AgentConfigForm } from '../components/AgentConfigForm';
import { AgentConnectionsTab } from '../components/AgentConnectionsTab';
import { AgentConversations } from '../components/AgentConversations';
import { AgentFollowUpSection } from '../components/AgentFollowUpSection';
import { AgentGoalsTab } from '../components/AgentGoalsTab';
import { AgentActivityTab, AgentProfile } from '../components/AgentPanel';
import { AgentRulesTab } from '../components/AgentRulesTab';
import {
  AgentMemoryTab,
  AgentSkillsTab,
  AgentToolsTab,
  TeamMemoryTab,
  TeamSkillsTab,
} from '../components/AgentTabs7';
import { AvatarModal } from '../components/AvatarModal';
import { FirstUseGuide } from '../components/FirstUseGuide';
import { NewAgentModal } from '../components/NewAgentModal';
import { NewTeamModal } from '../components/NewTeamModal';
import {
  TeamConfigTab,
  TeamMembersTab,
  TeamOverview,
} from '../components/TeamPanel';
import { TemplatePickerModal } from '../components/TemplatePickerModal';
import { cliToolsKey } from '../connections/cache';
import { fetchModelsApi, type ModelsApi, modelsKey } from '../models/api';
import type { TemplateDraft } from '../onboarding/templates';
import {
  PanelToggle,
  SidePanel,
  usePanel,
  usePanelTab,
} from '../shell/AppShell';
import { tasksKey } from '../tasks/taskCache';
import {
  type AgentServerError,
  deleteErrorOf,
  saveErrorOf,
  teamErrorKey,
} from '../team/agentErrors';
import { agentsKey, applyTeamEvent, teamsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import { normalizeSettingsSearch } from './SettingsPage';

const route = getRouteApi('/app/agents');
const NO_REALTIME: Realtime = { connect: () => () => {} };
const AGENT_TABS = [
  'profile',
  'tools',
  'connections',
  'skills',
  'rules',
  'goals',
  'browser',
  'memory',
  'conversations',
  'activity',
  'config',
] as const;
const TEAM_TABS = [
  'overview',
  'members',
  'skills',
  'memory',
  'config',
] as const;
export type AgentsTab = 'agents' | 'teams';

export function AgentsPage() {
  const { api, realtime, me } = route.useRouteContext();
  const search = route.useSearch();
  const navigate = useNavigate();
  const org = me.orgs[0];
  const qc = useQueryClient();
  const openDm = async (agentId: string) => {
    const channel = await api.openDm(org?.id ?? '', {
      kind: 'agent',
      id: agentId,
    });
    applyTeamEvent(qc, org?.id ?? '', { type: 'channel.created', channel });
    void navigate({
      to: '/channels/$channelId',
      params: { channelId: channel.id },
    });
  };
  const go = (next: { tab?: AgentsTab; id?: string }) =>
    void navigate({
      to: '/agents',
      search: {
        tab: next.tab ?? search.tab ?? 'agents',
        ...(next.id ? { id: next.id } : {}),
      },
    });
  return (
    <AgentsView
      api={api}
      orgId={org?.id ?? ''}
      isOwner={org?.role === 'owner'}
      memberId={org?.memberId}
      tab={search.tab ?? 'agents'}
      selectedId={search.id}
      newKind={search.new}
      onTab={(tab) => go({ tab })}
      onSelect={(id) => go({ id })}
      onClearSelection={() => go({})}
      onNewHandled={() =>
        void navigate({
          to: '/agents',
          replace: true,
          search: {
            tab: search.tab ?? 'agents',
            ...(search.id ? { id: search.id } : {}),
          },
        })
      }
      onOpenTask={(task) => void navigate({ to: '/tasks', search: { task } })}
      onOpenTasks={() => void navigate({ to: '/tasks' })}
      onOpenChannels={() => void navigate({ to: '/' })}
      onManageSkills={() =>
        void navigate({ to: '/settings', search: { tab: 'skills' } })
      }
      onManageConnections={(tab) =>
        void navigate({
          to: '/settings',
          search: normalizeSettingsSearch({ tab }),
        })
      }
      onOpenTeamFiles={(teamId) =>
        void navigate({ to: '/files', search: { root: `team:${teamId}` } })
      }
      realtime={realtime}
      onMessage={(agentId) => void openDm(agentId)}
      onOpenChannel={(channelId) =>
        void navigate({ to: '/channels/$channelId', params: { channelId } })
      }
    />
  );
}

function CardsSkeleton() {
  return (
    <div className="ay-grid" aria-busy="true">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div className="ay-ac static" key={i} aria-hidden="true">
          <div className="top">
            <Skeleton width={52} height={52} radius={15} />
            <div className="ay-skel-lines">
              <Skeleton width="60%" />
              <Skeleton width="40%" />
            </div>
          </div>
          <Skeleton />
          <Skeleton width="80%" />
        </div>
      ))}
    </div>
  );
}

/** Página "Agentes e times" (wireframe 03) sem roteador: testável. Renderiza dentro do `AppShell`. */
export function AgentsView({
  api,
  orgId,
  isOwner,
  memberId,
  tab,
  selectedId,
  newKind,
  onTab,
  onSelect,
  onClearSelection,
  onNewHandled,
  onOpenTask,
  onOpenTasks,
  onOpenChannels,
  onManageSkills,
  onManageConnections,
  onOpenTeamFiles,
  realtime = NO_REALTIME,
  onMessage,
  onOpenChannel,
  modelsApi = fetchModelsApi,
}: {
  api: ChatApi;
  orgId: string;
  /** Só o dono cria/edita/apaga agentes e times. */
  isOwner: boolean;
  /** Meu id de membro: o autor de uma regra a edita/apaga mesmo sem ser dono. */
  memberId?: string | undefined;
  tab: AgentsTab;
  selectedId?: string | undefined;
  /** `?new=agent|team|template` (atalho "+" da lateral, guia): abre o modal ao entrar. */
  newKind?: 'agent' | 'team' | 'template' | undefined;
  onTab: (tab: AgentsTab) => void;
  onSelect: (id: string) => void;
  /** Tira o `id` da URL (ex.: o item selecionado foi apagado). */
  onClearSelection?: () => void;
  onNewHandled?: () => void;
  /** Tempo real da aba Conversas (conversa entre agentes aberta no painel). */
  realtime?: Realtime;
  /** Provedores de IA dos formulários do agente (padrão: a API real). */
  modelsApi?: ModelsApi;
  /** ✉ Mensagem: abre a DM com o agente. */
  onMessage?: ((agentId: string) => void) | undefined;
  onOpenChannel?: ((channelId: string) => void) | undefined;
  onOpenTask: (id: string) => void;
  /** Guia de primeiro uso (GUI-27): "Ver tarefas". */
  onOpenTasks?: (() => void) | undefined;
  /** Guia de primeiro uso (GUI-27): "Abrir um canal" (a raiz leva ao primeiro canal). */
  onOpenChannels?: (() => void) | undefined;
  /** "Gerenciar skills" nas abas Skills: leva a `/settings?tab=skills`. */
  onManageSkills?: (() => void) | undefined;
  /** Leva a Configurações → MCPs/CLIs (conexões do agente). */
  onManageConnections?: ((tab: 'mcps' | 'clis') => void) | undefined;
  /** Time Dev: "Ver arquivos do time" abre a tela Arquivos nesse time. */
  onOpenTeamFiles?: ((teamId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const panel = usePanel();
  const [agentTab, setAgentTab] = usePanelTab('agent', AGENT_TABS, 'profile');
  const [teamTab, setTeamTab] = usePanelTab('team', TEAM_TABS, 'overview');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState<
    'agent' | 'team' | 'template' | null
  >(null);
  const [editingAvatar, setEditingAvatar] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busyDelete, setBusyDelete] = useState(false);
  const [agentError, setAgentError] = useState<AgentServerError | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);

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
  const models = useQuery({
    queryKey: modelsKey(orgId),
    queryFn: () => modelsApi.load(orgId),
    enabled: !!orgId && isOwner,
  });
  const tasks = useQuery({
    queryKey: tasksKey(orgId, { includeSubtasks: true }),
    queryFn: () => api.tasks(orgId, { includeSubtasks: true }),
    enabled: !!orgId,
  });
  useEffect(() => {
    if (!newKind) return;
    if (isOwner) setCreating(newKind);
    onNewHandled?.();
  }, [newKind, isOwner, onNewHandled]);

  const clis = useQuery({
    queryKey: [...cliToolsKey(orgId), 'teams'],
    queryFn: () => api.cliTools(orgId),
    enabled: !!orgId,
  });
  const allClis = clis.data ?? [];
  const allAgents = agents.data ?? [];
  const allTeams = teams.data ?? [];
  const allTasks = tasks.data ?? [];
  const needle = q.trim().toLowerCase();
  const match = (...parts: string[]) =>
    !needle || parts.some((p) => p.toLowerCase().includes(needle));
  const shownAgents = allAgents.filter((a) =>
    match(a.name, a.handle, a.description),
  );
  const shownTeams = allTeams.filter((x) => match(x.name, x.description));
  const agent =
    tab === 'agents' ? allAgents.find((a) => a.id === selectedId) : undefined;
  const team =
    tab === 'teams' ? allTeams.find((x) => x.id === selectedId) : undefined;
  const titleOf = (a: AgentDTO) =>
    a.activity.taskId
      ? (allTasks.find((x) => x.id === a.activity.taskId)?.title ?? null)
      : null;

  const count = (state: AgentDTO['activity']['state']) =>
    allAgents.filter((a) => a.activity.state === state).length;
  const select = (id: string) => {
    setAgentError(null);
    setTeamError(null);
    onSelect(id);
    panel.setOpen(true);
  };
  const putTeam = (team: TeamDTO) =>
    applyTeamEvent(qc, orgId, { type: 'team.updated', team });
  const fail = (text = t('errGeneric')) => toast.push({ tone: 'bad', text });

  const createAgent = async (
    draft: Parameters<
      NonNullable<React.ComponentProps<typeof NewAgentModal>['onSubmit']>
    >[0],
  ) => {
    // só a criação rejeita (o modal volta à identidade); avatar e time são ajustes posteriores
    let agent = await api.createAgent(orgId, draft.input as AgentInput);
    applyTeamEvent(qc, orgId, { type: 'agent.updated', agent });
    try {
      agent = await api.updateAgent(orgId, agent.id, { avatar: draft.avatar });
      applyTeamEvent(qc, orgId, { type: 'agent.updated', agent });
    } catch {
      fail(t('agentAvatarSaveFailed'));
    }
    if (draft.teamId)
      try {
        putTeam(await api.addTeamMember(orgId, draft.teamId, agent.id));
      } catch {
        fail();
      }
    toast.push({
      tone: 'ok',
      text: t('agentCreated', { handle: agent.handle }),
    });
    select(agent.id);
  };

  /** GUI-27: cria pelas rotas existentes (agente, depois regras e objetivos); só o agente rejeita. */
  const createFromTemplate = async (draft: TemplateDraft) => {
    const agent = await api.createAgent(orgId, {
      name: draft.name,
      handle: draft.handle,
      description: draft.description,
      instructions: draft.instructions,
      model: null,
      effort: null,
      tools: draft.tools,
    });
    applyTeamEvent(qc, orgId, { type: 'agent.updated', agent });
    let failed = 0;
    for (const text of draft.rules)
      try {
        await api.createRule(orgId, agent.id, text);
      } catch {
        failed++;
      }
    for (const text of draft.goals)
      try {
        await api.createGoal(orgId, agent.id, text);
      } catch {
        failed++;
      }
    toast.push(
      failed > 0
        ? {
            tone: 'bad',
            text: t('tplPartial', { handle: agent.handle, count: failed }),
          }
        : { tone: 'ok', text: t('tplCreated', { handle: agent.handle }) },
    );
    select(agent.id);
  };

  const saveAgent = async (input: AgentPatch) => {
    if (!agent) return;
    setAgentError(null);
    try {
      const saved = await api.updateAgent(orgId, agent.id, input);
      applyTeamEvent(qc, orgId, { type: 'agent.updated', agent: saved });
      toast.push({ tone: 'ok', text: t('agentSaved') });
    } catch (e) {
      setAgentError(saveErrorOf(e));
    }
  };
  const removeAgent = async () => {
    if (!agent) return;
    setBusyDelete(true);
    setAgentError(null);
    try {
      await api.deleteAgent(orgId, agent.id);
      applyTeamEvent(qc, orgId, { type: 'agent.deleted', agentId: agent.id });
      setConfirmDelete(false);
      toast.push({ tone: 'ok', text: t('agentDeleted') });
      onClearSelection?.();
      panel.setOpen(false);
    } catch (e) {
      setConfirmDelete(false);
      setAgentError(deleteErrorOf(e));
    } finally {
      setBusyDelete(false);
    }
  };

  const guardTeam = async (fn: () => Promise<unknown>, ok?: string) => {
    setTeamError(null);
    try {
      await fn();
      if (ok) toast.push({ tone: 'ok', text: ok });
    } catch (e) {
      setTeamError(teamErrorKey(e));
    }
  };

  return (
    <>
      <header className="ay-chead ay-chead-agents">
        <h2>{t('agentsAndTeams')}</h2>
        <SegmentedControl
          idPrefix="agents-tab"
          ariaLabel={t('agentsTabsLabel')}
          value={tab}
          onChange={(id) => onTab(id as AgentsTab)}
          items={[
            {
              id: 'agents',
              label: t('agentsTabAgents', { count: allAgents.length }),
            },
            {
              id: 'teams',
              label: t('agentsTabTeams', { count: allTeams.length }),
            },
          ]}
        />
        <span className="grow" />
        <input
          type="search"
          className="ay-field ay-search"
          aria-label={t('agentsSearchLabel')}
          placeholder={t('agentsSearch')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {isOwner && tab === 'agents' && (
          <Button onClick={() => setCreating('template')}>
            {t('tplOpen')}
          </Button>
        )}
        {isOwner && (
          <Button
            variant="primary"
            onClick={() => setCreating(tab === 'agents' ? 'agent' : 'team')}
          >
            <Plus size={14} aria-hidden="true" />{' '}
            {t(tab === 'agents' ? 'agentCardNew' : 'teamCardNew')}
          </Button>
        )}
        <PanelToggle />
      </header>

      <div className="ay-scroll">
        <div className="ay-pagein" key={tab}>
          {tab === 'agents' &&
            agents.isSuccess &&
            tasks.isSuccess &&
            allTasks.length === 0 && (
              <FirstUseGuide
                key={orgId}
                orgId={orgId}
                hasAgents={allAgents.some((a) => a.role === 'agent')}
                isOwner={isOwner}
                onChooseTemplate={() => setCreating('template')}
                onOpenChannels={onOpenChannels}
                onOpenTasks={onOpenTasks}
              />
            )}
          {agents.isError || teams.isError ? (
            <div className="ay-state err" role="alert">
              <div className="big" aria-hidden="true">
                <TriangleAlert size={30} aria-hidden="true" />
              </div>
              <h3>{t('agentsErrorTitle')}</h3>
              <p>{t('agentsErrorBody')}</p>
              <div className="act">
                <Button
                  onClick={() => {
                    void agents.refetch();
                    void teams.refetch();
                  }}
                >
                  <RotateCw size={14} aria-hidden="true" /> {t('retry')}
                </Button>
              </div>
            </div>
          ) : agents.isLoading || teams.isLoading ? (
            <CardsSkeleton />
          ) : tab === 'agents' ? (
            allAgents.length === 0 ? (
              <div className="ay-state">
                <div className="big" aria-hidden="true">
                  @
                </div>
                <h3>{t('agentsEmptyTitle')}</h3>
                <p>
                  {t(isOwner ? 'agentsEmptyTemplateBody' : 'agentsEmptyBody')}
                </p>
                {isOwner && (
                  <div className="act">
                    <Button
                      variant="primary"
                      onClick={() => setCreating('template')}
                    >
                      <Plus size={14} aria-hidden="true" /> {t('tplOpen')}
                    </Button>{' '}
                    <Button onClick={() => setCreating('agent')}>
                      {t('tplBlank')}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="ay-gh">
                  <h2>{t('agentsHeadAgents')}</h2>
                  <span>
                    {t('agentsSummary', {
                      working: count('working'),
                      waiting: count('waiting'),
                      online: count('idle'),
                      offline: count('offline'),
                    })}
                  </span>
                </div>
                <div className="ay-grid">
                  {shownAgents.map((a) => (
                    <AgentCard
                      key={a.id}
                      agent={a}
                      teams={allTeams}
                      taskTitle={titleOf(a)}
                      selected={a.id === selectedId}
                      onSelect={select}
                      onMessage={onMessage}
                    />
                  ))}
                  {isOwner && (
                    <button
                      type="button"
                      className="ay-ac add-card"
                      onClick={() => setCreating('agent')}
                    >
                      <span className="plus" aria-hidden="true">
                        <Plus size={20} aria-hidden="true" />
                      </span>
                      {t('agentCardNew')}
                    </button>
                  )}
                </div>
              </>
            )
          ) : allTeams.length === 0 ? (
            <div className="ay-state">
              <div className="big" aria-hidden="true">
                <Users size={30} aria-hidden="true" />
              </div>
              <h3>{t('teamsEmptyTitle')}</h3>
              <p>{t('teamsEmptyBody')}</p>
              {isOwner && (
                <div className="act">
                  <Button variant="primary" onClick={() => setCreating('team')}>
                    <Plus size={14} aria-hidden="true" /> {t('teamCardNew')}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="ay-gh">
                <h2>{t('agentsHeadTeams')}</h2>
                <span>{t('agentsTeamsHint')}</span>
              </div>
              <div className="ay-grid">
                {shownTeams.map((x) => (
                  <TeamCard
                    key={x.id}
                    team={x}
                    selected={x.id === selectedId}
                    onSelect={select}
                  />
                ))}
                {isOwner && (
                  <button
                    type="button"
                    className="ay-ac add-card"
                    onClick={() => setCreating('team')}
                  >
                    <span className="plus" aria-hidden="true">
                      <Plus size={20} aria-hidden="true" />
                    </span>
                    {t('teamCardNew')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {tab === 'agents' ? (
        <SidePanel
          tabs={[
            { id: 'profile', label: t('agentPanelProfile') },
            { id: 'tools', label: t('agentPanelTools') },
            { id: 'connections', label: t('agentPanelConnections') },
            { id: 'skills', label: t('agentPanelSkills') },
            { id: 'rules', label: t('agentPanelRules') },
            { id: 'goals', label: t('agentPanelGoals') },
            { id: 'browser', label: t('agentPanelBrowser') },
            { id: 'memory', label: t('agentPanelMemory') },
            { id: 'conversations', label: t('panelTabConversations') },
            { id: 'activity', label: t('agentPanelActivity') },
            ...(isOwner
              ? [{ id: 'config' as const, label: t('agentPanelConfig') }]
              : []),
          ]}
          tab={isOwner || agentTab !== 'config' ? agentTab : 'profile'}
          onTab={setAgentTab}
        >
          {!agent ? (
            <p className="ay-panel-hint">{t('agentPanelSelect')}</p>
          ) : agentTab === 'profile' ? (
            <>
              <AgentProfile
                agent={agent}
                tasks={allTasks.filter(
                  (x) =>
                    x.assignee.kind === 'agent' && x.assignee.id === agent.id,
                )}
                onOpenTask={onOpenTask}
                onOpenChannel={onOpenChannel}
                onMessage={onMessage}
              />
              <AgentFollowUpSection
                key={agent.id}
                api={api}
                orgId={orgId}
                agent={agent}
                isOwner={isOwner}
              />
            </>
          ) : agentTab === 'tools' ? (
            <AgentToolsTab
              api={api}
              orgId={orgId}
              agent={agent}
              isOwner={isOwner}
            />
          ) : agentTab === 'connections' ? (
            <AgentConnectionsTab
              key={agent.id}
              api={api}
              orgId={orgId}
              agent={agent}
              isOwner={isOwner}
              onManage={onManageConnections}
              onOpenTools={() => setAgentTab('tools')}
            />
          ) : agentTab === 'skills' ? (
            <AgentSkillsTab
              key={agent.id}
              api={api}
              orgId={orgId}
              agent={agent}
              isOwner={isOwner}
              onManageSkills={onManageSkills}
            />
          ) : agentTab === 'rules' ? (
            <AgentRulesTab
              key={agent.id}
              api={api}
              orgId={orgId}
              agent={agent}
              isOwner={isOwner}
              memberId={memberId}
            />
          ) : agentTab === 'goals' ? (
            <AgentGoalsTab
              key={agent.id}
              api={api}
              orgId={orgId}
              agent={agent}
              canManage={agent.canManage === true}
            />
          ) : agentTab === 'browser' ? (
            <AgentBrowserDesktopTab
              key={agent.id}
              api={api}
              realtime={realtime}
              orgId={orgId}
              agent={agent}
              isOwner={isOwner}
            />
          ) : agentTab === 'memory' ? (
            <AgentMemoryTab
              key={agent.id}
              api={api}
              orgId={orgId}
              agent={agent}
              isOwner={isOwner}
            />
          ) : agentTab === 'conversations' ? (
            <AgentConversations
              key={agent.id}
              api={api}
              realtime={realtime}
              orgId={orgId}
              agent={agent}
              onOpenTask={onOpenTask}
              onOpenChannel={onOpenChannel ?? (() => {})}
            />
          ) : agentTab === 'activity' ? (
            <AgentActivityTab
              agent={agent}
              tasks={allTasks.filter(
                (x) =>
                  x.assignee.kind === 'agent' && x.assignee.id === agent.id,
              )}
              onOpenTask={onOpenTask}
            />
          ) : !isOwner ? (
            <AgentProfile
              agent={agent}
              tasks={allTasks.filter(
                (x) =>
                  x.assignee.kind === 'agent' && x.assignee.id === agent.id,
              )}
              onOpenTask={onOpenTask}
            />
          ) : (
            <AgentConfigForm
              key={agent.id}
              agent={agent}
              models={models.data}
              serverError={agentError}
              onSubmit={saveAgent}
              onEditAvatar={() => setEditingAvatar(true)}
              onRequestDelete={() => setConfirmDelete(true)}
            />
          )}
        </SidePanel>
      ) : (
        <SidePanel
          tabs={[
            { id: 'overview', label: t('teamPanelOverview') },
            ...(isOwner
              ? [{ id: 'members' as const, label: t('teamPanelMembers') }]
              : []),
            { id: 'skills', label: t('teamPanelSkills') },
            { id: 'memory', label: t('teamPanelMemory') },
            ...(isOwner
              ? [{ id: 'config' as const, label: t('teamPanelConfig') }]
              : []),
          ]}
          tab={
            isOwner || !['members', 'config'].includes(teamTab)
              ? teamTab
              : 'overview'
          }
          onTab={setTeamTab}
        >
          {!team ? (
            <p className="ay-panel-hint">{t('teamPanelSelect')}</p>
          ) : teamTab === 'skills' ? (
            <TeamSkillsTab
              key={team.id}
              api={api}
              orgId={orgId}
              team={team}
              isOwner={isOwner}
              onManageSkills={onManageSkills}
            />
          ) : teamTab === 'memory' ? (
            <TeamMemoryTab key={team.id} api={api} orgId={orgId} team={team} />
          ) : teamTab === 'overview' || !isOwner ? (
            <TeamOverview
              team={team}
              isOwner={isOwner}
              clis={allClis}
              onOpenFiles={onOpenTeamFiles}
              tasks={allTasks.filter(
                (x) => x.assignee.kind === 'team' && x.assignee.id === team.id,
              )}
              onOpenTask={onOpenTask}
            />
          ) : teamTab === 'members' ? (
            <TeamMembersTab
              team={team}
              agents={allAgents}
              error={teamError}
              onAdd={(id) =>
                guardTeam(async () =>
                  putTeam(await api.addTeamMember(orgId, team.id, id)),
                )
              }
              onRemove={(id) =>
                guardTeam(async () =>
                  putTeam(await api.removeTeamMember(orgId, team.id, id)),
                )
              }
            />
          ) : (
            <TeamConfigTab
              key={team.id}
              team={team}
              clis={allClis}
              error={teamError}
              onSave={(patch) =>
                guardTeam(
                  async () =>
                    putTeam(await api.updateTeam(orgId, team.id, patch)),
                  t('teamSaved'),
                )
              }
              onRequestDelete={() => setConfirmDelete(true)}
            />
          )}
        </SidePanel>
      )}

      {isOwner && creating === 'agent' && (
        <NewAgentModal
          teams={allTeams.map(({ id, name }) => ({ id, name }))}
          models={models.data}
          onSubmit={createAgent}
          onClose={() => setCreating(null)}
        />
      )}
      {isOwner && creating === 'template' && (
        <TemplatePickerModal
          takenHandles={allAgents.map((a) => a.handle)}
          onSubmit={createFromTemplate}
          onBlank={() => setCreating('agent')}
          onClose={() => setCreating(null)}
        />
      )}
      {isOwner && creating === 'team' && (
        <NewTeamModal
          agents={allAgents}
          clis={allClis}
          onClose={() => setCreating(null)}
          onSubmit={async (draft) => {
            let created = await api.createTeam(orgId, {
              name: draft.name,
              ...(draft.description ? { description: draft.description } : {}),
              leaderAgentId: draft.leaderAgentId,
              kind: draft.kind,
              ...(draft.envInstructions
                ? { envInstructions: draft.envInstructions }
                : {}),
              ...(draft.kind === 'dev'
                ? {
                    repoUrl: draft.repoUrl,
                    baseBranch: draft.baseBranch,
                    ...(draft.gitCredentialCliId
                      ? { gitCredentialCliId: draft.gitCredentialCliId }
                      : {}),
                  }
                : {}),
            });
            putTeam(created);
            for (const id of draft.memberIds)
              if (!created.members.some((m) => m.id === id)) {
                created = await api.addTeamMember(orgId, created.id, id);
                putTeam(created);
              }
            toast.push({
              tone: 'ok',
              text: t('teamCreated', { name: created.name }),
            });
            onTab('teams');
            select(created.id);
          }}
        />
      )}
      {editingAvatar && agent && (
        <AvatarModal
          agent={agent}
          onClose={() => setEditingAvatar(false)}
          onSave={async (avatar) => {
            const saved = await api.updateAgent(orgId, agent.id, { avatar });
            applyTeamEvent(qc, orgId, { type: 'agent.updated', agent: saved });
            toast.push({ tone: 'ok', text: t('agentSaved') });
          }}
        />
      )}
      {confirmDelete && (agent || team) && (
        <Dialog
          title={
            agent
              ? t('agentDeleteTitle', { name: agent.name })
              : t('teamDeleteTitle', { name: team?.name })
          }
          message={agent ? t('agentDeleteBody') : t('teamDeleteBody')}
          confirmLabel={agent ? t('agentDelete') : t('teamDelete')}
          danger
          loading={busyDelete}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            if (agent) return removeAgent();
            if (!team) return;
            setBusyDelete(true);
            await guardTeam(async () => {
              await api.deleteTeam(orgId, team.id);
              applyTeamEvent(qc, orgId, {
                type: 'team.deleted',
                teamId: team.id,
              });
            }, t('teamDeleted'));
            setBusyDelete(false);
            setConfirmDelete(false);
            if (
              !qc
                .getQueryData<TeamDTO[]>(teamsKey(orgId))
                ?.some((x) => x.id === team.id)
            ) {
              onClearSelection?.();
              panel.setOpen(false);
            }
          }}
        />
      )}
    </>
  );
}
