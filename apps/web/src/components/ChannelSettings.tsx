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
import { Button } from '../ui/Button';
import { Switch } from '../ui/Switch';

/** Aba "Configurar" do painel do canal (§7): tópico, membros, chefe e "Agentes respondem sempre". */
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
  onDelete,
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
  /** Só o dono vê a exclusão; o pai confirma e navega para fora do canal. */
  onDelete?: (() => Promise<unknown>) | undefined;
}) {
  const { t } = useTranslation();
  // null = não editado: o campo acompanha o valor externo (troca de canal, channel.updated)
  const [draft, setDraft] = useState<string | null>(null);
  const topic = draft ?? channel.topic;
  const memberIds = memberAgents.map((a) => a.id);
  const chiefs = chiefOptions(allAgents, memberIds);
  const outside = allAgents.filter((a) => !memberIds.includes(a.id));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const deletable =
    Boolean(onDelete) && channel.kind === 'channel' && channel.name !== 'geral';

  return (
    <div className="ay-settings">
      <div className="ay-k">{t('channelSettingsTitle')}</div>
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
      <div className="ay-field-row">
        <span id="ay-always-label">
          {t('alwaysReply')}
          <small>{t('alwaysReplyHint')}</small>
        </span>
        <Switch
          checked={channel.agentsAlwaysReply}
          labelledBy="ay-always-label"
          onChange={() =>
            void onPatch(alwaysReplyPatch(channel.agentsAlwaysReply))
          }
        />
      </div>
      <div className="ay-k">{t('channelPeople')}</div>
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
      <div className="ay-k">{t('channelAgents')}</div>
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
      {deletable && onDelete && (
        <div className="ay-danger-zone">
          <b>{t('channelDeleteTitle')}</b>
          <p>{t('channelDeleteHint')}</p>
          {confirmingDelete ? (
            <div className="ay-danger-confirm">
              <p>{t('channelDeleteConfirm', { name: channel.name })}</p>
              <Button variant="danger" onClick={() => void onDelete()}>
                {t('channelDeleteYes')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setConfirmingDelete(false)}
              >
                {t('channelDeleteNo')}
              </Button>
            </div>
          ) : (
            <Button variant="danger" onClick={() => setConfirmingDelete(true)}>
              {t('channelDelete')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
