import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Link,
  Outlet,
  useRouteContext,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { PersonAvatar } from '../components/PersonAvatar';
import { drawerInert, MOBILE_QUERY } from '../lib/drawer';
import { applyTheme, readTheme } from '../lib/theme';
import { pendingKey } from '../tasks/taskCache';
import { applyTeamEvent } from '../team/teamCache';
import { useTeamRealtime } from '../team/useTeamRealtime';

export function AppLayout() {
  const { t } = useTranslation();
  const router = useRouter();
  const { me, session } = useRouteContext({ from: '/app' });
  const org = me.orgs[0];
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState(readTheme);
  const isMobile = useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MOBILE_QUERY);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const channels = useQuery({
    queryKey: ['channels', org?.id],
    queryFn: () => router.options.context.api.channels(org?.id ?? ''),
    enabled: !!org,
  });

  const pending = useQuery({
    queryKey: pendingKey(org?.id ?? ''),
    queryFn: () =>
      router.options.context.api.tasks(org?.id ?? '', { mine: true }),
    enabled: !!org,
  });
  const pendingN = pending.data?.length ?? 0;
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [createError, setCreateError] = useState(false);
  useTeamRealtime(
    router.options.context.realtime,
    org?.id ?? '',
    session.user.id,
  );

  const createChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name || !org) return;
    try {
      const channel = await router.options.context.api.createChannel(org.id, {
        name,
      });
      applyTeamEvent(qc, org.id, { type: 'channel.created', channel });
      setCreating(false);
      setNewName('');
      setCreateError(false);
      await router.navigate({
        to: '/channels/$channelId',
        params: { channelId: channel.id },
      });
    } catch {
      setCreateError(true);
    }
  };

  useEffect(() => applyTheme(theme), [theme]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fecha a gaveta ao navegar
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div className="ay-shell" data-open={open}>
      <nav
        className="ay-side"
        id="ay-drawer"
        aria-label={t('channelsNav')}
        inert={drawerInert(isMobile, open)}
      >
        <div className="ay-ws">
          <div className="ay-logo" aria-hidden="true">
            Y
          </div>
          <b>{org?.name ?? t('title')}</b>
        </div>
        <div className="ay-sec ay-sec-row">
          <span>{t('channels')}</span>
          <button
            type="button"
            className="ay-btn ghost sm ay-plus"
            aria-label={t('newChannel')}
            aria-expanded={creating}
            onClick={() => setCreating(!creating)}
          >
            +
          </button>
        </div>
        {creating && (
          <form className="ay-newchannel" onSubmit={createChannel}>
            <input
              className="ay-field"
              aria-label={t('channelNameLabel')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button
              type="submit"
              className="ay-btn primary sm"
              disabled={!newName.trim()}
            >
              {t('channelCreate')}
            </button>
            {createError && (
              <small className="ay-error" role="alert">
                {t('channelCreateFailed')}
              </small>
            )}
          </form>
        )}
        <ul className="ay-nav">
          {channels.data?.map((c) => (
            <li key={c.id}>
              <Link to="/channels/$channelId" params={{ channelId: c.id }}>
                <span className="ay-hash" aria-hidden="true">
                  #
                </span>
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
        <div className="ay-sec">{t('tasksTitle')}</div>
        <ul className="ay-nav">
          <li>
            <Link to="/tasks">
              <span className="ay-hash" aria-hidden="true">
                ✓
              </span>
              {t('tasksNav')}
              {pendingN > 0 && (
                <span
                  className="ay-count"
                  title={t('tasksPending', { count: pendingN })}
                >
                  {pendingN}
                  <span className="sr-only">
                    {' '}
                    {t('tasksPending', { count: pendingN })}
                  </span>
                </span>
              )}
            </Link>
          </li>
        </ul>
        <div className="ay-sec">{t('agents')}</div>
        <ul className="ay-nav">
          <li>
            <Link to="/agents">
              <span className="ay-hash" aria-hidden="true">
                @
              </span>
              {t('agentsTitle')}
            </Link>
          </li>
        </ul>
        <div className="ay-me">
          <PersonAvatar id={session.user.id} name={session.user.name} small />
          <span>{session.user.name}</span>
          <button
            type="button"
            className="ay-btn ghost sm"
            style={{ marginLeft: 'auto' }}
            aria-label={t('themeToggle')}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </nav>
      <button
        type="button"
        className="ay-scrim"
        aria-label={t('closeMenu')}
        onClick={() => setOpen(false)}
      />
      <main className="ay-main">
        <div className="ay-topbar">
          <button
            type="button"
            className="ay-btn ghost ay-menu-btn"
            aria-expanded={open}
            aria-controls="ay-drawer"
            aria-label={t('openMenu')}
            onClick={() => setOpen(true)}
          >
            ☰
          </button>
        </div>
        <Outlet />
      </main>
    </div>
  );
}
