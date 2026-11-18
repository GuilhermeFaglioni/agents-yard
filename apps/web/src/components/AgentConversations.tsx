import { AgentAvatar } from '@agents-yard/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent, ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { relativeTime } from '../chat/dm';
import type { Realtime } from '../chat/realtime';
import type { AgentDmDTO, AgentDTO } from '../chat/types';
import { useChannel } from '../chat/useChannel';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { MessageList } from './MessageList';
import { PersonAvatar } from './PersonAvatar';

export const agentDmsKey = (orgId: string, agentId: string) =>
  ['agentDms', orgId, agentId] as const;

function Who({
  who,
  size,
  agents,
}: {
  who: AgentDmDTO['with'];
  size: number;
  agents: ChannelAgent[];
}) {
  const avatar =
    who.kind === 'agent'
      ? (who.avatar ?? agents.find((a) => a.id === who.id)?.avatar ?? null)
      : null;
  return who.kind === 'agent' ? (
    <AgentAvatar
      config={avatarConfig(avatar)}
      seed={who.id}
      state="idle"
      size={size}
      label={who.name}
    />
  ) : (
    <PersonAvatar id={who.id} name={who.name} small />
  );
}

/** Conversa entre agentes aberta no painel: somente leitura, sem composer (README "Mensagens diretas"). */
function ReadOnlyConversation({
  api,
  realtime,
  orgId,
  agent,
  dm,
  agents,
  onBack,
  onOpenTask,
  onOpenChannel,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  agent: AgentDTO;
  dm: AgentDmDTO;
  agents: ChannelAgent[];
  onBack: () => void;
  onOpenTask: (taskId: string) => void;
  onOpenChannel: (channelId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { state, loadStatus, refresh, loadOlder } = useChannel({
    api,
    realtime,
    orgId,
    channelId: dm.channelId,
    author: { kind: 'system' },
  });
  const lang = i18n.language === 'en-US' ? 'en-US' : 'pt-BR';
  const noop = () => {};
  return (
    <div className="ay-ro-conv">
      <button type="button" className="ay-back" onClick={onBack}>
        {t('dmBack')}
      </button>
      <div className="ay-ro-head">
        <h3>{`${agent.name} ↔ ${dm.with.name}`}</h3>
        <Tag tone="info">{t('dmAgentConvBadge')}</Tag>
      </div>
      <div className="ay-ro">
        {loadStatus === 'loading' ? (
          <div className="ay-skel-lines" aria-busy="true">
            <Skeleton width="60%" />
            <Skeleton width="80%" />
          </div>
        ) : loadStatus === 'error' ? (
          <p className="ay-error" role="alert">
            {t('dmConvLoadError')}{' '}
            <Button size="sm" onClick={refresh}>
              {t('retry')}
            </Button>
          </p>
        ) : (
          <MessageList
            readOnly
            state={state}
            agents={agents}
            lang={lang}
            onRetry={noop}
            onNearTop={loadOlder}
            onDecide={noop}
            onAnswer={noop}
            onSelectTask={onOpenTask}
            onOpenTask={onOpenTask}
            onOpenChannel={onOpenChannel}
          />
        )}
      </div>
      <div className="ay-rofoot">{t('dmReadOnlyFoot')}</div>
    </div>
  );
}

/** Aba "Conversas" do painel do agente: as DMs dele com outros agentes; clicar abre a conversa no próprio painel. */
export function AgentConversations({
  api,
  realtime,
  orgId,
  agent,
  agents = [],
  initialOpen = null,
  onOpenTask,
  onOpenChannel,
}: {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  agent: AgentDTO;
  /** Agentes da organização: avatar do outro agente e autoria das mensagens. */
  agents?: ChannelAgent[];
  /** Conversa já aberta (ex.: vinda do link "Enviou DM para @x"). */
  initialOpen?: string | null;
  onOpenTask: (taskId: string) => void;
  onOpenChannel: (channelId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<string | null>(initialOpen);
  const dms = useQuery({
    queryKey: agentDmsKey(orgId, agent.id),
    queryFn: () => api.agentDms(orgId, agent.id),
  });
  const current = dms.data?.find((d) => d.channelId === open);
  if (current)
    return (
      <ReadOnlyConversation
        api={api}
        realtime={realtime}
        orgId={orgId}
        agent={agent}
        dm={current}
        agents={agents}
        onBack={() => setOpen(null)}
        onOpenTask={onOpenTask}
        onOpenChannel={onOpenChannel}
      />
    );
  return (
    <div>
      <div className="ay-k">{t('dmConvTitle', { name: agent.name })}</div>
      {dms.isPending ? (
        <div className="ay-skel-lines" aria-busy="true">
          <Skeleton width="70%" />
          <Skeleton width="50%" />
        </div>
      ) : dms.isError ? (
        <p className="ay-error" role="alert">
          {t('dmConvLoadError')}
        </p>
      ) : dms.data.length === 0 ? (
        <p className="ay-panel-hint">{t('dmConvEmpty')}</p>
      ) : (
        dms.data.map((d) => (
          <button
            type="button"
            key={d.channelId}
            className="ay-mbr ay-conv-it"
            onClick={() => setOpen(d.channelId)}
          >
            <span className="ay-pair">
              <AgentAvatar
                config={avatarConfig(agent.avatar)}
                seed={agent.id}
                state="idle"
                size={26}
                label={agent.name}
              />
              <Who who={d.with} size={26} agents={agents} />
            </span>
            <span className="grow">
              <b>{`${agent.name} ↔ ${d.with.name}`}</b>
              <small>
                {t('dmConvMsgs', { count: d.messageCount })}
                {d.lastAt ? ` · ${relativeTime(d.lastAt, i18n.language)}` : ''}
              </small>
            </span>
            <Tag>{t('dmReadOnly')}</Tag>
          </button>
        ))
      )}
      <p className="ay-panel-hint">{t('dmConvHint')}</p>
    </div>
  );
}
