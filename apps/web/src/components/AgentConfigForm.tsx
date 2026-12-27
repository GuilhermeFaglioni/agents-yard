import { AgentAvatar } from '@agents-yard/ui';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentPatch } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, Effort } from '../chat/types';
import {
  AgentModelFields,
  type AgentModelValue,
  agentModelPatch,
  agentModelValue,
} from '../models/AgentModelFields';
import type { ModelsData } from '../models/api';
import { AGENT_ERROR_KEY, type AgentServerError } from '../team/agentErrors';
import {
  DESCRIPTION_MAX,
  EFFORT_OPTIONS,
  validateAgentForm,
} from '../team/validate';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Switch';

/**
 * Aba "Configurar" do agente (wireframe 03): avatar, identidade, cérebro, Salvar/Descartar e zona de perigo.
 * O bot do workspace não tem "Apagar". Apagar pede confirmação (diálogo do pai, README §5).
 */
export function AgentConfigForm({
  agent,
  models,
  serverError,
  onSubmit,
  onEditAvatar,
  onRequestDelete,
}: {
  agent: AgentDTO;
  /** Provedores de IA da org; sem eles o campo Provedor não aparece. */
  models?: ModelsData | undefined;
  serverError?: AgentServerError | null | undefined;
  onSubmit: (input: AgentPatch) => Promise<void>;
  onEditAvatar: () => void;
  onRequestDelete?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const initial = () => ({
    name: agent.name,
    handle: agent.handle,
    description: agent.description,
    instructions: agent.instructions,
    model: agent.model ?? '',
    effort: agent.effort ?? '',
  });
  const [v, setV] = useState(initial);
  /** `null` = não mexeu: acompanha o agente e não vai no salvar. */
  const [brain, setBrain] = useState<AgentModelValue | null>(null);
  const saved = agentModelValue(agent);
  // Salvou (ou voltou ao que era): deixa de ser rascunho e volta a acompanhar o agente.
  if (brain && brain.provider === saved.provider && brain.model === saved.model)
    setBrain(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [yoloBusy, setYoloBusy] = useState(false);
  const yoloOn = agent.yolo === true;
  const toggleYolo = async (next: boolean) => {
    setYoloBusy(true);
    try {
      await onSubmit({ yolo: next });
    } finally {
      setYoloBusy(false);
    }
  };
  const errors = validateAgentForm(v);
  const set = (k: keyof typeof v) => (value: string) =>
    setV((prev) => ({ ...prev, [k]: value }));
  const isBot = agent.role === 'workspace_bot';
  const err = (k: keyof typeof errors) =>
    shown && errors[k] ? (
      <small className="ay-error" role="alert">
        {t(errors[k] as string)}
      </small>
    ) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setShown(true);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    try {
      await onSubmit({
        name: v.name.trim(),
        handle: v.handle,
        description: v.description,
        instructions: v.instructions,
        ...(brain ? agentModelPatch(brain, models) : {}),
        effort: (v.effort || null) as Effort | null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate aria-label={t('agentPanelConfig')}>
      <div className="ay-field-row">
        <div className="ay-idrow">
          <AgentAvatar
            config={avatarConfig(agent.avatar)}
            seed={agent.id}
            state="idle"
            size={52}
            label={agent.name}
          />
          <div>
            <b>{t('agentAvatarTitle')}</b>
            <small>{t('agentAvatarHint')}</small>
          </div>
        </div>
        <Button size="sm" onClick={onEditAvatar}>
          {t('agentAvatarEdit')}
        </Button>
      </div>
      <div className="ay-stack-form">
        <label className="ay-label">
          {t('agentName')}
          <input
            className="ay-field"
            value={v.name}
            onChange={(e) => set('name')(e.target.value)}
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
            onChange={(e) => set('handle')(e.target.value)}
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
            maxLength={DESCRIPTION_MAX + 20}
            onChange={(e) => set('description')(e.target.value)}
          />
          {err('description')}
        </label>
        <label className="ay-label">
          {t('agentInstructions')}
          <textarea
            className="ay-field"
            rows={5}
            value={v.instructions}
            onChange={(e) => set('instructions')(e.target.value)}
          />
        </label>
        <div className="ay-two">
          <AgentModelFields
            value={brain ?? saved}
            onChange={setBrain}
            models={models}
            machineId={agent.machineId}
          />
          <label className="ay-label">
            {t('agentEffort')}
            <select
              className="ay-field"
              value={v.effort}
              onChange={(e) => set('effort')(e.target.value)}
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
      </div>
      {serverError && serverError !== 'handle_taken' && (
        <p className="ay-error" role="alert">
          {t(AGENT_ERROR_KEY[serverError])}
        </p>
      )}
      <div className="ay-form-actions">
        <Button type="submit" variant="primary" loading={busy}>
          {t('agentSave')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setV(initial());
            setBrain(null);
            setShown(false);
          }}
        >
          {t('agentDiscard')}
        </Button>
      </div>
      {!isBot && (
        <div className="ay-danger-zone ay-yolo-zone">
          {yoloOn && (
            <p className="ay-yolo-warning" role="status">
              {t('yoloWarning')}
            </p>
          )}
          <div className="ay-field-row">
            <div>
              <b id={`yolo-${agent.id}`}>{t('yoloTitle')}</b>
              <p>{t('yoloBody')}</p>
            </div>
            <Switch
              checked={yoloOn}
              labelledBy={`yolo-${agent.id}`}
              disabled={yoloBusy}
              onChange={(next) => void toggleYolo(next)}
            />
          </div>
        </div>
      )}
      {!isBot && onRequestDelete && (
        <div className="ay-danger-zone">
          <b>{t('agentDangerTitle')}</b>
          <p>{t('agentDangerBody')}</p>
          <Button variant="danger" onClick={onRequestDelete}>
            {t('agentDangerButton', { name: agent.name })}
          </Button>
        </div>
      )}
    </form>
  );
}
