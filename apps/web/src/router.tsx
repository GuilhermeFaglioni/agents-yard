import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { AccountApi } from './account/api';
import { ResetPasswordPage } from './account/ResetPasswordPage';
import { SetupPage } from './account/SetupPage';
import type { ChatApi } from './chat/api';
import type { Realtime } from './chat/realtime';
import { CostsPage } from './costs/CostsPage';
import { InboxPage } from './inbox/InboxPage';
import { AgentsPage } from './pages/AgentsPage';
import { AppLayout } from './pages/AppLayout';
import { ChannelPage } from './pages/ChannelPage';
import { FilesPage } from './pages/FilesPage';
import { LoginPage } from './pages/LoginPage';
import { MyDayPage } from './pages/MyDayPage';
import { RoutineDetailPage, RoutinesPage } from './pages/RoutinesPage';
import {
  normalizeSettingsSearch,
  SettingsPage,
  type SettingsSearch,
} from './pages/SettingsPage';
import {
  normalizeTasksSearch,
  TasksPage,
  type TasksSearch,
} from './pages/TasksPage';
import { WhatsappPage } from './whatsapp/WhatsappPage';
import { WorkflowDraftPage } from './workflows/drafts';
import { WorkflowDetailPage, WorkflowsPage } from './workflows/WorkflowsPage';

export type SessionInfo = { user: { id: string; name: string; email: string } };

export type RouterContext = {
  getSession: () => Promise<SessionInfo | null>;
  signIn: (email: string, password: string) => Promise<boolean>;
  api: ChatApi;
  realtime: Realtime;
  /** Primeiro acesso e senha (passo 15 · 05); sem ela o app segue direto para o login. */
  account?: AccountApi;
};

/** Instalação sem dono ainda? Consulta que falha conta como não: a pessoa cai no login. */
const setupPending = async (context: RouterContext) => {
  try {
    return (await context.account?.setupPending()) ?? false;
  } catch {
    return false;
  }
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  beforeLoad: async ({ context }) => {
    if (await setupPending(context)) throw redirect({ to: '/setup' });
  },
  component: LoginPage,
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  beforeLoad: async ({ context }) => {
    if (!(await setupPending(context))) throw redirect({ to: '/login' });
  },
  component: SetupPage,
});

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage,
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context }) => {
    const session = await context.getSession();
    if (!session) throw redirect({ to: '/login' });
    const me = await context.api.me();
    return { session, me };
  },
  component: AppLayout,
  errorComponent: LoadError,
});

export function NoChannels() {
  const { t } = useTranslation();
  return <p className="ay-empty">{t('noChannels')}</p>;
}

export function LoadError() {
  const { t } = useTranslation();
  return (
    <p className="ay-error ay-page-error" role="alert">
      {t('loadError')}
    </p>
  );
}

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: async ({ context }) => {
    const org = context.me.orgs[0];
    if (!org) return;
    const channels = await context.api.channels(org.id);
    const first = channels[0];
    if (first)
      throw redirect({
        to: '/channels/$channelId',
        params: { channelId: first.id },
      });
  },
  component: NoChannels,
});

const channelRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/channels/$channelId',
  component: ChannelPage,
});

export type AgentsSearch = {
  tab?: 'agents' | 'teams';
  id?: string;
  new?: 'agent' | 'team' | 'template';
};

const agentsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/agents',
  validateSearch: (search: Record<string, unknown>): AgentsSearch => ({
    ...(search.tab === 'agents' || search.tab === 'teams'
      ? { tab: search.tab }
      : {}),
    ...(typeof search.id === 'string' && search.id ? { id: search.id } : {}),
    ...(search.new === 'agent' ||
    search.new === 'team' ||
    search.new === 'template'
      ? { new: search.new }
      : {}),
  }),
  component: AgentsPage,
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): SettingsSearch =>
    normalizeSettingsSearch(search),
  component: SettingsPage,
});

const tasksRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/tasks',
  validateSearch: (search: Record<string, unknown>): TasksSearch =>
    normalizeTasksSearch(search),
  component: TasksPage,
});

/** Passo 12 · 13 (GUI-28): "Meu dia" da pessoa. */
const myDayRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/my-day',
  component: MyDayPage,
});

const routinesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/routines',
  component: RoutinesPage,
});

const routineDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/routines/$routineId',
  component: RoutineDetailPage,
});

const workflowsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/workflows',
  component: WorkflowsPage,
});

const workflowDraftRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/workflows/drafts/$draftId',
  component: WorkflowDraftPage,
});

const workflowDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/workflows/$workflowId',
  component: WorkflowDetailPage,
});

const costsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/costs',
  component: CostsPage,
});

const inboxRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/atendimento',
  component: InboxPage,
});

const whatsappRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/whatsapp',
  component: WhatsappPage,
});

export type FilesRouteSearch = { root?: string; file?: string };

const filesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/files',
  validateSearch: (search: Record<string, unknown>): FilesRouteSearch => ({
    ...(typeof search.root === 'string' && search.root
      ? { root: search.root }
      : {}),
    ...(typeof search.file === 'string' && search.file
      ? { file: search.file }
      : {}),
  }),
  component: FilesPage,
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  setupRoute,
  resetPasswordRoute,
  appRoute.addChildren([
    indexRoute,
    myDayRoute,
    channelRoute,
    agentsRoute,
    tasksRoute,
    routinesRoute,
    routineDetailRoute,
    workflowsRoute,
    workflowDraftRoute,
    workflowDetailRoute,
    filesRoute,
    costsRoute,
    whatsappRoute,
    inboxRoute,
    settingsRoute,
  ]),
]);

export function createAppRouter(
  context: RouterContext,
  history?: RouterHistory,
) {
  return createRouter({
    routeTree,
    context,
    isServer: false,
    origin: typeof window === 'undefined' ? 'http://localhost' : window.origin,
    ...(history ? { history } : {}),
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
