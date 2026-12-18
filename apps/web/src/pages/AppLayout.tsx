import { AgentAvatar } from '@agents-yard/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Outlet,
  useRouteContext,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import { applyDmLive, channelEntries, dmEntries } from '../chat/dm';
import type { RunDTO } from '../chat/types';
import { DesktopBarHost } from '../components/DesktopBar';
import { NewDmModal } from '../components/NewDmModal';
import { PersonAvatar } from '../components/PersonAvatar';
import { EvidenceProvider } from '../components/StepsList';
import { COSTS_REFRESH_MS, costsKey } from '../costs/model';
import { useMigrationConflictNotice } from '../files/migrationConflict';
import { FileLinkContext, fileHref } from '../files/WorkspaceLinks';
import { applyTheme, readTheme, THEME_EVENT } from '../lib/theme';
import { OfflineBanner } from '../pwa/OfflineBanner';
import { AppShell } from '../shell/AppShell';
import {
  CommandPalette,
  goPalette,
  type PaletteItem,
  paletteItemsFromSearch,
} from '../shell/CommandPalette';
import { paletteCommands } from '../shell/paletteCommands';
import { presenceFromAgents, trackRuns } from '../shell/presence';
import { Sidebar } from '../shell/Sidebar';
import { TaskFeedContext } from '../tasks/feedContext';
import { tasksKey } from '../tasks/taskCache';
import { type TaskFeed, trackTaskFeed } from '../tasks/taskFeed';
import { applyTaskNotification } from '../tasks/taskNotice';
import { applyTaskRunsEvent } from '../tasks/taskRuns';
import { usePendingCount } from '../tasks/usePending';
import { agentsKey, applyTeamEvent, teamsKey } from '../team/teamCache';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { FormDialog } from '../ui/FormDialog';
import { ToastProvider, useToast } from '../ui/Toast';

