import { AgentAvatar } from '@agents-yard/ui';
import {
  ChevronDown,
  CircleCheck,
  Coins,
  FolderOpen,
  Inbox,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Repeat,
  Search,
  Settings,
  Sun,
  Workflow,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { DmEntry } from '../chat/dm';
import { helpHref, liveDot, liveLabel, liveStateOf } from '../chat/liveState';
import type { AgentDTO, TeamDTO } from '../chat/types';
import { TeamAvatar } from '../components/Assignee';
import { PersonAvatar } from '../components/PersonAvatar';
import { readBool, sectionKey, writeBool } from './prefs';
import type { Presence } from './presence';

export type SidebarProps = {
  userId: string;
  userName: string;
  orgName: string;
  channels: { id: string; name: string; unread?: number }[];
  /** DMs em que a pessoa participa (nunca agente↔agente). */
  dms: DmEntry[];
  agents: AgentDTO[];
  teams: TeamDTO[];
  presence: Record<string, Presence>;
  pendingTasks: number;
  /** Passo 12 · 14: agentes com orçamento em alerta (contador âmbar no item Custos). */
  costAlerts?: number;
  pathname: string;
  /** `location.searchStr` (ex.: `?tab=agents&id=a1`) — o item ativo compara pathname+search. */
  search: string;
  /** Só o dono cria/edita/apaga agentes e times. */
  isOwner: boolean;
  rail: boolean;
  isMobile: boolean;
  theme: 'dark' | 'light';
  onToggleRail: () => void;
  onToggleTheme: () => void;
  onNavigate: (href: string) => void;
  onOpenPalette: () => void;
  onNewChannel: () => void;
  onNewDm: () => void;
  /** Abre (ou cria) a DM com o agente e navega até ela. */
  onOpenAgentDm: (agentId: string) => void;
  onNewAgent: () => void;
  onNewTeam: () => void;
};

/** Ativo = mesmo pathname e, se o href tem query, os mesmos parâmetros; sem query, a URL não pode ter `id`. */
export function isActive(href: string, pathname: string, search: string) {
  const [hp, hq = ''] = href.split('?');
  const cur = new URLSearchParams(search);
  if (hq) {
    if (pathname !== hp) return false;
    for (const [k, v] of new URLSearchParams(hq))
      if (cur.get(k) !== v) return false;
    return true;
  }
  if (hp === '/agents') return pathname === hp && !cur.get('id');
  return pathname === hp || (hp !== '/' && pathname.startsWith(`${hp}/`));
}

type Tip = { text: string; top: number; left: number } | null;

function Section({
  id,
  userId,
  label,
  addLabel,
  onAdd,
  extra,
  rail,
  children,
}: {
  id: string;
  userId: string;
  label: string;
  addLabel?: string;
  onAdd?: (() => void) | undefined;
  /** Botões extras ao lado do "+" (ex.: ⚙ de Agentes e times). */
  extra?: React.ReactNode;
  rail: boolean;
  children: React.ReactNode;
}) {
  const key = sectionKey(userId, id);
  const [open, setOpen] = useState(() => readBool(key, true));
  const toggle = () => {
    writeBool(key, !open);
    setOpen(!open);
  };
  return (
    <div className="ay-sec" data-open={open || rail}>
      <div className="ay-sec-h">
        <button
          type="button"
          className="ay-sec-toggle"
          aria-expanded={open}
          onClick={toggle}
        >
          <span className="chev" aria-hidden="true">
            <ChevronDown size={14} aria-hidden="true" />
          </span>
          <span>{label}</span>
        </button>
        {onAdd && (
          <button
            type="button"
            className="ay-icon-btn sm add"
            aria-label={addLabel}
            onClick={onAdd}
          >
            +
          </button>
        )}
        {extra}
      </div>
      <ul className="ay-sec-items">{children}</ul>
    </div>
  );
}

/** Lateral estilo Slack (README §4): seções recolhíveis, estados de agente, badges, modo 68px com tooltips. */
export function Sidebar(p: SidebarProps) {
  const { t } = useTranslation();
  const [tip, setTip] = useState<Tip>(null);
  const showTip = (el: HTMLElement, text: string) => {
    if (!p.rail) return;
    const r = el.getBoundingClientRect();
    setTip({ text, top: r.top + 6, left: r.right + 8 });
  };
  const item = ({
    href,
    label,
    tip: tipText,
    icon,
    badge,
    onPick,
    active: forcedActive,
    title,
  }: {
    href: string;
    label: string;
    tip?: string;
    icon: React.ReactNode;
    badge?: { n: number; tone: 'accent' | 'warn' } | undefined;
    onPick?: () => void;
    active?: boolean;
    title?: string;
  }) => {
    const active = forcedActive ?? isActive(href, p.pathname, p.search);
    const text = tipText ?? label;
    return (
      <li key={href + label}>
        <a
          href={href}
          className={`ay-it${active ? ' on' : ''}`}
          aria-current={active ? 'page' : undefined}
          aria-label={badge ? `${label} (${badge.n})` : label}
          title={p.rail ? undefined : title}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            if (onPick) onPick();
            else p.onNavigate(href);
          }}
          onMouseEnter={(e) => showTip(e.currentTarget, text)}
          onFocus={(e) => showTip(e.currentTarget, text)}
          onMouseLeave={() => setTip(null)}
          onBlur={() => setTip(null)}
        >
          {icon}
          <span className="lbl">{label}</span>
          {badge && (
            <span className={`ay-badge-n ${badge.tone}`} aria-hidden="true">
              {badge.n}
            </span>
          )}
        </a>
      </li>
    );
  };
  /** GUI-24: estado vivo; servidor antigo (ou execução ao vivo ainda sem activity) usa o ponto antigo. */
  const liveOf = (a: AgentDTO) => {
    const live = liveStateOf(a.activity);
    const pr = p.presence[a.id];
    const legacy =
      live.legacy || (live.state === 'idle' && !!pr && pr.dot !== 'idle');
    return { live, legacy };
  };
  const stateLabel = (a: AgentDTO) => {
    const { live, legacy } = liveOf(a);
    if (!legacy) return liveLabel(t, live);
    const pr = p.presence[a.id];
    return pr?.dot === 'wait'
      ? t('presenceWaiting')
      : pr?.dot === 'work'
        ? t('presenceWorking')
        : pr?.dot === 'off'
          ? t('presenceOffline')
          : t('presenceIdle');
  };

  return (
    <>
      <div className="ay-sb-top">
        <div className="ay-logo" aria-hidden="true">
          Y
        </div>
        <b className="ws">{p.orgName}</b>
        <button
          type="button"
          className="ay-icon-btn ay-rail-btn"
          aria-label={t(p.rail ? 'railExpand' : 'railCollapse')}
          aria-pressed={p.rail}
          title={`${t(p.rail ? 'railExpand' : 'railCollapse')} ( [ )`}
          onClick={p.onToggleRail}
        >
          {p.rail ? (
            <PanelLeftOpen size={16} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={16} aria-hidden="true" />
          )}
        </button>
      </div>
      <div className="ay-sb-scroll">
        <button
          type="button"
          className="ay-sb-search"
          aria-label={t('searchOpen')}
          onClick={p.onOpenPalette}
          onMouseEnter={(e) => showTip(e.currentTarget, t('searchOpen'))}
          onMouseLeave={() => setTip(null)}
        >
          <Search size={14} aria-hidden="true" />
          <span className="lbl">{t('searchPlaceholder')}</span>
          <kbd>⌘K</kbd>
        </button>

        <Section
          id="channels"
          userId={p.userId}
          label={t('channels')}
          addLabel={t('newChannel')}
          onAdd={p.onNewChannel}
          rail={p.rail}
        >
          {p.channels.map((c) =>
            item({
              href: `/channels/${c.id}`,
              label: c.name,
              tip: `# ${c.name}`,
              icon: (
                <span className="hash" aria-hidden="true">
                  #
                </span>
              ),
              badge: c.unread ? { n: c.unread, tone: 'accent' } : undefined,
            }),
          )}
        </Section>

        <Section
          id="dms"
          userId={p.userId}
          label={t('dmSection')}
          addLabel={t('dmNew')}
          onAdd={p.onNewDm}
          rail={p.rail}
        >
          {!p.rail && !p.dms.some((d) => d.dmWith.kind === 'member') && (
            <li>
              <button
                type="button"
                className="ay-it ay-it-empty"
                onClick={p.onNewDm}
              >
                <Plus size={14} aria-hidden="true" /> {t('dmStart')}
              </button>
            </li>
          )}
          {p.dms
            .filter((d) => d.dmWith.kind === 'member')
            .map((d) =>
              item({
                href: `/channels/${d.id}`,
                label: d.dmWith.name,
                tip: d.dmWith.name,
                icon: (
                  <PersonAvatar id={d.dmWith.id} name={d.dmWith.name} small />
                ),
                badge: d.unread ? { n: d.unread, tone: 'accent' } : undefined,
              }),
            )}
        </Section>

        <Section
          id="tasks"
          userId={p.userId}
          label={t('workTitle')}
          rail={p.rail}
        >
          {item({
            href: '/my-day',
            label: t('myDayNav'),
            icon: (
              <span className="hash" aria-hidden="true">
                <Sun size={16} aria-hidden="true" />
              </span>
            ),
          })}
          {item({
            href: '/tasks',
            label: t('tasksNavAll'),
            tip:
              p.pendingTasks > 0
                ? `${t('tasksNavAll')} · ${t('tasksPending', { count: p.pendingTasks })}`
                : t('tasksNavAll'),
            icon: (
              <span className="hash" aria-hidden="true">
                <CircleCheck size={16} aria-hidden="true" />
              </span>
            ),
            badge:
              p.pendingTasks > 0
                ? { n: p.pendingTasks, tone: 'warn' }
                : undefined,
          })}
          {item({
            href: '/routines',
            label: t('routinesNavAll'),
            tip: t('routinesNavAll'),
            icon: (
              <span className="hash" aria-hidden="true">
                <Repeat size={16} aria-hidden="true" />
              </span>
            ),
          })}
          {item({
            href: '/workflows',
            label: t('wfNav'),
            tip: t('wfNav'),
            icon: (
              <span className="hash" aria-hidden="true">
                <Workflow size={16} aria-hidden="true" />
              </span>
            ),
          })}
          {item({
            href: '/costs',
            label: t('costsNav'),
            tip: p.costAlerts
              ? t('costsNavAlerts', { count: p.costAlerts })
              : t('costsNav'),
            icon: (
              <span className="hash" aria-hidden="true">
                <Coins size={16} aria-hidden="true" />
              </span>
            ),
            badge: p.costAlerts ? { n: p.costAlerts, tone: 'warn' } : undefined,
          })}
          {item({
            href: '/atendimento',
            label: t('inboxNav'),
            tip: t('inboxNav'),
            icon: (
              <span className="hash" aria-hidden="true">
                <Inbox size={16} aria-hidden="true" />
              </span>
            ),
          })}
          {p.isOwner &&
            item({
              href: '/whatsapp',
              label: t('whatsappNav'),
              tip: t('whatsappNav'),
              icon: (
                <span className="hash" aria-hidden="true">
                  <MessageCircle size={16} aria-hidden="true" />
                </span>
              ),
            })}
        </Section>

        <Section
          id="files"
          userId={p.userId}
          label={t('filesTitle')}
          rail={p.rail}
        >
          {item({
            href: '/files',
            label: t('filesNavAll'),
            icon: (
              <span className="hash" aria-hidden="true">
                <FolderOpen size={16} aria-hidden="true" />
              </span>
            ),
          })}
        </Section>

        <Section
          id="agents"
          userId={p.userId}
          label={t('agents')}
          addLabel={t('agentNew')}
          onAdd={p.isOwner ? p.onNewAgent : undefined}
          extra={
            <button
              type="button"
              className={`ay-icon-btn sm gear${p.pathname === '/agents' ? ' on' : ''}`}
              aria-current={p.pathname === '/agents' ? 'page' : undefined}
              aria-label={t('agentsAndTeams')}
              title={p.rail ? undefined : t('agentsAndTeams')}
              onClick={() => p.onNavigate('/agents')}
              onMouseEnter={(e) =>
                showTip(e.currentTarget, t('agentsAndTeams'))
              }
              onFocus={(e) => showTip(e.currentTarget, t('agentsAndTeams'))}
              onMouseLeave={() => setTip(null)}
              onBlur={() => setTip(null)}
            >
              <Settings size={14} aria-hidden="true" />
            </button>
          }
          rail={p.rail}
        >
          {p.agents.map((a) => {
            const pr = p.presence[a.id];
            const dm = p.dms.find(
              (d) => d.dmWith.kind === 'agent' && d.dmWith.id === a.id,
            );
            const unread = dm?.unread ?? 0;
            const waiting = pr?.waiting ?? 0;
            const notes = [
              unread > 0 ? t('sbUnread', { count: unread }) : '',
              waiting > 0 ? t('sbApproval', { count: waiting }) : '',
            ].filter(Boolean);
            const text = [a.name, stateLabel(a), ...notes].join(' · ');
            const { live, legacy } = liveOf(a);
            const dot = legacy ? (pr?.dot ?? 'idle') : liveDot(live);
            // GUI-24 R7: bloqueado leva direto ao pedido de ajuda
            const help = helpHref(live.help);
            return item({
              href:
                help ??
                (dm ? `/channels/${dm.id}` : `/agents?tab=agents&id=${a.id}`),
              label: a.name,
              tip: `${text} · ${t('dmSend')}`,
              title: `${text} · ${t('dmSend')}`,
              active: !!dm && p.pathname === `/channels/${dm.id}`,
              onPick: help
                ? () => p.onNavigate(help)
                : () => p.onOpenAgentDm(a.id),
              icon: (
                <span className="ay-av-wrap">
                  <AgentAvatar
                    config={avatarConfig(a.avatar)}
                    seed={a.id}
                    state={live.avatar}
                    size={26}
                    label={a.name}
                  />
                  <i
                    className={`ay-st ${dot}`}
                    role="img"
                    aria-label={stateLabel(a)}
                  />
                </span>
              ),
              badge:
                waiting > 0
                  ? { n: waiting, tone: 'warn' }
                  : unread > 0
                    ? { n: unread, tone: 'accent' }
                    : undefined,
            });
          })}
        </Section>

        <Section
          id="teams"
          userId={p.userId}
          label={t('teams')}
          addLabel={t('newTeam')}
          onAdd={p.isOwner ? p.onNewTeam : undefined}
          rail={p.rail}
        >
          {p.teams.map((tm) =>
            item({
              href: `/agents?tab=teams&id=${tm.id}`,
              label: tm.name,
              tip: `${tm.name} · ${t('teamAgents', { count: tm.members.length })}`,
              icon: <TeamAvatar id={tm.id} name={tm.name} size={26} />,
            }),
          )}
        </Section>
      </div>
      <div className="ay-sb-foot">
        <PersonAvatar id={p.userId} name={p.userName} small />
        <span className="me">{p.userName}</span>
        <button
          type="button"
          className={`ay-icon-btn${p.pathname === '/settings' ? ' on' : ''}`}
          aria-current={p.pathname === '/settings' ? 'page' : undefined}
          aria-label={t('settings')}
          title={p.rail ? undefined : t('settings')}
          onClick={() => p.onNavigate('/settings')}
          onMouseEnter={(e) => showTip(e.currentTarget, t('settings'))}
          onFocus={(e) => showTip(e.currentTarget, t('settings'))}
          onMouseLeave={() => setTip(null)}
          onBlur={() => setTip(null)}
        >
          <Settings size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ay-icon-btn"
          aria-label={t('themeToggle')}
          onClick={p.onToggleTheme}
        >
          {p.theme === 'dark' ? (
            <Sun size={16} aria-hidden="true" />
          ) : (
            <Moon size={16} aria-hidden="true" />
          )}
        </button>
      </div>
      {tip && (
        <div
          className="ay-tip"
          role="tooltip"
          style={{ top: tip.top, left: tip.left }}
        >
          {tip.text}
        </div>
      )}
    </>
  );
}
