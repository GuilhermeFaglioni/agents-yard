import { AgentAvatar } from '@agents-yard/ui';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentInput } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, Effort } from '../chat/types';
import {
  DESCRIPTION_MAX,
  EFFORT_OPTIONS,
  MODEL_OPTIONS,
  validateAgentForm,
} from '../team/validate';

export type AgentServerError =
  | 'handle_taken'
  | 'agent_busy'
  | 'workspace_bot'
  | 'forbidden'
  | 'failed';

const SERVER_ERROR_KEY: Record<AgentServerError, string> = {
  handle_taken: 'errHandleTaken',
  agent_busy: 'errAgentBusy',
  workspace_bot: 'errWorkspaceBot',
  forbidden: 'errForbidden',
  failed: 'errGeneric',
};

/** Painel lateral de criar/editar agente (§7). O bot do workspace tem selo e não tem "Apagar". */
export function AgentForm({
  agent,
  serverError,
  onSubmit,
  onDelete,
  onClose,
}: {
  agent?: AgentDTO | undefined;
  serverError?: AgentServerError | null | undefined;
  onSubmit: (input: AgentInput) => Promise<void>;
  onDelete?: (() => Promise<void>) | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [v, setV] = useState({
    name: agent?.name ?? '',
    handle: agent?.handle ?? '',
    description: agent?.description ?? '',
    instructions: agent?.instructions ?? '',
    model: agent?.model ?? '',
    effort: agent?.effort ?? '',
  });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const errors = validateAgentForm(v);
  const set = (k: keyof typeof v) => (value: string) =>
    setV((prev) => ({ ...prev, [k]: value }));
  const isBot = agent?.role === 'workspace_bot';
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
        model: v.model || null,
        effort: (v.effort || null) as Effort | null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside
      className="ay-panel"
      aria-label={agent ? t('agentEdit') : t('agentNew')}
    >
      <form onSubmit={submit} noValidate>
        <header className="ay-panel-head">
          <h2>{agent ? t('agentEdit') : t('agentNew')}</h2>
          <button
            type="button"
            className="ay-btn ghost sm"
            aria-label={t('close')}
            onClick={onClose}
          >
            ✕
          </button>
        </header>
        {agent && (
          <div className="ay-panel-id">
            <AgentAvatar
              config={avatarConfig(agent.avatar)}
              seed={agent.id}
              state="idle"
              size={48}
              label={agent.name}
            />
            {isBot && <span className="ay-badge">{t('workspaceBot')}</span>}
          </div>
        )}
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
        <label className="ay-label">
          {t('agentModel')}
          <select
            className="ay-field"
            value={v.model}
            onChange={(e) => set('model')(e.target.value)}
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
        {serverError && serverError !== 'handle_taken' && (
          <p className="ay-error" role="alert">
            {t(SERVER_ERROR_KEY[serverError])}
          </p>
        )}
        <div className="ay-panel-actions">
          {agent && !isBot && onDelete && (
            <button
              type="button"
              className="ay-btn danger"
              onClick={() => {
                if (window.confirm(t('agentDeleteConfirm'))) void onDelete();
              }}
            >
              {t('agentDelete')}
            </button>
          )}
          <button type="submit" className="ay-btn primary" disabled={busy}>
            {t('agentSave')}
          </button>
        </div>
      </form>
    </aside>
  );
}
