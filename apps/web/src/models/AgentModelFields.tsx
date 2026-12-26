/** Provedor + modelo do agente (criar e configurar). Sem provedor na org, só o modelo, como antes. */
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentPatch } from '../chat/api';
import type { AgentDTO } from '../chat/types';
import { MODEL_OPTIONS } from '../team/validate';
import type { ModelsData } from './api';

/** `default`, `machine` ou o id do provedor. */
export type AgentModelValue = { provider: string; model: string };

export const agentModelValue = (agent: AgentDTO): AgentModelValue => ({
  provider: agent.modelProviderId ?? agent.modelProviderMode ?? 'default',
  model: agent.model ?? '',
});

/** Sem os provedores carregados, a escolha do agente fica como está no servidor. */
export const agentModelPatch = (
  { provider, model }: AgentModelValue,
  models: ModelsData | undefined,
): Pick<AgentPatch, 'modelProviderMode' | 'modelProviderId'> & {
  model: string | null;
} => ({
  model: model.trim() || null,
  ...(!models
    ? {}
    : provider === 'default' || provider === 'machine'
      ? { modelProviderMode: provider, modelProviderId: null }
      : { modelProviderMode: 'provider', modelProviderId: provider }),
});

export function AgentModelFields({
  value,
  onChange,
  models,
}: {
  value: AgentModelValue;
  onChange: (next: AgentModelValue) => void;
  models?: ModelsData | undefined;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const hintId = `${uid}-hint`;
  const providers = models?.providers.filter((p) => p.serves.agents) ?? [];
  const byDefault = providers.find(
    (p) => p.id === models?.settings.agentProviderId,
  );
  const own = providers.find((p) => p.id === value.provider);
  const inherits = value.provider === 'default';
  const active = inherits ? byDefault : own;
  const gone = !!models && !own && !inherits && value.provider !== 'machine';
  const free = active?.kind === 'anthropic_compatible';
  const fromProvider = free && inherits;
  const options: string[] = [...MODEL_OPTIONS];
  if (value.model && !options.includes(value.model)) options.push(value.model);
  return (
    <>
      {(providers.length > 0 || !inherits) && (
        <label className="ay-label ay-two-full">
          {t('agentProvider')}
          <select
            className="ay-field"
            value={value.provider}
            onChange={(e) => onChange({ provider: e.target.value, model: '' })}
          >
            <option value="default">
              {t('agentProviderDefault', {
                name: byDefault?.name ?? t('modelsMachine'),
              })}
            </option>
            <option value="machine">{t('modelsMachine')}</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {gone && <option value={value.provider} disabled />}
          </select>
          {gone && (
            <small className="ay-hint-inline" role="status">
              {t('agentProviderGone')}
            </small>
          )}
        </label>
      )}
      <label className="ay-label" htmlFor={`${uid}-model`}>
        {t('agentModel')}
        {free ? (
          <input
            id={`${uid}-model`}
            className="ay-field"
            value={fromProvider ? (active.model ?? '') : value.model}
            placeholder={active.model ?? ''}
            maxLength={200}
            disabled={fromProvider}
            aria-describedby={fromProvider ? hintId : undefined}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
          />
        ) : (
          <select
            id={`${uid}-model`}
            className="ay-field"
            value={value.model}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
          >
            <option value="">{active?.model ?? t('modelDefault')}</option>
            {options.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
        {fromProvider && (
          <small className="ay-hint-inline" id={hintId}>
            {t('agentProviderModelHint')}
          </small>
        )}
      </label>
    </>
  );
}
