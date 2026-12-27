import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import {
  Bell,
  Boxes,
  Building2,
  ChevronLeft,
  ChevronRight,
  Contrast,
  type LucideIcon,
  Plug,
  Sparkles,
  TerminalSquare,
  UserRound,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountApi } from '../account/api';
import { ChangePasswordRow } from '../account/ChangePassword';
import type { ChatApi } from '../chat/api';
import { ConnectorsSection } from '../components/ConnectorsSettings';
import { PersonAvatar } from '../components/PersonAvatar';
import { SkillsSection } from '../components/SkillsSettings';
import {
  ErrorBar,
  GroupTitle,
  PanelDirtyContext,
  PanelSlotContext,
  SectionHeader,
  SettingsGroup,
  SettingsRow,
  useSettingsMobile,
} from '../components/settings/parts';
import {
  applyTheme,
  readThemePref,
  resolveTheme,
  THEME_EVENT,
  type ThemePref,
} from '../lib/theme';
import { settingsTimezoneErrorKey, timeZoneOptions } from '../lib/timezones';
import type { McpTokensApi } from '../mcp/api';
import { McpTokensSection } from '../mcp/McpTokensSection';
import type { ModelsApi } from '../models/api';
import { ModelsSection } from '../models/ModelsSection';
import {
  defaultNotificationsDeps,
  type NotificationsDeps,
  NotificationsSection,
} from '../push/NotificationsSection';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';

const route = getRouteApi('/app/settings');

export const SETTINGS_TABS = [
  'appearance',
  'account',
  'notifications',
  'workspace',
  'skills',
  'models',
  'connectors',
  'mcp',
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export type ConnectorsKind = 'mcp' | 'cli';
export type SettingsSearch = { tab?: SettingsTab; kind?: ConnectorsKind };
/** Valores antigos `tab=mcps|clis` abrem Conectores já filtrados; qualquer outro valor inválido cai no padrão. */
export function normalizeSettingsSearch(
  search: Record<string, unknown>,
): SettingsSearch {
  const tab = search.tab;
  if (tab === 'mcps') return { tab: 'connectors', kind: 'mcp' };
  if (tab === 'clis') return { tab: 'connectors', kind: 'cli' };
  if (
    typeof tab !== 'string' ||
    !(SETTINGS_TABS as readonly string[]).includes(tab)
  )
    return {};
  if (tab === 'connectors' && (search.kind === 'mcp' || search.kind === 'cli'))
    return { tab, kind: search.kind };
  return { tab: tab as SettingsTab };
}
const TAB_LABEL: Record<SettingsTab, string> = {
  appearance: 'settingsAppearance',
  account: 'settingsAccount',
  notifications: 'settingsNotifications',
  workspace: 'settingsGeneral',
  skills: 'settingsSkills',
  models: 'settingsModels',
  connectors: 'settingsConnectors',
  mcp: 'mcpTab',
};
const TAB_INTRO: Record<'appearance' | 'account' | 'workspace', string> = {
  appearance: 'settingsAppearanceIntro',
  account: 'settingsAccountIntro',
  workspace: 'settingsGeneralIntro',
};
/** Grupos da navegação (wireframe 08): Pessoal · Workspace · Conexões. */
const GROUPS: {
  label: string;
  items: { id: SettingsTab; icon: LucideIcon }[];
}[] = [
  {
    label: 'settingsGroupPersonal',
    items: [
      { id: 'appearance', icon: Contrast },
      { id: 'account', icon: UserRound },
      { id: 'notifications', icon: Bell },
    ],
  },
  {
    label: 'settingsGroupWorkspace',
    items: [
      { id: 'workspace', icon: Building2 },
      { id: 'skills', icon: Sparkles },
      { id: 'models', icon: Boxes },
    ],
  },
  {
    label: 'settingsGroupConnections',
    items: [
      { id: 'connectors', icon: Plug },
      { id: 'mcp', icon: TerminalSquare },
    ],
  },
];

/** Fuso horário da org: todos leem, só o dono altera (salva ao escolher). Rotinas já criadas não mudam. */
function TimezoneRow({
  api,
  orgId,
  isOwner,
}: {
  api: ChatApi;
  orgId: string;
  isOwner: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['orgSettings', orgId];
  const settings = useQuery({
    queryKey: key,
    queryFn: () => api.orgSettings(orgId),
    enabled: !!orgId,
  });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (timezone: string) =>
      api.updateOrgSettings(orgId, { timezone }),
    onSuccess: (next) => {
      setError(null);
      qc.setQueryData(key, next);
      toast.push({ tone: 'ok', text: t('settingsTimezoneSaved') });
    },
    onError: (e) => setError(settingsTimezoneErrorKey(e)),
  });
  const saved = settings.data?.timezone;
  const value = save.isPending && save.variables ? save.variables : saved;
  const zones = timeZoneOptions(saved);
  const uid = useId();
  const selectId = `${uid}-tz`;
  const hintId = `${uid}-tz-hint`;
  const errId = `${uid}-tz-err`;
  const showError = !!error || settings.isError;
  const describedBy = showError ? `${hintId} ${errId}` : hintId;
  return (
    <>
      <SettingsRow
        label={t('settingsTimezone')}
        hint={t('settingsTimezoneHint')}
        htmlFor={selectId}
        hintId={hintId}
      >
        {settings.isPending ? (
          <span aria-busy="true" role="status" aria-label={t('loading')}>
            <Skeleton height={32} width={220} radius={8} />
          </span>
        ) : (
          <select
            id={selectId}
            className="ay-field"
            value={value ?? ''}
            disabled={!isOwner || !saved}
            aria-busy={save.isPending || undefined}
            aria-invalid={!!error || undefined}
            aria-describedby={describedBy}
            onChange={(e) => {
              if (save.isPending) return;
              setError(null);
              save.mutate(e.target.value);
            }}
          >
            {!saved && <option value="" />}
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        )}
      </SettingsRow>
      {showError && (
        <ErrorBar
          id={errId}
          text={t(error ?? 'settingsTimezoneLoadFailed')}
          onRetry={() => {
            if (error && save.variables) {
              setError(null);
              save.mutate(save.variables);
            } else if (settings.isError) void settings.refetch();
          }}
        />
      )}
    </>
  );
}

