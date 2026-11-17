import { useQuery } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  Link,
  Outlet,
} from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { authClient } from '../lib/auth';

function Root() {
  return (
    <main className="mx-auto max-w-3xl p-8">
      <Outlet />
    </main>
  );
}
const rootRoute = createRootRoute({ component: Root });
function Home() {
  const { t } = useTranslation();
  const health = useQuery({
    queryKey: ['health'],
    queryFn: async () => {
      const response = await fetch('/api/health');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json() as Promise<{ status: string }>;
    },
  });
  return (
    <section className="space-y-5">
      <h1 className="text-3xl font-bold">{t('title')}</h1>
      <div className="card">
        <h2 className="font-semibold">{t('health')}</h2>
        <p aria-live="polite">
          {health.isPending
            ? t('loading')
            : health.isError
              ? 'offline'
              : health.data.status}
        </p>
      </div>
      <Link to="/login" className="underline">
        {t('login')}
      </Link>
    </section>
  );
}
function Login() {
  const { t } = useTranslation();
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    await authClient.signIn.email({
      email: String(values.get('email')),
      password: String(values.get('password')),
    });
  }
  return (
    <section className="card max-w-md">
      <h1 className="mb-5 text-2xl font-bold">{t('login')}</h1>
      <form onSubmit={submit}>
        <label>
          {t('email')}
          <input type="email" name="email" autoComplete="email" required />
        </label>
        <label>
          {t('password')}
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
          />
        </label>
        <button className="button" type="submit">
          {t('submit')}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-500">Cadastro por convite: TODO.</p>
    </section>
  );
}
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: Home,
});
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: Login,
});
export const routeTree = rootRoute.addChildren([indexRoute, loginRoute]);
