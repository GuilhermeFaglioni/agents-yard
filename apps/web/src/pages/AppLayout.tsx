import { useQuery } from '@tanstack/react-query';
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
        <div className="ay-sec">{t('channels')}</div>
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
