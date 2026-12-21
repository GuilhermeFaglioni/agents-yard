import { AgentAvatar } from '@agents-yard/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { conversationView } from './model';
import type { ConversationDTO } from './types';

/**
 * Bloco da conversa entre agentes no canal (passo 12 · 25). `banner` é a versão enxuta
 * do topo, usada quando a mensagem de abertura não está carregada.
 */
export function ConversationCard({
  conversation: c,
  agents,
  onStop,
  banner = false,
}: {
  conversation: ConversationDTO;
  agents: ChannelAgent[];
  onStop: (id: string) => Promise<unknown>;
  banner?: boolean;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const v = conversationView(c);
  const stop = async () => {
    setPending(true);
    try {
      await onStop(c.id);
    } finally {
      setPending(false);
    }
  };
  return (
    <section
      className={`ay-card ay-conv${banner ? ' banner' : ''}${v.active ? ' active' : ''}`}
      aria-label={t('convRegion', { topic: c.topic })}
      data-testid="conversation-card"
    >
      <div className="ay-conv-hd">
        <strong className="ay-conv-topic">{c.topic}</strong>
        <Tag tone={v.tone}>{t(v.statusKey)}</Tag>
      </div>
      {c.objective && !banner && (
        <p className="ay-conv-obj">
          {t('convObjective', { objective: c.objective })}
        </p>
      )}
      <ul className="ay-conv-people" aria-label={t('convParticipants')}>
        {c.participants.map((p) => {
          const known = agents.find((a) => a.id === p.agentId);
          return (
            <li key={p.agentId} className="ay-conv-person">
              <AgentAvatar
                config={avatarConfig(known?.avatar)}
                seed={p.agentId}
                state="idle"
                size={20}
                label={p.name}
              />
              <span>@{p.handle}</span>
            </li>
          );
        })}
      </ul>
      <div className="ay-conv-ft">
        <span className="ay-conv-meta">
          {t('convRound', { round: v.round, max: v.maxRounds })}
          {v.next && ` · ${t('convNext', { handle: v.next.handle })}`}
          {v.reasonKey && ` · ${t(v.reasonKey)}`}
        </span>
        {v.active && (
          <Button
            size="sm"
            variant="secondary"
            loading={pending}
            aria-label={t('convStopOf', { topic: c.topic })}
            onClick={stop}
          >
            {t('convStop')}
          </Button>
        )}
      </div>
    </section>
  );
}