function NewChannelModal({
  onCreate,
  onClose,
}: {
  onCreate: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <FormDialog
      title={t('newChannelTitle')}
      lead={t('newChannelLead')}
      onClose={onClose}
      submitLabel={t('channelCreate')}
      cancelLabel={t('cancel')}
      busy={busy}
      disabled={!name.trim()}
      error={failed ? t('channelCreateFailed') : undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        const value = name.trim();
        if (!value) return;
        setBusy(true);
        setFailed(false);
        try {
          await onCreate(value);
          onClose();
        } catch {
          setFailed(true);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="ay-label">
        {t('channelNameLabel')}
        <input
          className="ay-field"
          // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
          autoFocus
          value={name}
          placeholder={t('newChannelPlaceholder')}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
    </FormDialog>
  );
}

function Layout() {
  const { t } = useTranslation();
  const router = useRouter();
  const { me, session } = useRouteContext({ from: '/app' });
  const org = me.orgs[0];
  const orgId = org?.id ?? '';
  const api = router.options.context.api;
  const qc = useQueryClient();
  const toast = useToast();
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const sync = () => setTheme(readTheme());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);
  const [palette, setPalette] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newDm, setNewDm] = useState(false);
  const [runs, setRuns] = useState<Record<string, RunDTO>>({});
  const [feed, setFeed] = useState<TaskFeed>({});
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.searchStr });
  const channels = useQuery({
    queryKey: ['channels', orgId],
    queryFn: () => api.channels(orgId),
    enabled: !!org,
  });
  // Passo 12 · 14: contador de alertas de orçamento na lateral (mesmo cache da página de custos).
  const costs = useQuery({
    queryKey: costsKey(orgId, 'month'),
    queryFn: () =>
      (api.costs as NonNullable<typeof api.costs>)(orgId, 'month'),
    enabled: !!org && !!api.costs,
    refetchInterval: COSTS_REFRESH_MS,
    staleTime: 30_000,
  });
  const agents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
    enabled: !!org,
  });
  const teams = useQuery({
    queryKey: teamsKey(orgId),
    queryFn: () => api.teams(orgId),
    enabled: !!org,
  });
  const tasks = useQuery({
    queryKey: tasksKey(orgId, {}),
    queryFn: () => api.tasks(orgId, {}),
    enabled: !!org && palette,
  });
  const approvals = useQuery({
    queryKey: ['pendingApprovals', orgId],
    queryFn: () => api.pendingApprovals(orgId),
    enabled: !!org && palette,
  });
  const pendingN = usePendingCount(api, orgId);
  const migrationNotice = useMigrationConflictNotice(
    (id) => agents.data?.find((a) => a.id === id)?.name,
  );
  useTeamRealtime(
    router.options.context.realtime,
    orgId,
    org?.memberId,
    (e) => {
      migrationNotice(e);
      setRuns((r) => trackRuns(r, e));
      setFeed((f) => trackTaskFeed(f, e));
      if (e.type === 'task.runs.updated') applyTaskRunsEvent(qc, orgId, e);
      applyTaskNotification({
        event: e,
        notify: ({ kind, taskId, title }) =>
          toast.push({
            tone:
              kind === 'task_done'
                ? 'ok'
                : kind === 'task_cancelled'
                  ? 'bad'
                  : 'neutral',
            text: t(`taskNotice_${kind}`, { title }),
            action: {
              label: t('taskNoticeOpen'),
              onClick: () => navigate(`/tasks?task=${taskId}`),
            },
          }),
      });
      applyDmLive({
        event: e,
        qc,
        orgId,
        currentChannelId: /^\/channels\/([^/]+)/.exec(pathname)?.[1] ?? null,
        notify: ({ channelId, from, preview }) =>
          toast.push({
            text: t('dmToast', { name: from.name, preview }),
            lead:
              from.kind === 'agent' ? (
                <AgentAvatar
                  config={avatarConfig(
                    agents.data?.find((a) => a.id === from.id)?.avatar ?? null,
                  )}
                  seed={from.id}
                  state="idle"
                  size={26}
                  label={from.name}
                />
              ) : (
                <PersonAvatar id={from.id} name={from.name} small />
              ),
            action: {
              label: t('dmToastOpen'),
              onClick: () => navigate(`/channels/${channelId}`),
            },
          }),
      });
    },
  );
  // estado da lateral: AgentDTO.activity (snapshot + agent.activity) + execuções ao vivo
  const presence = useMemo(
    () => presenceFromAgents(agents.data ?? [], runs),
    [agents.data, runs],
  );

  const navigate = (href: string) => router.history.push(href);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setTheme(next);
  };
  const people = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
    enabled: !!org && newDm,
  });
  const items: PaletteItem[] = [
    ...paletteCommands({
      t,
      isOwner: org?.role === 'owner',
      approvals: approvals.data ?? [],
      actions: {
        newChannel: () => setCreating(true),
        newDm: () => setNewDm(true),
        toggleTheme,
      },
    }),
    ...channelEntries(channels.data ?? []).map((c) => ({
      id: c.id,
      kind: 'channel' as const,
      label: c.name,
      href: `/channels/${c.id}`,
    })),
    ...(agents.data ?? []).map((a) => ({
      id: a.id,
      kind: 'agent' as const,
      label: a.name,
      hint: `@${a.handle}`,
      href: `/agents?tab=agents&id=${a.id}`,
    })),
    ...(teams.data ?? []).map((tm) => ({
      id: tm.id,
      kind: 'team' as const,
      label: tm.name,
      href: `/agents?tab=teams&id=${tm.id}`,
    })),
    ...(tasks.data ?? []).map((tk) => ({
      id: tk.id,
      kind: 'task' as const,
      label: tk.title,
      href: `/tasks?task=${tk.id}`,
    })),
  ];
  const channelList = channels.data;
  const searchPalette = useCallback(
    async (q: string) =>
      paletteItemsFromSearch(await api.search(orgId, q), {
        channelLabel: (id) => {
          const c = channelList?.find((x) => x.id === id);
          if (!c) return '';
          return c.kind === 'dm' ? (c.dmWith?.name ?? '') : `#${c.name}`;
        },
      }),
    [api, orgId, channelList],
  );
  const createChannel = async (name: string) => {
    const channel = await api.createChannel(orgId, { name });
    applyTeamEvent(qc, orgId, { type: 'channel.created', channel });
    navigate(`/channels/${channel.id}`);
  };

  const openDm = async (target: { kind: 'agent' | 'member'; id: string }) => {
    const channel = await api.openDm(orgId, target);
    applyTeamEvent(qc, orgId, { type: 'channel.created', channel });
    navigate(`/channels/${channel.id}`);
  };

  const openDmSafe = (target: { kind: 'agent' | 'member'; id: string }) =>
    openDm(target).catch(() =>
      toast.push({ tone: 'bad', text: t('dmOpenFailed') }),
    );

  return (
    <>
      <AppShell
        userId={session.user.id}
        onOpenPalette={() => setPalette(true)}
        banner={
          <>
            <OfflineBanner />
            <DesktopBarHost
              api={api}
              realtime={router.options.context.realtime}
              orgId={orgId}
              isOwner={org?.role === 'owner'}
              agents={agents.data ?? []}
            />
          </>
        }
        sidebar={({ rail, toggleRail, isMobile, closeDrawer }) => (
          <Sidebar
            userId={session.user.id}
            userName={session.user.name}
            orgName={org?.name ?? t('title')}
            channels={channelEntries(channels.data ?? [])}
            dms={dmEntries(channels.data ?? [])}
            agents={agents.data ?? []}
            teams={teams.data ?? []}
            presence={presence}
            pendingTasks={pendingN}
            costAlerts={costs.data?.alerts ?? 0}
            pathname={pathname}
            search={search}
            isOwner={org?.role === 'owner'}
            rail={rail}
            isMobile={isMobile}
            theme={theme}
            onToggleRail={toggleRail}
            onToggleTheme={toggleTheme}
            onNavigate={(href) => {
              closeDrawer();
              navigate(href);
            }}
            onOpenPalette={() => {
              closeDrawer();
              setPalette(true);
            }}
            onNewChannel={() => {
              closeDrawer();
              setCreating(true);
            }}
            onNewDm={() => {
              closeDrawer();
              setNewDm(true);
            }}
            onOpenAgentDm={(id) => {
              closeDrawer();
              void openDmSafe({ kind: 'agent', id });
            }}
            onNewAgent={() => {
              closeDrawer();
              navigate('/agents?tab=agents&new=agent');
            }}
            onNewTeam={() => {
              closeDrawer();
              navigate('/agents?tab=teams&new=team');
            }}
          />
        )}
      >
        <FileLinkContext.Provider value={(path) => navigate(fileHref(path))}>
          <TaskFeedContext.Provider value={feed}>
            <EvidenceProvider
              value={{
                orgId,
                canSeeDesktop: org?.role === 'owner' ? true : undefined,
              }}
            >
              <Outlet />
            </EvidenceProvider>
          </TaskFeedContext.Provider>
        </FileLinkContext.Provider>
      </AppShell>
      {palette && (
        <CommandPalette
          items={items}
          onSearch={searchPalette}
          onClose={() => setPalette(false)}
          onGo={(it) => {
            setPalette(false);
            goPalette(it, { navigate, openDm: (tg) => void openDmSafe(tg) });
          }}
        />
      )}
      {newDm && (
        <NewDmModal
          people={people.data ?? []}
          selfId={org?.memberId ?? ''}
          onPick={openDm}
          onClose={() => setNewDm(false)}
        />
      )}
      {creating && (
        <NewChannelModal
          onCreate={async (name) => {
            await createChannel(name);
            toast.push({
              tone: 'ok',
              text: t('channelCreatedToast', { name }),
            });
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}

export function AppLayout() {
  return (
    <ToastProvider>
      <Layout />
    </ToastProvider>
  );
}
