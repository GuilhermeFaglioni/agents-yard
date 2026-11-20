import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { CliSection, McpSection } from '../components/ConnectionsSettings';
import { PersonAvatar } from '../components/PersonAvatar';
import { SkillsSection } from '../components/SkillsSettings';
import { applyTheme, readTheme, THEME_EVENT, type Theme } from '../lib/theme';
import { PanelToggle } from '../shell/AppShell';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Skeleton } from '../ui/Skeleton';

const route = getRouteApi('/app/settings');

export const SETTINGS_TABS = [
  'appearance',
  'account',
  'workspace',
  'skills',
  'mcps',
  'clis',
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
const TAB_LABEL: Record<SettingsTab, string> = {
  appearance: 'settingsAppearance',
  account: 'settingsAccount',
  workspace: 'settingsWorkspace',
  skills: 'settingsSkills',
  mcps: 'settingsMcps',
  clis: 'settingsClis',
};

/** Configurações gerais (README §4): cabeçalho fixo, conteúdo que rola sozinho. */
export function SettingsView({
  api,
  orgId,
  orgName,
  user,
  theme,
  onTheme,
  isOwner = false,
  tab,
  onTab,
}: {
  api: ChatApi;
  orgId: string;
  orgName: string;
  user: { name: string; email: string };
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** Só o dono cadastra e edita skills, MCPs e CLIs. */
  isOwner?: boolean;
  /** Aba ativa (vem de `?tab=`); sem ela a tela guarda a aba sozinha. */
  tab?: SettingsTab;
  onTab?: (tab: SettingsTab) => void;
}) {
  const { t } = useTranslation();
  const [local, setLocal] = useState<SettingsTab>('appearance');
  const current = tab ?? local;
  const pick = (id: string) => {
    setLocal(id as SettingsTab);
    onTab?.(id as SettingsTab);
  };
  const members = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
    enabled: !!orgId,
  });
  return (
    <div className="ay-page">
      <header className="ay-chead">
        <h2>{t('settings')}</h2>
        <PanelToggle />
      </header>
      <div className="ay-toolbar">
        <SegmentedControl
          idPrefix="settings-tab"
          scrollable
          ariaLabel={t('settings')}
          value={current}
          onChange={pick}
          items={SETTINGS_TABS.map((id) => ({ id, label: t(TAB_LABEL[id]) }))}
        />
      </div>
      <div
        className="ay-settings-page"
        role="tabpanel"
        id={`settings-tab-view-${current}`}
        aria-labelledby={`settings-tab-tab-${current}`}
      >
        {current === 'appearance' && (
          <section className="ay-settings-sec" aria-labelledby="set-appearance">
            <h3 id="set-appearance">{t('settingsAppearance')}</h3>
            <div className="ay-settings-row">
              <span>{t('settingsTheme')}</span>
              <SegmentedControl
                idPrefix="settings-theme"
                ariaLabel={t('settingsTheme')}
                value={theme}
                onChange={(id) => onTheme(id as Theme)}
                items={[
                  { id: 'light', label: t('themeLight') },
                  { id: 'dark', label: t('themeDark') },
                ]}
              />
            </div>
          </section>
        )}
        {current === 'account' && (
          <section className="ay-settings-sec" aria-labelledby="set-account">
            <h3 id="set-account">{t('settingsAccount')}</h3>
            <div className="ay-settings-row">
              <span>{t('settingsName')}</span>
              <b>{user.name}</b>
            </div>
            <div className="ay-settings-row">
              <span>{t('settingsEmail')}</span>
              <b>{user.email}</b>
            </div>
          </section>
        )}
        {current === 'workspace' && (
          <section className="ay-settings-sec" aria-labelledby="set-workspace">
            <h3 id="set-workspace">{t('settingsWorkspace')}</h3>
            <div className="ay-settings-row">
              <span>{t('settingsOrg')}</span>
              <b>{orgName}</b>
            </div>
            <h4 className="ay-settings-sub">{t('settingsMembers')}</h4>
            {members.isError ? (
              <p className="ay-error" role="alert">
                {t('settingsMembersFailed')}
              </p>
            ) : members.data ? (
              <ul className="ay-settings-members">
                {members.data.map((m) => (
                  <li key={m.id}>
                    <PersonAvatar id={m.id} name={m.name} small />
                    <span>{m.name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <Skeleton height={36} radius={10} />
            )}
          </section>
        )}
        {current === 'skills' && (
          <SkillsSection api={api} orgId={orgId} isOwner={isOwner} />
        )}
        {current === 'mcps' && (
          <McpSection api={api} orgId={orgId} isOwner={isOwner} />
        )}
        {current === 'clis' && (
          <CliSection api={api} orgId={orgId} isOwner={isOwner} />
        )}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { api, me, session } = route.useRouteContext();
  const org = me.orgs[0];
  const [theme, setTheme] = useState(readTheme);
  const search = route.useSearch();
  const navigate = useNavigate();
  return (
    <SettingsView
      api={api}
      orgId={org?.id ?? ''}
      orgName={org?.name ?? ''}
      user={session.user}
      isOwner={org?.role === 'owner'}
      tab={search.tab ?? 'appearance'}
      onTab={(tab) => void navigate({ to: '/settings', search: { tab } })}
      theme={theme}
      onTheme={(next) => {
        applyTheme(next);
        setTheme(next);
        window.dispatchEvent(new Event(THEME_EVENT));
      }}
    />
  );
}
