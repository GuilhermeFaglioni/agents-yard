import { AgentAvatar } from '@agents-yard/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, TaskDTO, TeamDTO } from '../chat/types';
import { isActive, STATUS_KEY } from '../tasks/model';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { TeamAvatar } from './Assignee';

/** Aba "Visão geral" do time (wireframe 03): líder e tarefas ativas. */
export function TeamOverview({
  team,
  tasks,
  onOpenTask,
}: {
  team: TeamDTO;
  tasks: TaskDTO[];
  onOpenTask: (id: string) => void;
}) {
  const { t } = useTranslation();
  const active = tasks.filter((x) => isActive(x.status));
  const leader = team.members.find((m) => m.id === team.leader.id);
  return (
    <div>
      <div className="ay-idrow">
        <TeamAvatar id={team.id} name={team.name} size={60} />
        <div>
          <h3 className="ay-pname">{team.name}</h3>
          <div className="ay-psub">
            {t('teamAgents', { count: team.members.length })}
          </div>
        </div>
      </div>
      {team.description && <p className="ay-pdesc">{team.description}</p>}
      <div className="ay-k">{t('teamLeaderTitle')}</div>
      <div className="ay-mem">
        <AgentAvatar
          config={avatarConfig(leader?.avatar ?? null)}
          seed={team.leader.id}
          state="idle"
          size={28}
          label={team.leader.name}
        />
        <span>
          {team.leader.name}
          <small>{t('teamLeaderRole')}</small>
        </span>
      </div>
      <div className="ay-k">
        {t('teamTasksTitle', { count: active.length })}
      </div>
      {active.length > 0 ? (
        active.map((task) => (
          <button
            type="button"
            key={task.id}
            className="ay-mbr"
            onClick={() => onOpenTask(task.id)}
          >
            <span className="st-t">✓ {task.title}</span>
            <Tag tone={task.status === 'blocked' ? 'danger' : 'info'}>
              {t(STATUS_KEY[task.status])}
            </Tag>
          </button>
        ))
      ) : (
        <p className="ay-panel-hint">{t('teamNoTasks')}</p>
      )}
    </div>
  );
}

/** Aba "Membros": quem está no time, remover (menos o líder) e adicionar agente. */
export function TeamMembersTab({
  team,
  agents,
  error,
  onAdd,
  onRemove,
}: {
  team: TeamDTO;
  agents: AgentDTO[];
  error?: string | null;
  onAdd: (agentId: string) => Promise<void>;
  onRemove: (agentId: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const candidates = agents.filter(
    (a) => !team.members.some((m) => m.id === a.id),
  );
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = pick || candidates[0]?.id || '';
  return (
    <div>
      <div className="ay-k">
        {t('teamMembersTitle', { count: team.members.length })}
      </div>
      {team.members.map((m) => {
        const lead = m.id === team.leader.id;
        return (
          <div className="ay-mbr plain" key={m.id}>
            <AgentAvatar
              config={avatarConfig(m.avatar)}
              seed={m.id}
              state="idle"
              size={28}
              label={m.name}
            />
            <span className="grow">
              {m.name}
              <small>{lead ? t('teamMemberLeader') : `@${m.handle}`}</small>
            </span>
            <button
              type="button"
              className="ay-icon-btn"
              aria-label={t('teamMemberRemove', { name: m.name })}
              title={lead ? t('teamLeaderRemoveBlocked') : undefined}
              disabled={lead}
              onClick={() => void onRemove(m.id)}
            >
              ✕
            </button>
          </div>
        );
      })}
      {candidates.length > 0 ? (
        <div className="ay-addmember">
          <select
            className="ay-field"
            aria-label={t('teamMemberAddLabel')}
            value={chosen}
            onChange={(e) => setPick(e.target.value)}
          >
            {candidates.map((a) => (
              <option key={a.id} value={a.id}>
                @{a.handle} · {a.name}
              </option>
            ))}
          </select>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onAdd(chosen);
                setPick('');
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('teamMemberAdd')}
          </Button>
        </div>
      ) : (
        <p className="ay-panel-hint">{t('teamMemberAddNone')}</p>
      )}
      {error && (
        <p className="ay-error" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}

/** Aba "Configurar" do time: nome, descrição, líder (entre os membros) e zona de perigo. */
export function TeamConfigTab({
  team,
  error,
  onSave,
  onRequestDelete,
}: {
  team: TeamDTO;
  error?: string | null;
  onSave: (patch: {
    name: string;
    description: string;
    leaderAgentId: string;
  }) => Promise<void>;
  onRequestDelete: () => void;
}) {
  const { t } = useTranslation();
  const initial = () => ({
    name: team.name,
    description: team.description,
    leaderAgentId: team.leader.id,
  });
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [nameErr, setNameErr] = useState(false);
  return (
    <form
      aria-label={t('teamPanelConfig')}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (!v.name.trim()) {
          setNameErr(true);
          return;
        }
        setNameErr(false);
        setBusy(true);
        try {
          await onSave({ ...v, name: v.name.trim() });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="ay-stack-form">
        <label className="ay-label">
          {t('teamName')}
          <input
            className="ay-field"
            value={v.name}
            aria-invalid={nameErr}
            onChange={(e) => setV({ ...v, name: e.target.value })}
          />
          {nameErr && (
            <small className="ay-error" role="alert">
              {t('teamErrName')}
            </small>
          )}
        </label>
        <label className="ay-label">
          {t('teamDescription')}
          <input
            className="ay-field"
            value={v.description}
            onChange={(e) => setV({ ...v, description: e.target.value })}
          />
        </label>
        <label className="ay-label">
          {t('teamLeaderField')}
          <select
            className="ay-field"
            value={v.leaderAgentId}
            onChange={(e) => setV({ ...v, leaderAgentId: e.target.value })}
          >
            {team.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p className="ay-error" role="alert">
          {t(error)}
        </p>
      )}
      <div className="ay-form-actions">
        <Button type="submit" variant="primary" loading={busy}>
          {t('agentSave')}
        </Button>
        <Button variant="ghost" onClick={() => setV(initial())}>
          {t('agentDiscard')}
        </Button>
      </div>
      <div className="ay-danger-zone">
        <b>{t('teamDangerTitle')}</b>
        <p>{t('teamDangerBody')}</p>
        <Button variant="danger" onClick={onRequestDelete}>
          {t('teamDangerButton', { name: team.name })}
        </Button>
      </div>
    </form>
  );
}
