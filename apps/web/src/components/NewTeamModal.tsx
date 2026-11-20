import { AgentAvatar } from '@agents-yard/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, CliToolDTO, TeamKind } from '../chat/types';
import { validateGitRepo } from '../connections/model';
import { teamErrorKey } from '../team/agentErrors';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';

export type NewTeamDraft = {
  name: string;
  description: string;
  leaderAgentId: string;
  /** Todos os membros, inclusive o líder. */
  memberIds: string[];
  /** Passo 8: tipo definido aqui e imutável depois. */
  kind: TeamKind;
  envInstructions: string;
  /** Só `dev`. */
  repoUrl: string;
  baseBranch: string;
  /** '' = repositório público. */
  gitCredentialCliId: string;
};

/** Modal "Novo time" (wireframe 03): nome, descrição, líder e membros. O líder é sempre membro. */
export function NewTeamModal({
  agents,
  clis = [],
  onSubmit,
  onClose,
}: {
  agents: AgentDTO[];
  /** CLIs cadastradas, para a credencial Git de repositório privado. */
  clis?: CliToolDTO[];
  onSubmit: (draft: NewTeamDraft) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [leaderPick, setLeader] = useState('');
  const leader = leaderPick || agents[0]?.id || '';
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [nameErr, setNameErr] = useState(false);
  const [kind, setKind] = useState<TeamKind>('general');
  const [envInstructions, setEnv] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [baseBranch, setBranch] = useState('main');
  const [credential, setCredential] = useState('');
  const [repoErr, setRepoErr] = useState<ReturnType<typeof validateGitRepo>>(
    {},
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t('teamNewTitle')} onClose={onClose}>
      <form
        className="ay-modal-form"
        aria-label={t('teamNewTitle')}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) {
            setNameErr(true);
            return;
          }
          if (!leader) return;
          const repoErrors =
            kind === 'dev' ? validateGitRepo(repoUrl, baseBranch) : {};
          setRepoErr(repoErrors);
          if (Object.keys(repoErrors).length) return;
          setNameErr(false);
          setError(null);
          setBusy(true);
          try {
            await onSubmit({
              name: name.trim(),
              description: description.trim(),
              leaderAgentId: leader,
              memberIds: [...new Set([leader, ...members])],
              kind,
              envInstructions: envInstructions.trim(),
              repoUrl: repoUrl.trim(),
              baseBranch: baseBranch.trim(),
              gitCredentialCliId: credential,
            });
            onClose();
          } catch (err) {
            setError(teamErrorKey(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {agents.length === 0 && (
          <p className="ay-error" role="alert">
            {t('teamNeedsAgents')}
          </p>
        )}
        <label>
          {t('teamName')}
          <input
            className="ay-field"
            // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
            autoFocus
            placeholder={t('teamNamePlaceholder')}
            value={name}
            aria-invalid={nameErr}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {nameErr && (
          <small className="ay-error" role="alert">
            {t('teamErrName')}
          </small>
        )}
        <label>
          {t('teamDescription')}
          <input
            className="ay-field"
            placeholder={t('teamDescPlaceholder')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label>
          {t('teamLeaderField')}{' '}
          <span className="ay-hint-inline">— {t('teamLeaderHint')}</span>
          <select
            className="ay-field"
            value={leader}
            onChange={(e) => setLeader(e.target.value)}
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div className="ay-label">
          <span>{t('teamKind')}</span>
          <SegmentedControl
            idPrefix="team-kind"
            ariaLabel={t('teamKind')}
            value={kind}
            onChange={(id) => setKind(id as TeamKind)}
            items={[
              { id: 'general', label: t('teamKindGeneral') },
              { id: 'dev', label: t('teamKindDev') },
            ]}
          />
          <small className="ay-hint-inline">
            {t(kind === 'dev' ? 'teamKindDevHelp' : 'teamKindGeneralHelp')}
          </small>
        </div>
        {kind === 'dev' && (
          <>
            <label>
              {t('teamRepoUrl')}
              <input
                className="ay-field mono"
                placeholder={t('teamRepoUrlPlaceholder')}
                inputMode="url"
                value={repoUrl}
                aria-invalid={repoErr.repoUrl || undefined}
                onChange={(e) => setRepoUrl(e.target.value)}
              />
            </label>
            {repoErr.repoUrl && (
              <small className="ay-error" role="alert">
                {t('teamErrRepoUrl')}
              </small>
            )}
            <label>
              {t('teamBaseBranch')}
              <input
                className="ay-field mono"
                value={baseBranch}
                aria-invalid={repoErr.baseBranch || undefined}
                onChange={(e) => setBranch(e.target.value)}
              />
            </label>
            {repoErr.baseBranch && (
              <small className="ay-error" role="alert">
                {t('teamErrBaseBranch')}
              </small>
            )}
            <label>
              {t('teamGitCredential')}
              <select
                className="ay-field"
                value={credential}
                onChange={(e) => setCredential(e.target.value)}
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
        <label>
          {t('teamEnvInstructions')}
          <textarea
            className="ay-field"
            rows={3}
            value={envInstructions}
            onChange={(e) => setEnv(e.target.value)}
          />
        </label>
        <small className="ay-hint-inline">
          {t('teamEnvInstructionsOptional')} {t('teamEnvInstructionsHint')}
        </small>
        <fieldset className="ay-chklist">
          <legend>{t('teamMembersField')}</legend>
          {agents.map((a) => {
            const isLeader = a.id === leader;
            const on = isLeader || members.has(a.id);
            return (
              <label className={`ay-chk${on ? ' on' : ''}`} key={a.id}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={isLeader}
                  onChange={() => {
                    const next = new Set(members);
                    if (next.has(a.id)) next.delete(a.id);
                    else next.add(a.id);
                    setMembers(next);
                  }}
                />
                <AgentAvatar
                  config={avatarConfig(a.avatar)}
                  seed={a.id}
                  state="idle"
                  size={24}
                  label={a.name}
                />
                {a.name}
              </label>
            );
          })}
        </fieldset>
        {error && (
          <small className="ay-error" role="alert">
            {t(error)}
          </small>
        )}
        <div className="ay-taskform-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={agents.length === 0}
          >
            {t('teamCreate')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
