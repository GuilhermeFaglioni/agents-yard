import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  MessageCircle,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import {
  conversationName,
  formatPhone,
  formatWhen,
  previewLabel,
  whatsappKeys,
} from './model';
import type {
  WhatsappApi,
  WhatsappConnectDTO,
  WhatsappConversationDTO,
  WhatsappMessageDTO,
} from './types';

const route = getRouteApi('/app/whatsapp');

export function WhatsappPage() {
  const { api, me } = route.useRouteContext();
  return <WhatsappView api={api.whatsapp} orgId={me.orgs[0]?.id ?? ''} />;
}

/** WhatsApp · fatia 1 (GUI-50): parear o número e ler as conversas que chegam. */
export function WhatsappView({
  api,
  orgId,
}: {
  api: WhatsappApi | undefined;
  orgId: string;
}) {
  const { t } = useTranslation();
  const [pairing, setPairing] = useState<WhatsappConnectDTO | null>(null);
  const status = useQuery({
    queryKey: whatsappKeys.status(orgId),
    queryFn: () => (api as WhatsappApi).status(orgId),
    enabled: Boolean(api && orgId),
    // Enquanto o QR está na tela, confere o pareamento a cada 3 s.
    refetchInterval: (query) =>
      query.state.data?.state === 'connecting' || pairing ? 3000 : false,
  });
  const state = api ? status.data?.state : 'unconfigured';

  useEffect(() => {
    if (state === 'connected') setPairing(null);
  }, [state]);

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span className="hash" aria-hidden="true">
            <MessageCircle size={16} aria-hidden="true" />
          </span>{' '}
          {t('whatsappTitle')}
        </h2>
        {state === 'connected' && api && (
          <LogoutButton api={api} orgId={orgId} />
        )}
      </header>
      {!state ? (
        <div className="ay-scroll">
          <div className="wa-page">
            {status.isError ? (
              <div className="ay-banner danger" role="alert">
                {t('whatsappLoadFailed')}
              </div>
            ) : (
              <Skeleton className="wa-skel" />
            )}
          </div>
        </div>
      ) : state === 'unconfigured' ? (
        <div className="ay-scroll">
          <div className="ay-state">
            <div className="big" aria-hidden="true">
              <MessageCircle size={30} aria-hidden="true" />
            </div>
            <h3>{t('whatsappUnconfiguredTitle')}</h3>
            <p>{t('whatsappUnconfiguredBody')}</p>
          </div>
        </div>
      ) : state === 'connected' && api ? (
        <Conversations
          api={api}
          orgId={orgId}
          label={t('whatsappConnectedAs', {
            name:
              status.data?.profileName ||
              formatPhone(status.data?.phoneJid ?? null),
          })}
        />
      ) : (
        api && (
          <Pairing
            api={api}
            orgId={orgId}
            pairing={pairing}
            onPairing={setPairing}
          />
        )
      )}
    </>
  );
}

function LogoutButton({ api, orgId }: { api: WhatsappApi; orgId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api.logout(orgId),
    onSettled: () =>
      qc.invalidateQueries({ queryKey: whatsappKeys.all(orgId) }),
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      loading={logout.isPending}
      onClick={() => logout.mutate()}
    >
      {t('whatsappLogout')}
    </Button>
  );
}