/** Navegação de seções: tablist vertical, ↑/↓ (e Home/End) trocam a seção. */
function SettingsNav({
  current,
  onPick,
  label,
}: {
  current: SettingsTab | null;
  onPick: (tab: SettingsTab) => void;
  label: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const keys: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
    let next: SettingsTab | undefined;
    const i = SETTINGS_TAB_ORDER.indexOf(current ?? 'appearance');
    if (e.key in keys) {
      const n = SETTINGS_TAB_ORDER.length;
      next = SETTINGS_TAB_ORDER[(i + (keys[e.key] as number) + n) % n];
    } else if (e.key === 'Home') next = SETTINGS_TAB_ORDER[0];
    else if (e.key === 'End')
      next = SETTINGS_TAB_ORDER[SETTINGS_TAB_ORDER.length - 1];
    if (!next) return;
    e.preventDefault();
    onPick(next);
    queueMicrotask(() =>
      ref.current?.querySelector<HTMLElement>(`#settings-tab-${next}`)?.focus(),
    );
  };
  return (
    <div
      className="ay-set-nav"
      role="tablist"
      aria-orientation="vertical"
      aria-label={label}
      ref={ref}
    >
      {GROUPS.map((g) => (
        <div className="ay-set-group" role="presentation" key={g.label}>
          <div className="gl" aria-hidden="true">
            {t(g.label)}
          </div>
          <div className="gi" role="presentation">
            {g.items.map((it, idx) => (
              <button
                type="button"
                role="tab"
                key={it.id}
                id={`settings-tab-${it.id}`}
                aria-selected={current === it.id}
                aria-controls={`settings-view-${it.id}`}
                tabIndex={(current ?? SETTINGS_TAB_ORDER[0]) === it.id ? 0 : -1}
                className={`ay-set-ni${current === it.id ? ' on' : ''}${idx === 0 ? ' first' : ''}${idx === g.items.length - 1 ? ' last' : ''}`}
                onClick={() => onPick(it.id)}
                onKeyDown={onKey}
              >
                <span className="ic" aria-hidden="true">
                  <it.icon size={16} aria-hidden="true" />
                </span>
                <span className="lb">{t(TAB_LABEL[it.id])}</span>
                <span className="chev" aria-hidden="true">
                  <ChevronRight size={14} aria-hidden="true" />
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
const SETTINGS_TAB_ORDER: SettingsTab[] = GROUPS.flatMap((g) =>
  g.items.map((i) => i.id),
);

/** Configurações (wireframe 08): navegação lateral agrupada + coluna de conteúdo centrada; mobile lista → seção. */
export function SettingsView({
  api,
  orgId,
  orgName,
  user,
  theme,
  onTheme,
  isOwner = false,
  memberId,
  tab: tabProp,
  kind: kindProp,
  onTab,
  onKind,
  onBack,
  push,
  mcpTokens,
  models,
  account,
}: {
  api: ChatApi;
  orgId: string;
  orgName: string;
  user: { name: string; email: string };
  theme: ThemePref;
  onTheme: (theme: ThemePref) => void;
  /** Só o dono cadastra e edita skills, MCPs e CLIs. */
  isOwner?: boolean;
  /** Membro atual (marca "você" na lista). */
  memberId?: string | undefined;
  /** Seção ativa (vem de `?tab=`); sem ela a tela guarda a seção sozinha (desktop abre em Aparência). */
  tab?: SettingsTab | 'mcps' | 'clis' | undefined;
  /** Filtro de Conectores (`?kind=`); `tab=mcps|clis` já entram filtrados. */
  kind?: ConnectorsKind | undefined;
  onTab?: (tab: SettingsTab) => void;
  onKind?: (kind: 'all' | ConnectorsKind) => void;
  /** Mobile: voltar da seção para a lista (limpa `?tab=`). */
  onBack?: () => void;
  /** Notificações: API, navegador e oferta de instalação (padrão: os reais). */
  push?: NotificationsDeps;
  /** Servidor MCP (GUI-46): API dos tokens (padrão: a real). */
  mcpTokens?: McpTokensApi;
  /** Modelos de IA (passo 15 · 02): API dos provedores (padrão: a real). */
  models?: ModelsApi;
  /** Conta (passo 15 · 05): troca de senha (padrão: a real). */
  account?: AccountApi;
}) {
  const { t } = useTranslation();
  const mobile = useSettingsMobile();
  const norm = normalizeSettingsSearch({ tab: tabProp, kind: kindProp });
  const tab = norm.tab;
  const kind = norm.kind;
  const [local, setLocal] = useState<SettingsTab | null>(null);
  const [sectionOpen, setSectionOpen] = useState(!!tab);
  useEffect(() => setSectionOpen(!!tab), [tab]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const dirtyGuard = useRef(false);
  const current: SettingsTab | null = tab ?? local;
  const active: SettingsTab = current ?? 'appearance';
  const showIndex = mobile && !sectionOpen;
  const showNav = !mobile || showIndex;
  const showBody = !mobile || !showIndex;
  const pick = (id: SettingsTab) => {
    setLocal(id);
    setSectionOpen(true);
    onTab?.(id);
  };
  const back = () => {
    setLocal(null);
    setSectionOpen(false);
    onBack?.();
  };
  const members = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
    enabled: !!orgId && active === 'workspace',
  });
  const title = mobile && !showIndex ? t(TAB_LABEL[active]) : t('settings');
  return (
    <div className="ay-page ay-set-page" ref={setSlot}>
      <PanelDirtyContext.Provider value={dirtyGuard}>
        <PanelSlotContext.Provider value={slot}>
          <header className="ay-chead">
            {mobile && !showIndex && (
              <button
                type="button"
                className="ay-icon-btn"
                aria-label={t('settingsBack')}
                onClick={back}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
            )}
            <h2>{title}</h2>
            <span className="grow" />
            {!mobile && (
              <span className="ay-set-urlhint">{`/settings?tab=${active}${active === 'connectors' && kind ? `&kind=${kind}` : ''}`}</span>
            )}
          </header>
          <div className="ay-set-layout">
            {showNav && (
              <SettingsNav
                current={showIndex ? null : active}
                onPick={pick}
                label={t('settings')}
              />
            )}
            {showBody && (
              <div
                className="ay-set-body"
                role="tabpanel"
                id={`settings-view-${active}`}
                aria-labelledby={`settings-tab-${active}`}
              >
                <div className="ay-set-cc" key={active}>
                  {active === 'appearance' && (
                    <>
                      <SectionHeader
                        title={t('settingsAppearance')}
                        description={t(TAB_INTRO.appearance)}
                      />
                      <GroupTitle>{t('settingsTheme')}</GroupTitle>
                      <SettingsGroup>
                        <div
                          className="ay-set-themes"
                          role="radiogroup"
                          aria-label={t('settingsTheme')}
                        >
                          {(['system', 'light', 'dark'] as const).map((th) => (
                            // biome-ignore lint/a11y/useSemanticElements: cartão de pré-visualização como radio
                            <button
                              type="button"
                              role="radio"
                              key={th}
                              aria-checked={theme === th}
                              className="ay-set-th"
                              onClick={() => onTheme(th)}
                            >
                              <span
                                className="pv"
                                data-theme={resolveTheme(th)}
                                data-ay-scope=""
                                aria-hidden="true"
                              >
                                <i />
                                <b>
                                  <em />
                                  <em />
                                  <em />
                                </b>
                              </span>
                              <span className="nm">
                                {t(
                                  th === 'system'
                                    ? 'themeSystem'
                                    : th === 'light'
                                      ? 'themeLight'
                                      : 'themeDark',
                                )}
                              </span>
                            </button>
                          ))}
                        </div>
                      </SettingsGroup>
                      <p className="ay-set-note">{t('settingsThemeNote')}</p>
                    </>
                  )}
                  {active === 'account' && (
                    <>
                      <SectionHeader
                        title={t('settingsAccount')}
                        description={t(TAB_INTRO.account)}
                      />
                      <SettingsGroup>
                        <div className="ay-set-who">
                          <PersonAvatar id={user.email} name={user.name} />
                          <div>
                            <b>{user.name}</b>
                            <small>{user.email}</small>
                          </div>
                        </div>
                        <SettingsRow label={t('settingsName')}>
                          <span className="val">{user.name}</span>
                        </SettingsRow>
                        <SettingsRow label={t('settingsEmail')}>
                          <span className="val">{user.email}</span>
                        </SettingsRow>
                        <ChangePasswordRow
                          {...(account ? { api: account } : {})}
                        />
                      </SettingsGroup>
                    </>
                  )}
                  {active === 'mcp' && (
                    <McpTokensSection
                      orgId={orgId}
                      {...(mcpTokens ? { api: mcpTokens } : {})}
                    />
                  )}
                  {active === 'notifications' && (
                    <NotificationsSection
                      orgId={orgId}
                      deps={push ?? defaultNotificationsDeps()}
                    />
                  )}
                  {active === 'workspace' && (
                    <>
                      <SectionHeader
                        title={t('settingsGeneral')}
                        description={t(TAB_INTRO.workspace)}
                      />
                      <GroupTitle>{t('settingsWorkspace')}</GroupTitle>
                      <SettingsGroup>
                        <SettingsRow label={t('settingsOrgName')}>
                          <span className="val">{orgName}</span>
                        </SettingsRow>
                        <SettingsRow
                          label={t('settingsRole')}
                          hint={t('settingsRoleHint')}
                        >
                          <Tag tone={isOwner ? 'accent' : 'info'}>
                            {t(
                              isOwner
                                ? 'settingsRoleOwner'
                                : 'settingsRoleMember',
                            )}
                          </Tag>
                        </SettingsRow>
                        <TimezoneRow
                          api={api}
                          orgId={orgId}
                          isOwner={isOwner}
                        />
                      </SettingsGroup>
                      <GroupTitle count={members.data?.length}>
                        {t('settingsMembers')}
                      </GroupTitle>
                      {members.isError ? (
                        <ErrorBar
                          text={t('settingsMembersFailed')}
                          onRetry={() => void members.refetch()}
                        />
                      ) : members.data ? (
                        <SettingsGroup>
                          <ul className="ay-set-members">
                            {members.data.map((m) => (
                              <li key={m.id}>
                                <PersonAvatar id={m.id} name={m.name} small />
                                <span>{m.name}</span>
                                {m.id === memberId && (
                                  <small className="you">{t('you')}</small>
                                )}
                              </li>
                            ))}
                          </ul>
                        </SettingsGroup>
                      ) : (
                        <SettingsGroup>
                          <div className="ay-set-mskel" aria-busy="true">
                            <Skeleton height={28} width={28} radius="50%" />
                            <Skeleton height={14} width={140} radius={7} />
                          </div>
                        </SettingsGroup>
                      )}
                    </>
                  )}
                  {active === 'skills' && (
                    <SkillsSection api={api} orgId={orgId} isOwner={isOwner} />
                  )}
                  {active === 'models' && (
                    <ModelsSection
                      orgId={orgId}
                      isOwner={isOwner}
                      {...(models ? { api: models } : {})}
                    />
                  )}
                  {active === 'connectors' && (
                    <ConnectorsSection
                      api={api}
                      orgId={orgId}
                      isOwner={isOwner}
                      kind={kind}
                      {...(onKind ? { onKind } : {})}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </PanelSlotContext.Provider>
      </PanelDirtyContext.Provider>
    </div>
  );
}

export function SettingsPage() {
  const { api, me, session } = route.useRouteContext();
  const org = me.orgs[0];
  const [theme, setTheme] = useState(readThemePref);
  const search = route.useSearch();
  const navigate = useNavigate();
  return (
    <SettingsView
      api={api}
      orgId={org?.id ?? ''}
      orgName={org?.name ?? ''}
      user={session.user}
      isOwner={org?.role === 'owner'}
      memberId={org?.memberId}
      tab={search.tab}
      kind={search.kind}
      onTab={(tab) => void navigate({ to: '/settings', search: { tab } })}
      onKind={(kind) =>
        void navigate({
          to: '/settings',
          search: { tab: 'connectors', ...(kind === 'all' ? {} : { kind }) },
        })
      }
      onBack={() => void navigate({ to: '/settings', search: {} })}
      theme={theme}
      onTheme={(next) => {
        applyTheme(next);
        setTheme(next);
        window.dispatchEvent(new Event(THEME_EVENT));
      }}
    />
  );
}
