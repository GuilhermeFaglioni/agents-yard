import { type AvatarConfig, defaultAvatarConfig } from '@agents-yard/ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentInput } from '../chat/api';
import type { Effort } from '../chat/types';
import {
  AGENT_ERROR_KEY,
  type AgentServerError,
  saveErrorOf,
} from '../team/agentErrors';
import {
  EFFORT_OPTIONS,
  MODEL_OPTIONS,
  suggestHandle,
  validateAgentForm,
} from '../team/validate';
import { Modal } from '../ui/Modal';
import { AvatarBuilder, AvatarPreview } from './AvatarBuilder';
import { Wizard, type WizardStep } from './Wizard';

export type NewAgentDraft = {
  input: AgentInput;
  avatar: AvatarConfig;
  /** Time opcional ('' = sem time). */
  teamId: string;
};

const STEPS = ['identity', 'look', 'brain'] as const;

/**
 * Modal "Novo agente" em 3 etapas (README §5/§9 F4): Identidade → Aparência (builder de avatar) → Cérebro,
 * no assistente compartilhado (`Wizard`), com a prévia fixa à esquerda. O avatar e o time são aplicados
 * depois da criação (o POST não os aceita).
 */
export function NewAgentModal({
  teams,
  onSubmit,
  onClose,
}: {
  teams: { id: string; name: string }[];
  onSubmit: (draft: NewAgentDraft) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const stepRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [v, setV] = useState({
    name: '',
    handle: '',
    description: '',
    instructions: '',
    model: '',
    effort: '',
    teamId: '',
  });
  const [handleEdited, setHandleEdited] = useState(false);
  const [avatar, setAvatar] = useState<AvatarConfig>(() =>
    defaultAvatarConfig('novo-agente'),
  );
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<AgentServerError | null>(null);
  const errors = validateAgentForm(v);
  const set = (k: keyof typeof v, value: string) =>
    setV((prev) => ({
      ...prev,
      [k]: value,
      ...(k === 'name' && !handleEdited
        ? { handle: suggestHandle(value) }
        : {}),
    }));
  const err = (k: keyof typeof errors) =>
    shown && errors[k] ? (
      <small className="ay-error" role="alert">
        {t(errors[k] as string)}
      </small>
    ) : null;
  const last = step === STEPS.length - 1;

  const go = (to: number) => {
    // só sai da identidade com nome e handle válidos
    if (to > 0 && Object.keys(errors).length > 0) {
      setShown(true);
      setStep(0);
      return;
    }
    setStep(to);
  };
  const create = async () => {
    setShown(true);
    if (Object.keys(errors).length > 0) {
      setStep(0);
      return;
    }
    setBusy(true);
    setServerError(null);
    try {
      await onSubmit({
        input: {
          name: v.name.trim(),
          handle: v.handle,
          description: v.description,
          instructions: v.instructions,
          model: v.model || null,
          effort: (v.effort || null) as Effort | null,
        },
        avatar,
        teamId: v.teamId,
      });
      onClose();
    } catch (e) {
      setServerError(saveErrorOf(e));
      setStep(0);
    } finally {
      setBusy(false);
    }
  };

  const wizSteps: WizardStep[] = STEPS.map((s, i) => {
    const cap = `${s[0]?.toUpperCase()}${s.slice(1)}`;
    return {
      name: t(`agentStep${cap}`),
      title: t(`agentWizTitle_${i}`),
      help: t(`agentWizHelp_${i}`),
    };
  });
  const bodies = (
    <>
      {step === 0 && (
        <div className="ay-stp">
          <label className="ay-label">
            {t('agentName')}
            <input
              className="ay-field"
              // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
              autoFocus
              value={v.name}
              onChange={(e) => set('name', e.target.value)}
            />
            {err('name')}
          </label>
          <label className="ay-label">
            {t('agentHandle')}
            <input
              className="ay-field"
              value={v.handle}
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => {
                setHandleEdited(true);
                set('handle', e.target.value);
              }}
            />
            {err('handle')}
            {serverError === 'handle_taken' && (
              <small className="ay-error" role="alert">
                {t('errHandleTaken')}
              </small>
            )}
          </label>
          <label className="ay-label">
            {t('agentDescription')}
            <input
              className="ay-field"
              value={v.description}
              onChange={(e) => set('description', e.target.value)}
            />
            {err('description')}
          </label>
          <label className="ay-label">
            {t('agentInstructions')}
            <textarea
              className="ay-field"
              rows={4}
              value={v.instructions}
              onChange={(e) => set('instructions', e.target.value)}
            />
          </label>
        </div>
      )}
      {step === 1 && (
        <div className="ay-stp">
          <AvatarBuilder
            value={avatar}
            seed={v.handle || 'novo-agente'}
            onChange={setAvatar}
          />
        </div>
      )}
      {step === 2 && (
        <div className="ay-stp">
          <div className="ay-two">
            <label className="ay-label">
              {t('agentModel')}
              <select
                className="ay-field"
                value={v.model}
                onChange={(e) => set('model', e.target.value)}
              >
                <option value="">{t('modelDefault')}</option>
                {MODEL_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="ay-label">
              {t('agentEffort')}
              <select
                className="ay-field"
                value={v.effort}
                onChange={(e) => set('effort', e.target.value)}
              >
                <option value="">{t('effortDefault')}</option>
                {EFFORT_OPTIONS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="ay-label">
            {t('agentTeamOptional')}
            <select
              className="ay-field"
              value={v.teamId}
              onChange={(e) => set('teamId', e.target.value)}
            >
              <option value="">{t('agentNoTeamOption')}</option>
              {teams.map((tm) => (
                <option key={tm.id} value={tm.id}>
                  {tm.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {serverError && serverError !== 'handle_taken' && (
        <p className="ay-error" role="alert">
          {t(AGENT_ERROR_KEY[serverError])}
        </p>
      )}
    </>
  );

  return (
    <Modal
      title={t('agentNewTitle')}
      onClose={onClose}
      size="wide"
      className="ay-modal-wizard"
    >
      <Wizard
        label={t('agentNewTitle')}
        steps={wizSteps}
        step={step}
        countText={`${t('routineWizStepOf', { n: step + 1, total: STEPS.length })} · ${wizSteps[step]?.name ?? ''}`}
        progressLabel={t('agentSteps')}
        gotoLabel={(name) => t('routineWizGoto', { name })}
        onGoto={go}
        onSubmit={(e) => {
          e.preventDefault();
          if (last) void create();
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
          submit: t('agentCreate'),
        }}
        onCancel={onClose}
        onBack={() => go(step - 1)}
        onNext={() => go(step + 1)}
        aside={
          <AvatarPreview
            config={avatar}
            seed={v.handle || 'novo-agente'}
            name={v.name.trim() || t('agentNewTitle')}
            handle={v.handle || 'handle'}
          />
        }
      >
        {bodies}
      </Wizard>
    </Modal>
  );
}
