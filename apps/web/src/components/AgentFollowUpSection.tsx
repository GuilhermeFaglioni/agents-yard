import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { AgentDTO } from '../chat/types';
import { DEFAULT_FOLLOW_UP_INTERVAL } from '../tasks/followUp';
import { applyTeamEvent } from '../team/teamCache';
import { useToast } from '../ui/Toast';
import { FollowUpPicker, type FollowUpValue } from './FollowUpPicker';

const savedOf = (agent: AgentDTO): FollowUpValue => ({
  mode: agent.defaultFollowUp ?? 'live',
  interval: agent.defaultFollowUpInterval ?? DEFAULT_FOLLOW_UP_INTERVAL,
});

/** "Acompanhamento padrão" no Perfil do agente (R12): o dono escolhe; cada troca salva na hora. */
export function AgentFollowUpSection({
  api,
  orgId,
  agent,
  isOwner,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [value, setValue] = useState<FollowUpValue>(() => savedOf(agent));
  // o servidor (ou outra aba) pode mudar o padrão
  // biome-ignore lint/correctness/useExhaustiveDependencies: só reage aos campos do padrão
  useEffect(() => {
    setValue(savedOf(agent));
  }, [agent.defaultFollowUp, agent.defaultFollowUpInterval]);
  const change = async (next: FollowUpValue) => {
    if (!isOwner || next.mode === 'default') return;
    const before = value;
    setValue(next);
    try {
      const saved = await api.updateAgent(orgId, agent.id, {
        defaultFollowUp: next.mode,
        defaultFollowUpInterval: next.interval,
      });
      applyTeamEvent(qc, orgId, { type: 'agent.updated', agent: saved });
      toast.push({ tone: 'ok', text: t('followUpSaved') });
    } catch {
      setValue(before);
      toast.push({ tone: 'bad', text: t('followUpSaveFailed') });
    }
  };
  return (
    <section className="ay-fusec">
      <div className="ay-k">{t('followUpAgentTitle')}</div>
      <FollowUpPicker
        label={t('followUpAgentLabel')}
        value={value}
        disabled={!isOwner}
        onChange={(v) => void change(v)}
      />
      <p className="ay-panel-hint">
        {t(isOwner ? 'followUpAgentHint' : 'followUpOwnerOnly')}
      </p>
    </section>
  );
}
