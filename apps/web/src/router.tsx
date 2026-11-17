import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import type { ChatApi } from './chat/api';
import type { Realtime } from './chat/realtime';

export type SessionInfo = { user: { id: string; name: string; email: string } };

export type RouterContext = {
  getSession: () => Promise<SessionInfo | null>;
  api: ChatApi;
  realtime: Realtime;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: () => <div>login</div>,
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context }) => {
    const session = await context.getSession();
    if (!session) throw redirect({ to: '/login' });
    return { session };
  },
  component: Outlet,
});

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  component: () => <div>home</div>,
});

const channelRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/channels/$channelId',
  component: () => <div>canal</div>,
});

export const routeTree = rootRoute.addChildren([
  loginRoute,
  appRoute.addChildren([indexRoute, channelRoute]),
]);

export function createAppRouter(context: RouterContext, history?: RouterHistory) {
  return createRouter({ routeTree, context, isServer: false,
    origin: typeof window === 'undefined' ? 'http://localhost' : window.origin,
    ...(history ? { history } : {}) });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