function Pairing({
  api,
  orgId,
  pairing,
  onPairing,
}: {
  api: WhatsappApi;
  orgId: string;
  pairing: WhatsappConnectDTO | null;
  onPairing: (value: WhatsappConnectDTO | null) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const connect = useMutation({
    mutationFn: () => api.connect(orgId),
    onSuccess: (value) => {
      onPairing(value.connected ? null : value);
      void qc.invalidateQueries({ queryKey: whatsappKeys.status(orgId) });
    },
  });
  const waiting = pairing && !pairing.connected ? pairing : null;
  return (
    <div className="ay-scroll">
      <div className="wa-page wa-pair">
        <h3>{t('whatsappPairTitle')}</h3>
        <p className="wa-lead">{t('whatsappPairLead')}</p>
        <ul className="wa-safe">
          <li>{t('whatsappSafeNoReply')}</li>
          <li>{t('whatsappSafeApproval')}</li>
          <li>{t('whatsappSafeLocal')}</li>
        </ul>
        {connect.isError && (
          <div className="ay-banner danger" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />{' '}
            {t('whatsappConnectFailed')}
          </div>
        )}
        {waiting ? (
          <div className="wa-qr">
            {waiting.qr && (
              <img
                src={waiting.qr}
                alt={t('whatsappQrAlt')}
                width={240}
                height={240}
              />
            )}
            <ol className="wa-steps">
              <li>{t('whatsappStep1')}</li>
              <li>{t('whatsappStep2')}</li>
              <li>{t('whatsappStep3')}</li>
            </ol>
            {waiting.pairingCode && (
              <p className="wa-code">
                {t('whatsappPairingCode')} <code>{waiting.pairingCode}</code>
              </p>
            )}
            <Button
              size="sm"
              loading={connect.isPending}
              onClick={() => connect.mutate()}
            >
              {t('whatsappNewQr')}
            </Button>
          </div>
        ) : (
          <Button
            variant="primary"
            loading={connect.isPending}
            onClick={() => connect.mutate()}
          >
            {t('whatsappConnect')}
          </Button>
        )}
      </div>
    </div>
  );
}

function Conversations({
  api,
  orgId,
  label,
}: {
  api: WhatsappApi;
  orgId: string;
  label: string;
}) {
  const { t, i18n } = useTranslation();
  const [selected, setSelected] = useState<string | null>(null);
  const list = useQuery({
    queryKey: whatsappKeys.conversations(orgId),
    queryFn: () => api.conversations(orgId),
  });
  const conversations = list.data ?? [];
  return (
    <div className="wa-layout" data-view={selected ? 'thread' : 'list'}>
      <aside className="wa-list">
        <p className="wa-me">{label}</p>
        {list.isPending ? (
          <Skeleton className="wa-skel" />
        ) : conversations.length === 0 ? (
          <div className="ay-state">
            <h3>{t('whatsappEmptyTitle')}</h3>
            <p>{t('whatsappEmptyBody')}</p>
          </div>
        ) : (
          <ul aria-label={t('whatsappConversations')}>
            {conversations.map((conversation) => (
              <li key={conversation.id}>
                <ConversationRow
                  conversation={conversation}
                  active={conversation.id === selected}
                  lang={i18n.language}
                  onOpen={() => setSelected(conversation.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </aside>
      <section className="wa-thread">
        {selected ? (
          <Thread
            api={api}
            orgId={orgId}
            conversationId={selected}
            onBack={() => setSelected(null)}
          />
        ) : (
          <div className="ay-state wa-pick">
            <p>{t('whatsappPick')}</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ConversationRow({
  conversation,
  active,
  lang,
  onOpen,
}: {
  conversation: WhatsappConversationDTO;
  active: boolean;
  lang: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="wa-row"
      aria-current={active || undefined}
      onClick={onOpen}
    >
      <span className="wa-row-top">
        <span className="wa-name">{conversationName(conversation)}</span>
        {conversation.isGroup && <Tag tone="info">{t('whatsappGroup')}</Tag>}
        <time
          className="wa-when"
          dateTime={conversation.lastMessageAt ?? undefined}
        >
          {formatWhen(conversation.lastMessageAt, lang)}
        </time>
      </span>
      <span className="wa-row-bottom">
        <span className="wa-preview">
          {previewLabel(conversation.lastMessagePreview, t)}
        </span>
        {conversation.unreadCount > 0 && (
          <span
            className="wa-unread"
            role="img"
            aria-label={t('whatsappUnread', {
              count: conversation.unreadCount,
            })}
          >
            {conversation.unreadCount}
          </span>
        )}
      </span>
    </button>
  );
}

function Thread({
  api,
  orgId,
  conversationId,
  onBack,
}: {
  api: WhatsappApi;
  orgId: string;
  conversationId: string;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const thread = useQuery({
    queryKey: whatsappKeys.messages(orgId, conversationId),
    queryFn: () => api.messages(orgId, conversationId),
  });
  const { mutate: markRead } = useMutation({
    mutationFn: () => api.markRead(orgId, conversationId),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: whatsappKeys.conversations(orgId) }),
  });
  useEffect(() => {
    markRead();
  }, [markRead]);
  const conversation = thread.data?.conversation;
  return (
    <>
      <div className="wa-thread-head">
        <Button
          size="sm"
          variant="ghost"
          className="wa-back"
          aria-label={t('whatsappBack')}
          onClick={onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </Button>
        <h3>{conversation ? conversationName(conversation) : ''}</h3>
      </div>
      <div className="wa-messages">
        {thread.isPending ? (
          <Skeleton className="wa-skel" />
        ) : thread.isError ? (
          <div className="ay-banner danger" role="alert">
            {t('whatsappLoadFailed')}
          </div>
        ) : (
          <ol aria-label={t('whatsappHistory')}>
            {thread.data.messages.map((m) => (
              <MessageBubble
                key={m.id}
                message={m}
                group={conversation?.isGroup ?? false}
                lang={i18n.language}
              />
            ))}
          </ol>
        )}
      </div>
      <p className="wa-readonly">{t('whatsappReadOnly')}</p>
    </>
  );
}

const STATUS_ICON = {
  pending: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
  failed: TriangleAlert,
} as const;

function MessageBubble({
  message,
  group,
  lang,
}: {
  message: WhatsappMessageDTO;
  group: boolean;
  lang: string;
}) {
  const { t } = useTranslation();
  const Icon = message.status ? STATUS_ICON[message.status] : null;
  const body = message.deletedAt
    ? null
    : message.body ||
      (message.kind !== 'text' ? t(`whatsappKind_${message.kind}`) : '');
  return (
    <li className={`wa-msg ${message.fromMe ? 'me' : 'them'}`}>
      {group && !message.fromMe && message.senderName && (
        <span className="wa-sender">{message.senderName}</span>
      )}
      {message.deletedAt ? (
        <em className="wa-deleted">{t('whatsappDeleted')}</em>
      ) : (
        <span className={message.body ? 'wa-body' : 'wa-body wa-kind'}>
          {body}
        </span>
      )}
      <span className="wa-meta">
        {message.editedAt && !message.deletedAt && (
          <span>{t('whatsappEdited')}</span>
        )}
        <time dateTime={message.sentAt}>
          {formatWhen(message.sentAt, lang)}
        </time>
        {Icon && message.status && (
          <span
            role="img"
            className={`wa-status ${message.status}`}
            aria-label={t(`whatsappStatus_${message.status}`)}
          >
            <Icon size={14} aria-hidden="true" />
          </span>
        )}
      </span>
    </li>
  );
}
