import { AgentAvatar } from '@agents-yard/ui';
import {
  CircleCheck,
  FolderOpen,
  GitBranch,
  Plus,
  Puzzle,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, CliToolDTO, TaskDTO, TeamDTO } from '../chat/types';
import { activeWorktrees, validateGitRepo } from '../connections/model';
import { isActive, STATUS_KEY } from '../tasks/model';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { TeamAvatar } from './Assignee';

/** Aba "Visão geral" do time (wireframe 03): líder e tarefas ativas. */
export function TeamOverview({
  team,
  tasks,
  onOpenTask,
  isOwner = true,
  clis = [],
  onOpenFiles,
}: {
  team: TeamDTO;
  tasks: TaskDTO[];
  onOpenTask: (id: string) => void;
  /** Só o dono altera repositório e instruções (passo 8). */
  isOwner?: boolean;
  clis?: CliToolDTO[];
  /** "Ver arquivos do time": abre a tela Arquivos nesse time. */
  onOpenFiles?: ((teamId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const active = tasks.filter((x) => isActive(x.status));
  const dev = team.kind === 'dev';
  const worktrees = dev ? activeWorktrees(team, tasks) : [];
  const credential = clis.find((c) => c.id === team.gitCredentialCliId);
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
        <Tag tone={dev ? 'info' : 'accent'}>
          {t(dev ? 'teamKindDev' : 'teamKindGeneral')}
        </Tag>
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
      {dev ? (
        <>
          {!isOwner && (
            <div className="ay-strip warn" role="note">
              {t('teamDevOwnerOnly')}
            </div>
          )}
          <div className="ay-k">{t('teamRepoTitle')}</div>
          <div className="ay-vmeta">
            <div className="ay-field-row">
              <span>{t('teamRepoUrlLabel')}</span>
              <span className="mono" title={team.repoUrl ?? ''}>
                {team.repoUrl}
              </span>
            </div>
            <div className="ay-field-row">
              <span>{t('teamRepoBranchLabel')}</span>
              <span className="mono">{team.baseBranch}</span>
            </div>
            <div className="ay-field-row">
              <span>{t('teamRepoCloneLabel')}</span>
              <span className="mono">{`teams/${team.id}/repo`}</span>
            </div>
            <div className="ay-field-row">
              <span>{t('teamRepoCredentialLabel')}</span>
              <span>{credential?.name ?? t('teamGitCredentialNone')}</span>
            </div>
          </div>
          <div className="ay-k">
            {t('teamWorktreesTitle', { count: worktrees.length })}
          </div>
          {worktrees.length > 0 ? (
            worktrees.map((w) => (
              <div className="ay-wt" key={w.taskId}>
                <GitBranch size={14} aria-hidden="true" />
                <div>
                  <b className="mono">{w.branch}</b>
                  <small>{w.title}</small>
                </div>
              </div>
            ))
          ) : (
            <p className="ay-panel-hint">{t('teamWorktreesNone')}</p>
          )}
          <p className="ay-panel-hint">{t('teamWorktreesHint')}</p>
        </>
      ) : (
        <>
          <div className="ay-k">{t('teamEnvironmentTitle')}</div>
          <div className="ay-strip">
            <Puzzle size={14} aria-hidden="true" />{' '}
            <span>{t('teamEnvShared')}</span>
          </div>
        </>
      )}
      <div className="ay-k">{t('teamEnvTitle')}</div>
      {team.envInstructions ? (
        <pre className="ay-env-pre">{team.envInstructions}</pre>
      ) : (
        <p className="ay-panel-hint">{t('teamEnvNone')}</p>
      )}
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
            <span className="st-t">
              <CircleCheck size={14} aria-hidden="true" /> {task.title}
            </span>
            <Tag tone={task.status === 'blocked' ? 'danger' : 'info'}>
              {t(STATUS_KEY[task.status])}
            </Tag>
          </button>
        ))
      ) : (
        <p className="ay-panel-hint">{t('teamNoTasks')}</p>
      )}
      {onOpenFiles && (
        <p>
          <Button variant="secondary" onClick={() => onOpenFiles(team.id)}>
            <FolderOpen size={14} aria-hidden="true" /> {t('teamOpenFiles')}
          </Button>
        </p>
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
              <X size={14} aria-hidden="true" />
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
            <Plus size={14} aria-hidden="true" /> {t('teamMemberAdd')}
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
  clis = [],
  onSave,
  onRequestDelete,
}: {
  team: TeamDTO;
  error?: string | null;
  /** CLIs cadastradas: credencial Git de repositório privado. */
  clis?: CliToolDTO[];
  onSave: (patch: {
    name: string;
    description: string;
    leaderAgentId: string;
    envInstructions: string;
    /** Só time Dev. */
    repoUrl?: string;
    baseBranch?: string;
    gitCredentialCliId?: string | null;
  }) => Promise<void>;
  onRequestDelete: () => void;
}) {
  const { t } = useTranslation();
  const dev = team.kind === 'dev';
  const initial = () => ({
    name: team.name,
    description: team.description,
    leaderAgentId: team.leader.id,
    envInstructions: team.envInstructions,
    repoUrl: team.repoUrl ?? '',
    baseBranch: team.baseBranch ?? '',
    gitCredentialCliId: team.gitCredentialCliId ?? '',
  });
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [nameErr, setNameErr] = useState(false);
  const [repoErr, setRepoErr] = useState<ReturnType<typeof validateGitRepo>>(
    {},
  );
  const repoChanged =
    dev &&
    (v.repoUrl.trim() !== (team.repoUrl ?? '') ||
      v.baseBranch.trim() !== (team.baseBranch ?? ''));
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
        const repoErrors = dev ? validateGitRepo(v.repoUrl, v.baseBranch) : {};
        setRepoErr(repoErrors);
        if (Object.keys(repoErrors).length) return;
        setNameErr(false);
        setBusy(true);
        try {
          await onSave({
            name: v.name.trim(),
            description: v.description,
            leaderAgentId: v.leaderAgentId,
            envInstructions: v.envInstructions,
            ...(dev
              ? {
                  repoUrl: v.repoUrl.trim(),
                  baseBranch: v.baseBranch.trim(),
                  gitCredentialCliId: v.gitCredentialCliId || null,
                }
              : {}),
          });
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
        <div className="ay-label" data-testid="team-kind">
          <span>{t('teamKind')}</span>
          <Tag tone={dev ? 'info' : 'accent'}>
            {t(dev ? 'teamKindDev' : 'teamKindGeneral')}
          </Tag>
          <small className="ay-hint-inline">{t('teamKindImmutable')}</small>
        </div>
        {dev && (
          <>
            <label className="ay-label">
              {t('teamRepoUrl')}
              <input
                className="ay-field mono"
                value={v.repoUrl}
                aria-invalid={repoErr.repoUrl || undefined}
                onChange={(e) => setV({ ...v, repoUrl: e.target.value })}
              />
            </label>
            {repoErr.repoUrl && (
              <small className="ay-error" role="alert">
                {t('teamErrRepoUrl')}
              </small>
            )}
            <label className="ay-label">
              {t('teamBaseBranch')}
              <input
                className="ay-field mono"
                value={v.baseBranch}
                aria-invalid={repoErr.baseBranch || undefined}
                onChange={(e) => setV({ ...v, baseBranch: e.target.value })}
              />
            </label>
            {repoErr.baseBranch && (
              <small className="ay-error" role="alert">
                {t('teamErrBaseBranch')}
              </small>
            )}
            <small className="ay-hint-inline">{t('teamRepoHint')}</small>
            {repoChanged && (
              <div className="ay-strip warn" role="note">
                <TriangleAlert size={14} aria-hidden="true" />{' '}
                <span>{t('teamRepoChangeWarn')}</span>
              </div>
            )}
            <label className="ay-label">
              {t('teamGitCredential')}
              <select
                className="ay-field"
                value={v.gitCredentialCliId}
                onChange={(e) =>
                  setV({ ...v, gitCredentialCliId: e.target.value })
                }
              >
                <option value="">{t('teamGitCredentialNone')}</option>
                {clis.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <small className="ay-hint-inline">
              {t('teamGitCredentialHelp')}
            </small>
          </>
        )}
        <label className="ay-label">
          {t('teamEnvInstructions')}
          <textarea
            className="ay-field"
            rows={4}
            value={v.envInstructions}
            onChange={(e) => setV({ ...v, envInstructions: e.target.value })}
          />
        </label>
        <small className="ay-hint-inline">{t('teamEnvInstructionsHint')}</small>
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
