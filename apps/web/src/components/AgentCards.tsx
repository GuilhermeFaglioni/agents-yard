import { AgentAvatar } from '@agents-yard/ui';
import { CircleCheck, Cpu, GitBranch, MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import { liveDot, liveStateOf } from '../chat/liveState';
import type { AgentDTO, TeamDTO } from '../chat/types';
import { TeamAvatar } from './Assignee';
import { LiveLabel } from './LivePresence';

const DOT = {
  working: 'work',
  waiting: 'wait',
  offline: 'off',
  idle: 'idle',
} as const;

/** Linha ao vivo do agente (wireframe 03): trabalhando (pontos), aguardando, disponível ou offline. */
export function AgentLive({
  agent,
  taskTitle,
}: {
  agent: AgentDTO;
  taskTitle?: string | null | undefined;
}) {
  const { t } = useTranslation();
  const s = agent.activity.state;
  const live = liveStateOf(agent.activity);
  // GUI-24: com o detalhe do servidor, o rótulo diz o que o agente faz agora (ícone + texto)
  if (!live.legacy && s !== 'idle' && s !== 'offline')
    return (
      <div
        className={`ay-live ${s}${live.state === 'blocked' ? ' blocked' : ''}`}
        data-state={s}
        data-live={live.state}
      >
        <span className="ay-av-wrap ay-live-dot">
          <i className={`ay-st ${liveDot(live)}`} aria-hidden="true" />
        </span>
        <LiveLabel live={live} />
        {taskTitle && <span className="ay-live-task">“{taskTitle}”</span>}
      </div>
    );
  return (
    <div className={`ay-live ${s}`} data-state={s}>
      <span className="ay-av-wrap ay-live-dot">
        <i className={`ay-st ${DOT[s]}`} aria-hidden="true" />
      </span>
      {s === 'working' ? (
        <>
          <span className="ay-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {taskTitle
            ? t('agentLive_workingOn', { title: taskTitle })
            : t('agentLive_working')}
        </>
      ) : s === 'waiting' ? (
        <>{t('agentLive_waiting')}</>
      ) : s === 'offline' ? (
        <>{t('agentLive_offline')}</>
      ) : (
        <>{t('agentLive_idle')}</>
      )}
    </div>
  );
}

/** Cartão de agente: avatar com estado, descrição, atividade ao vivo, modelo, time e tarefas abertas. */
export function AgentCard({
  agent,
  teams,
  taskTitle,
  selected,
  onSelect,
  onMessage,
}: {
  agent: AgentDTO;
  teams: TeamDTO[];
  taskTitle?: string | null | undefined;
  selected: boolean;
  onSelect: (id: string) => void;
  /** Foto do agente → abre (ou cria) a DM com ele; o resto do cartão só abre o painel. */
  onMessage?: ((agentId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const avState = liveStateOf(agent.activity).avatar;
  const leads = new Set(
    teams.filter((x) => x.leader.id === agent.id).map((x) => x.id),
  );
  return (
    <div className="ay-ac-wrap">
      <button
        type="button"
        className={`ay-ac${selected ? ' picked' : ''}`}
        aria-pressed={selected}
        data-testid="agent-card"
        onClick={() => onSelect(agent.id)}
      >
        <span className="top">
          <AgentAvatar
            config={avatarConfig(agent.avatar)}
            seed={agent.id}
            state={avState}
            size={56}
            label={agent.name}
          />
          <span className="who">
            <h4>{agent.name}</h4>
            <span className="hd">
              @{agent.handle}
              {agent.role === 'workspace_bot' && ` · ${t('workspaceBot')}`}
            </span>
          </span>
        </span>
        {agent.description && <span className="desc">{agent.description}</span>}
        <AgentLive agent={agent} taskTitle={taskTitle} />
        <span className="foot">
          <span className="chip">
            <Cpu size={12} aria-hidden="true" />{' '}
            {agent.model ?? t('modelDefault')}
          </span>
          {agent.teams.map((tm) => (
            <span className="chip" key={tm.id}>
              {leads.has(tm.id)
                ? t('teamLeaderChip', { name: tm.name })
                : tm.name}
            </span>
          ))}
          <span className="chip end">
            <CircleCheck size={12} aria-hidden="true" />{' '}
            {t('agentOpenTasks', { count: agent.openTasks })}
          </span>
        </span>
      </button>
      {onMessage && (
        <button
          type="button"
          className="ay-ac-dm"
          aria-label={t('dmMessageTo', { name: agent.name })}
          title={t('dmMessageTo', { name: agent.name })}
          onClick={() => onMessage(agent.id)}
        >
          <span className="ay-ac-dm-ico" aria-hidden="true">
            <MessageCircle size={16} aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  );
}

/** Cartão de time: avatar quadrado, líder, membros empilhados e tarefas ativas. */
export function TeamCard({
  team,
  selected,
  onSelect,
}: {
  team: TeamDTO;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={`ay-ac${selected ? ' picked' : ''}`}
      aria-pressed={selected}
      data-testid="team-card"
      onClick={() => onSelect(team.id)}
    >
      <span className="top">
        <TeamAvatar id={team.id} name={team.name} size={56} />
        <span className="who">
          <h4>{team.name}</h4>
          <span className="hd">
            {t('teamLeaderLine', { name: team.leader.name })}
          </span>
        </span>
      </span>
      {team.description && <span className="desc">{team.description}</span>}
      <span className="foot">
        <span className="ay-stack">
          {team.members.slice(0, 5).map((m) => (
            <AgentAvatar
              key={m.id}
              config={avatarConfig(m.avatar)}
              seed={m.id}
              state="idle"
              size={28}
              label={m.name}
            />
          ))}
        </span>
        <span className="chip">
          {t('teamAgents', { count: team.members.length })}
        </span>
        <span className={`ay-tag ${team.kind === 'dev' ? 'info' : 'accent'}`}>
          {t(team.kind === 'dev' ? 'teamKindDev' : 'teamKindGeneral')}
        </span>
        {team.kind === 'dev' && team.baseBranch && (
          <span className="chip mono">
            <GitBranch size={12} aria-hidden="true" />{' '}
            {t('teamKindDevChip', { branch: team.baseBranch })}
          </span>
        )}
        <span className="chip end">
          <CircleCheck size={12} aria-hidden="true" />{' '}
          {t('teamActiveTasks', { count: team.activeTasks })}
        </span>
      </span>
    </button>
  );
}
