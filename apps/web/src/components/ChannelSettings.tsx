import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelPatch } from '../chat/api';
import type { AgentDTO, ChannelDTO } from '../chat/types';
import {
  alwaysReplyPatch,
  chiefPatch,
  peopleToAdd,
  topicPatch,
} from '../team/settings';
import { chiefOptions } from '../team/validate';

/** Painel "Configurar canal" (§7): tópico, membros, chefe e "Agentes respondem sempre". */
export function ChannelSettings({
  channel,
  people,
  orgPeople = [],
  memberAgents,
  allAgents,
  onPatch,
  onAddAgent,
  onRemoveAgent,
  onAddPerson,
  onRemovePerson,
  onClose,
}: {
  channel: ChannelDTO;
  people: { id: string; name: string }[];
  /** Todas as pessoas da org (para adicionar). */
  orgPeople?: { id: string; name: string }[];
  memberAgents: AgentDTO[];
  allAgents: AgentDTO[];
  onPatch: (patch: ChannelPatch) => Promise<unknown>;
  onAddAgent: (agentId: string) => Promise<unknown>;
  onRemoveAgent: (agentId: string) => Promise<unknown>;
  onAddPerson?: (id: string) => Promise<unknown>;
  onRemovePerson?: (id: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // null = não editado: o campo acompanha o valor externo (troca de canal, channel.updated)
  const [draft, setDraft] = useState<string | null>(null);
  const topic = draft ?? channel.topic;
  const memberIds = memberAgents.map((a) => a.id);
  const chiefs = chiefOptions(allAgents, memberIds);
  const outside = allAgents.filter((a) => !memberIds.includes(a.id));

  return (
    <aside className="ay-panel" aria-label={t('channelSettingsTitle')}>
      <header className="ay-panel-head">
        <h2>{t('channelSettingsTitle')}</h2>
        <button
          type="button"
          className="ay-btn ghost sm"
          aria-label={t('close')}
          onClick={onClose}
        >
          ✕
        </button>
      </header>
      <label className="ay-label">
        {t('channelTopic')}
        <input
          className="ay-field"
          value={topic}
          maxLength={280}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const p = topicPatch(draft, channel.topic);
            setDraft(null);
            if (p) void onPatch(p);
          }}
        />
      </label>
      <label className="ay-label">
        {t('chiefLabel')}
        <select
          className="ay-field"
          data-testid="chief"
          value={channel.chiefAgentId ?? ''}
          onChange={(e) => void onPatch(chiefPatch(e.target.value))}
        >
          <option value="">{t('chiefDefault')}</option>
          {chiefs.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} (@{a.handle})
            </option>
          ))}
        </select>
      </label>
      <div className="ay-switch-row">
        <span id="ay-always-label">
          {t('alwaysReply')}
          <small>{t('alwaysReplyHint')}</small>
        </span>
        <button
          type="button"
          role="switch"
          className="ay-switch"
          aria-checked={channel.agentsAlwaysReply}
          aria-labelledby="ay-always-label"
          onClick={() =>
            void onPatch(alwaysReplyPatch(channel.agentsAlwaysReply))
          }
        />
      </div>
      <h3 className="ay-panel-sec">{t('channelPeople')}</h3>
      <ul className="ay-list">
        {people.map((p) => (
          <li key={p.id}>
            <span>{p.name}</span>
            {onRemovePerson && (
              <button
                type="button"
                className="ay-btn ghost sm"
                onClick={() => void onRemovePerson(p.id)}
              >
                {t('removePerson')}
              </button>
            )}
          </li>
        ))}
        {onAddPerson &&
          peopleToAdd(orgPeople, people).map((p) => (
            <li key={p.id} className="muted">
              <span>{p.name}</span>
              <button
                type="button"
                className="ay-btn sm"
                onClick={() => void onAddPerson(p.id)}
              >
                {t('addPerson')}
              </button>
            </li>
          ))}
      </ul>
      <h3 className="ay-panel-sec">{t('channelAgents')}</h3>
      <ul className="ay-list">
        {memberAgents.map((a) => (
          <li key={a.id}>
            <span>
              {a.name} <small>@{a.handle}</small>
            </span>
            <button
              type="button"
              className="ay-btn ghost sm"
              onClick={() => void onRemoveAgent(a.id)}
            >
              {t('removeAgent')}
            </button>
          </li>
        ))}
        {outside.map((a) => (
          <li key={a.id} className="muted">
            <span>
              {a.name} <small>@{a.handle}</small>
            </span>
            <button
              type="button"
              className="ay-btn sm"
              onClick={() => void onAddAgent(a.id)}
            >
              {t('addAgent')}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
