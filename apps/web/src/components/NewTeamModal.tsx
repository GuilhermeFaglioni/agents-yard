import { AgentAvatar } from '@agents-yard/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, CliToolDTO, TeamKind } from '../chat/types';
import { validateGitRepo } from '../connections/model';
import { teamErrorKey } from '../team/agentErrors';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Wizard, type WizardStep } from './Wizard';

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

const STEPS = 3;

/** Modal "Novo time" (wireframe 03) em 3 etapas no assistente compartilhado: Identidade → Membros → Tipo e ambiente. O líder é sempre membro. */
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
  const [step, setStep] = useState(0);
  const stepRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
  const last = step === STEPS - 1;

  // só sai da identidade com nome preenchido
  const go = (to: number) => {
    if (to > 0 && !name.trim()) {
      setNameErr(true);
      setStep(0);
      return;
    }
    setStep(to);
  };

  const save = async () => {
    if (!name.trim()) {
      setNameErr(true);
      setStep(0);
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
  };

  const wizSteps: WizardStep[] = [0, 1, 2].map((i) => ({
    name: t(`teamWizName_${i}`),
    title: t(`teamWizTitle_${i}`),
    help: t(`teamWizHelp_${i}`),
  }));

  return (
    <Modal
      title={t('teamNewTitle')}
      onClose={onClose}
      size="wide"
      className="ay-modal-wizard"
    >
      <Wizard
        label={t('teamNewTitle')}
        steps={wizSteps}
        step={step}
        countText={`${t('routineWizStepOf', { n: step + 1, total: STEPS })} · ${wizSteps[step]?.name ?? ''}`}
        progressLabel={t('teamNewTitle')}
        gotoLabel={(n) => t('routineWizGoto', { name: n })}
        onGoto={go}
        onSubmit={(e) => {
          e.preventDefault();
          if (last) void save();
          else go(step + 1);
        }}
        stepRef={stepRef}
        scrollRef={scrollRef}
        busy={busy}
        last={last}
        labels={{
          cancel: t('cancel'),
          back: t('agentBack'),
          next: t('agentNext'),
          submit: t('teamCreate'),
        }}
        onCancel={onClose}
        onBack={() => go(step - 1)}
        onNext={() => go(step + 1)}
      >
        <div className="ay-stp">
          {agents.length === 0 && (
            <p className="ay-error" role="alert">
              {t('teamNeedsAgents')}
            </p>
          )}
          {step === 0 && (
            <>
              <label className="ay-label">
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
              <label className="ay-label">
                {t('teamDescription')}
                <input
                  className="ay-field"
                  placeholder={t('teamDescPlaceholder')}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label className="ay-label">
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
            </>
          )}
          {step === 1 && (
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
          )}
          {step === 2 && (
            <>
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
                  {t(
                    kind === 'dev' ? 'teamKindDevHelp' : 'teamKindGeneralHelp',
                  )}
                </small>
              </div>
              {kind === 'dev' && (
                <>
                  <label className="ay-label">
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
                  <label className="ay-label">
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
                  <label className="ay-label">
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
              <label className="ay-label">
                {t('teamEnvInstructions')}
                <textarea
                  className="ay-field"
                  rows={3}
                  value={envInstructions}
                  onChange={(e) => setEnv(e.target.value)}
                />
              </label>
              <small className="ay-hint-inline">
                {t('teamEnvInstructionsOptional')}{' '}
                {t('teamEnvInstructionsHint')}
              </small>
            </>
          )}
          {error && (
            <small className="ay-error" role="alert">
              {t(error)}
            </small>
          )}
        </div>
      </Wizard>
    </Modal>
  );
}
