import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useChannel } from '../chat/useChannel';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/MessageList';

const route = getRouteApi('/app/channels/$channelId');

export function ChannelPage() {
  const { t, i18n } = useTranslation();
  const { channelId } = route.useParams();
  const { api, realtime } = route.useRouteContext();
  const { me, session } = route.useRouteContext();
  const org = me.orgs[0];
  const orgId = org?.id ?? '';
  const channels = useQuery({
    queryKey: ['channels', orgId],
    queryFn: () => api.channels(orgId),
  });
  const members = useQuery({
    queryKey: ['members', orgId, channelId],
    queryFn: () => api.members(orgId, channelId),
  });
  const { state, send, retry, loadOlder, decideApproval, answerQuestion } =
    useChannel({
      api,
      realtime,
      orgId,
      channelId,
      author: { kind: 'member', id: session.user.id, name: session.user.name },
    });
  const name = channels.data?.find((c) => c.id === channelId)?.name ?? '';
  const agents = members.data?.agents ?? [];
  const lang = i18n.language === 'en-US' ? 'en-US' : 'pt-BR';

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span aria-hidden="true">#</span> {name}
        </h2>
        {members.data && (
          <span className="meta">
            {t('members', {
              members: members.data.members.length,
              agents: agents.length,
            })}
          </span>
        )}
      </header>
      <MessageList
        key={`messages-${channelId}`}
        state={state}
        agents={agents}
        lang={lang}
        onRetry={retry}
        onNearTop={loadOlder}
        onDecide={decideApproval}
        onAnswer={answerQuestion}
      />
      <Composer
        key={`composer-${channelId}`}
        channelId={channelId}
        agents={agents}
        onSend={send}
      />
    </>
  );
}
