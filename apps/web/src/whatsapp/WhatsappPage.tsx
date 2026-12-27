import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCheck,
  Clock,
  FileText,
  MessageCircle,
  Mic,
  Paperclip,
  Search,
  SendHorizontal,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import {
  conversationName,
  fileToBase64,
  formatBytes,
  formatPhone,
  formatWhen,
  previewLabel,
  scheduleToIso,
  WHATSAPP_UPLOAD_ACCEPT,
  WHATSAPP_UPLOAD_MAX,
  whatsappKeys,
} from './model';
import type {
  WhatsappAgentAccess,
  WhatsappApi,
  WhatsappConnectDTO,
  WhatsappConversationDTO,
  WhatsappConversationPatch,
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
  // GUI-55: o push e o "Meu dia" abrem direto a conversa (`?c=`).
  const [selected, setSelected] = useState<string | null>(() =>
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('c'),
  );
  const list = useQuery({
    queryKey: whatsappKeys.conversations(orgId),
    queryFn: () => api.conversations(orgId),
  });
  const conversations = list.data ?? [];
  const [query, setQuery] = useState('');
  const term = useDebounced(query.trim(), 300);
  const search = useQuery({
    queryKey: whatsappKeys.search(orgId, term),
    queryFn: () => api.search(orgId, term),
    enabled: term.length >= 2,
  });
  return (
    <div className="wa-layout" data-view={selected ? 'thread' : 'list'}>
      <aside className="wa-list">
        <p className="wa-me">{label}</p>
        <DigestHour api={api} orgId={orgId} />
        <label className="wa-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('whatsappSearch')}
            placeholder={t('whatsappSearchPlaceholder')}
            value={query}
            maxLength={200}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {term.length >= 2 ? (
          search.isPending ? (
            <Skeleton className="wa-skel" />
          ) : search.isError ? (
            <div className="ay-banner danger" role="alert">
              {t('whatsappLoadFailed')}
            </div>
          ) : (search.data ?? []).length === 0 ? (
            <p className="wa-search-empty">
              {t('whatsappSearchEmpty', { query: term })}
            </p>
          ) : (
            <ul className="wa-results" aria-label={t('whatsappSearchResults')}>
              {(search.data ?? []).map((hit) => (
                <li key={hit.messageId}>
                  <button
                    type="button"
                    className="wa-result"
                    aria-current={
                      hit.conversationId === selected ? 'true' : undefined
                    }
                    onClick={() => setSelected(hit.conversationId)}
                  >
                    <span className="wa-result-head">
                      <strong>{hit.conversationTitle}</strong>
                      <time dateTime={hit.sentAt}>
                        {formatWhen(hit.sentAt, i18n.language)}
                      </time>
                    </span>
                    <span className="wa-result-snippet">
                      {hit.fromTranscript && (
                        <Tag tone="info">
                          <Mic size={12} aria-hidden="true" />{' '}
                          {t('whatsappFromVoice')}
                        </Tag>
                      )}{' '}
                      {hit.snippet}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : list.isPending ? (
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
        {conversation && (
          <OwnerControls api={api} orgId={orgId} conversation={conversation} />
        )}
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
                mediaUrl={api.mediaUrl(orgId, m.id)}
                group={conversation?.isGroup ?? false}
                lang={i18n.language}
              />
            ))}
          </ol>
        )}
      </div>
      <Outbox api={api} orgId={orgId} conversationId={conversationId} />
      <Composer api={api} orgId={orgId} conversationId={conversationId} />
    </>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** GUI-55 (R8): hora em que o resumo do dia aparece no "Meu dia". */
function DigestHour({ api, orgId }: { api: WhatsappApi; orgId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digest = useQuery({
    queryKey: whatsappKeys.digest(orgId),
    queryFn: () => api.digest(orgId),
  });
  const save = useMutation({
    mutationFn: (hour: number) => api.setDigestHour(orgId, hour),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: whatsappKeys.digest(orgId) }),
  });
  if (!digest.data) return null;
  return (
    <label className="wa-digest-hour">
      <span>{t('whatsappDigestHour')}</span>
      <select
        value={digest.data.digestHour}
        disabled={save.isPending}
        onChange={(e) => save.mutate(Number(e.target.value))}
      >
        {HOURS.map((hour) => (
          <option key={hour} value={hour}>
            {`${String(hour).padStart(2, '0')}:00`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** GUI-54 (R7, R12): quem responde a conversa e até onde os agentes chegam. */
function OwnerControls({
  api,
  orgId,
  conversation,
}: {
  api: WhatsappApi;
  orgId: string;
  conversation: WhatsappConversationDTO;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const agents = useQuery({
    queryKey: whatsappKeys.agents(orgId),
    queryFn: () => api.agents(orgId),
    staleTime: 60_000,
  });
  const update = useMutation({
    mutationFn: (patch: WhatsappConversationPatch) =>
      api.updateConversation(orgId, conversation.id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({
        queryKey: whatsappKeys.conversations(orgId),
      });
      void qc.invalidateQueries({
        queryKey: whatsappKeys.messages(orgId, conversation.id),
      });
      void qc.invalidateQueries({
        queryKey: whatsappKeys.outbox(orgId, conversation.id),
      });
    },
  });
  const owner =
    conversation.ownerKind === 'agent' && conversation.ownerAgentId
      ? `agent:${conversation.ownerAgentId}`
      : conversation.ownerKind;
  const agentName = agents.data?.find(
    (a) => a.id === conversation.ownerAgentId,
  )?.name;
  return (
    <div className="wa-owner">
      <label>
        <span>{t('whatsappOwner')}</span>
        <select
          value={owner}
          disabled={update.isPending}
          onChange={(e) => {
            const value = e.target.value;
            update.mutate(
              value.startsWith('agent:')
                ? { ownerKind: 'agent', ownerAgentId: value.slice(6) }
                : { ownerKind: value as 'none' | 'me' },
            );
          }}
        >
          <option value="none">{t('whatsappOwnerNone')}</option>
          <option value="me">{t('whatsappOwnerMe')}</option>
          {(agents.data ?? []).map((a) => (
            <option key={a.id} value={`agent:${a.id}`}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{t('whatsappAccess')}</span>
        <select
          value={conversation.agentAccess}
          disabled={update.isPending || conversation.isPrivate}
          onChange={(e) =>
            update.mutate({
              agentAccess: e.target.value as WhatsappAgentAccess,
            })
          }
        >
          <option value="none" disabled={conversation.ownerKind === 'agent'}>
            {t('whatsappAccessNone')}
          </option>
          <option value="approval">{t('whatsappAccessApproval')}</option>
          <option value="auto" disabled={conversation.isGroup}>
            {t('whatsappAccessAuto')}
          </option>
        </select>
      </label>
      <label className="wa-private">
        <input
          type="checkbox"
          checked={conversation.isPrivate}
          disabled={update.isPending}
          onChange={(e) => update.mutate({ isPrivate: e.target.checked })}
        />
        <span>{t('whatsappPrivate')}</span>
      </label>
      {conversation.ownerKind === 'agent' ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={update.isPending}
          onClick={() => update.mutate({ ownerKind: 'me' })}
        >
          {t('whatsappTakeOver')}
        </Button>
      ) : null}
      {conversation.ownerKind === 'agent' && agentName && (
        <Tag tone="info">{t('whatsappAgentAnswers', { name: agentName })}</Tag>
      )}
      {update.isError && (
        <span className="wa-error" role="alert">
          {t('whatsappSaveFailed')}
        </span>
      )}
    </div>
  );
}

/** GUI-54 (R12): envios agendados, aguardando aprovação ou que falharam. */
function Outbox({
  api,
  orgId,
  conversationId,
}: {
  api: WhatsappApi;
  orgId: string;
  conversationId: string;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const outbox = useQuery({
    queryKey: whatsappKeys.outbox(orgId, conversationId),
    queryFn: () => api.outbox(orgId, conversationId),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelOutbox(orgId, id),
    onSuccess: () =>
      qc.invalidateQueries({
        queryKey: whatsappKeys.outbox(orgId, conversationId),
      }),
  });
  const rows = (outbox.data ?? []).filter((row) => row.status !== 'sending');
  if (outbox.isError)
    return (
      <p className="wa-outbox wa-error" role="alert">
        {t('whatsappOutboxFailed')}{' '}
        <Button size="sm" variant="ghost" onClick={() => void outbox.refetch()}>
          {t('retry')}
        </Button>
      </p>
    );
  if (!rows.length) return null;
  return (
    <ul className="wa-outbox" aria-label={t('whatsappOutbox')}>
      {rows.map((row) => (
        <li key={row.id} data-status={row.status}>
          <span className="wa-outbox-state">
            {row.status === 'scheduled'
              ? t('whatsappScheduledFor', {
                  when: new Intl.DateTimeFormat(i18n.language, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  }).format(new Date(row.scheduledAt)),
                })
              : t(`whatsappOutbox_${row.status}`)}
            {row.origin === 'agent' && ` · ${t('whatsappByAgent')}`}
          </span>
          <span className="wa-outbox-body">
            {row.media && (
              <>
                <Paperclip size={14} aria-hidden="true" /> {row.media.fileName}
                {row.body ? ' · ' : ''}
              </>
            )}
            {row.body}
          </span>
          {row.status === 'pending_approval' && row.approvalId ? (
            <OutboxDecision
              api={api}
              orgId={orgId}
              conversationId={conversationId}
              approvalId={row.approvalId}
            />
          ) : (
            <Button
              size="sm"
              variant="ghost"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate(row.id)}
            >
              {t('whatsappCancelSend')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Passo 15 · 08 (R3): decide o envio ali mesmo; a fila troca o estado logo depois. */
function OutboxDecision({
  api,
  orgId,
  conversationId,
  approvalId,
}: {
  api: WhatsappApi;
  orgId: string;
  conversationId: string;
  approvalId: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const decide = useMutation({
    mutationFn: async (decision: 'approve' | 'deny') => {
      try {
        await api.decideApproval(orgId, approvalId, decision);
      } catch (e) {
        // 409: já decidido ou vencido; a lista relida mostra o estado certo
        if ((e as { status?: number }).status !== 409) throw e;
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({
        queryKey: whatsappKeys.outbox(orgId, conversationId),
      });
      void qc.invalidateQueries({ queryKey: ['myDay', orgId] });
    },
  });
  if (decide.isSuccess)
    return (
      <span className="wa-outbox-state" role="status">
        {t('whatsappDecided')}
      </span>
    );
  return (
    <span className="wa-outbox-actions">
      {decide.isError && (
        <span className="wa-error" role="alert">
          {t('actionFailed')}
        </span>
      )}
      <Button
        size="sm"
        variant="primary"
        disabled={decide.isPending}
        onClick={() => decide.mutate('approve')}
      >
        {t('approve')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        disabled={decide.isPending}
        onClick={() => decide.mutate('deny')}
      >
        {t('deny')}
      </Button>
    </span>
  );
}

/** GUI-54 (R12): caixa de envio, agora ou agendado. */
export function Composer({
  api,
  orgId,
  conversationId,
}: {
  api: WhatsappApi;
  orgId: string;
  conversationId: string;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');
  const [scheduling, setScheduling] = useState(false);
  // GUI-56 (R5): um arquivo por envio; o texto vira a legenda.
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const send = useMutation({
    mutationFn: async () => {
      if (file)
        return api.sendMedia(orgId, conversationId, {
          fileName: file.name,
          mime: file.type || 'application/octet-stream',
          data: await fileToBase64(file),
          ...(text.trim() ? { caption: text.trim() } : {}),
        });
      const scheduledAt = scheduling ? scheduleToIso(when) : undefined;
      return api.send(orgId, conversationId, {
        text,
        ...(scheduledAt ? { scheduledAt } : {}),
      });
    },
    onSuccess: () => {
      setText('');
      setWhen('');
      setScheduling(false);
      setFile(null);
      void qc.invalidateQueries({
        queryKey: whatsappKeys.outbox(orgId, conversationId),
      });
      void qc.invalidateQueries({
        queryKey: whatsappKeys.messages(orgId, conversationId),
      });
    },
  });
  const code = (send.error as { code?: string } | null)?.code;
  const ready = Boolean(file) || Boolean(text.trim());
  return (
    <form
      className="wa-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !send.isPending) send.mutate();
      }}
    >
      {(send.isError || fileError) && (
        <p className="wa-error" role="alert">
          {fileError ??
            (code === 'rate_limited'
              ? t('whatsappRateLimited')
              : code === 'unsupported_media'
                ? t('whatsappMediaUnsupported')
                : code === 'media_too_large'
                  ? t('whatsappAttachTooLarge')
                  : t('whatsappSendFailed'))}
        </p>
      )}
      {file && (
        <p className="wa-attachment">
          <Paperclip size={14} aria-hidden="true" />
          <span>{file.name}</span>
          <span className="wa-attachment-size">
            {formatBytes(file.size, i18n.language)}
          </span>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('whatsappAttachRemove')}
            onClick={() => setFile(null)}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </p>
      )}
      {scheduling && (
        <label className="wa-schedule">
          <span>{t('whatsappScheduleAt')}</span>
          <input
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        </label>
      )}
      <div className="wa-composer-row">
        <textarea
          aria-label={t('whatsappMessage')}
          placeholder={
            file
              ? t('whatsappCaptionPlaceholder')
              : t('whatsappMessagePlaceholder')
          }
          value={text}
          rows={1}
          maxLength={4096}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (ready && !send.isPending) send.mutate();
            }
          }}
        />
        <input
          ref={picker}
          type="file"
          hidden
          accept={WHATSAPP_UPLOAD_ACCEPT}
          data-testid="wa-file"
          onChange={(e) => {
            const chosen = e.target.files?.[0] ?? null;
            e.target.value = '';
            if (!chosen) return;
            if (chosen.size > WHATSAPP_UPLOAD_MAX) {
              setFileError(t('whatsappAttachTooLarge'));
              return;
            }
            setFileError(null);
            setScheduling(false);
            setFile(chosen);
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('whatsappAttach')}
          onClick={() => picker.current?.click()}
        >
          <Paperclip size={16} aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={Boolean(file)}
          aria-label={t('whatsappSchedule')}
          aria-pressed={scheduling}
          onClick={() => setScheduling((v) => !v)}
        >
          <CalendarClock size={16} aria-hidden="true" />
        </Button>
        <Button size="sm" type="submit" disabled={!ready || send.isPending}>
          <SendHorizontal size={16} aria-hidden="true" />
          {scheduling && !file && scheduleToIso(when)
            ? t('whatsappScheduleSend')
            : t('whatsappSend')}
        </Button>
      </div>
    </form>
  );
}

const STATUS_ICON = {
  pending: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
  failed: TriangleAlert,
} as const;

export function MessageBubble({
  message,
  mediaUrl,
  group,
  lang,
}: {
  message: WhatsappMessageDTO;
  mediaUrl?: string;
  group: boolean;
  lang: string;
}) {
  const { t } = useTranslation();
  const Icon = message.status ? STATUS_ICON[message.status] : null;
  const stored =
    message.media?.status === 'stored' && mediaUrl && !message.deletedAt;
  const showsItself =
    stored && ['image', 'video', 'audio', 'document'].includes(message.kind);
  // O webhook põe o nome do documento no corpo; o cartão do arquivo já mostra.
  const caption =
    message.kind === 'document' &&
    showsItself &&
    message.body === message.media?.fileName
      ? ''
      : message.body;
  const body = message.deletedAt
    ? null
    : caption ||
      (message.kind !== 'text' && !showsItself
        ? t(`whatsappKind_${message.kind}`)
        : '');
  return (
    <li className={`wa-msg ${message.fromMe ? 'me' : 'them'}`}>
      {group && !message.fromMe && message.senderName && (
        <span className="wa-sender">{message.senderName}</span>
      )}
      {!message.deletedAt && message.media && (
        <MediaBlock
          message={message}
          url={stored ? mediaUrl : undefined}
          lang={lang}
        />
      )}
      {message.deletedAt ? (
        <em className="wa-deleted">{t('whatsappDeleted')}</em>
      ) : (
        body && (
          <span className={caption ? 'wa-body' : 'wa-body wa-kind'}>
            {body}
          </span>
        )
      )}
      {!message.deletedAt && message.kind === 'audio' && (
        <Transcript message={message} />
      )}
      {!message.fromMe && message.attention && message.attention.length > 0 && (
        <span className="wa-attention">
          {message.attention.map((reason) => (
            <Tag key={reason} tone="warn">
              {t(`whatsappAttention_${reason}`)}
            </Tag>
          ))}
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

/** GUI-56 (R2): a foto, o player do áudio ou do vídeo, ou o documento para baixar. */
function MediaBlock({
  message,
  url,
  lang,
}: {
  message: WhatsappMessageDTO;
  url: string | undefined;
  lang: string;
}) {
  const { t } = useTranslation();
  const media = message.media;
  if (!media) return null;
  if (!url) {
    const key =
      media.status === 'pending'
        ? 'whatsappMediaPending'
        : media.status === 'too_large'
          ? 'whatsappMediaTooLarge'
          : media.status === 'failed'
            ? 'whatsappMediaFailed'
            : null;
    return key ? <span className="wa-media-note">{t(key)}</span> : null;
  }
  const name = media.fileName ?? t(`whatsappKind_${message.kind}`);
  if (message.kind === 'image')
    return (
      <a
        className="wa-media wa-image"
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={t('whatsappMediaOpen', { name })}
      >
        <img src={url} alt={message.body || name} loading="lazy" />
      </a>
    );
  if (message.kind === 'audio')
    return (
      <audio className="wa-media wa-audio" controls preload="none" src={url}>
        <track kind="captions" />
      </audio>
    );
  if (message.kind === 'video')
    return (
      <video
        className="wa-media wa-video"
        controls
        preload="metadata"
        src={url}
      >
        <track kind="captions" />
      </video>
    );
  return (
    <a
      className="wa-media wa-doc"
      href={url}
      download={media.fileName ?? undefined}
      target="_blank"
      rel="noreferrer"
    >
      <FileText size={20} aria-hidden="true" />
      <span className="wa-doc-name">{name}</span>
      {media.size ? (
        <span className="wa-doc-size">{formatBytes(media.size, lang)}</span>
      ) : null}
    </a>
  );
}

/** GUI-56 (R3): texto do áudio, transcrito no servidor. */
function Transcript({ message }: { message: WhatsappMessageDTO }) {
  const { t } = useTranslation();
  if (message.transcript)
    return (
      <p className="wa-transcript">
        <span className="wa-transcript-label">
          <Mic size={12} aria-hidden="true" /> {t('whatsappTranscript')}
        </span>
        {message.transcript}
      </p>
    );
  if (message.transcriptStatus === 'pending')
    return <span className="wa-media-note">{t('whatsappTranscribing')}</span>;
  if (message.transcriptStatus === 'failed')
    return (
      <span className="wa-media-note">{t('whatsappTranscriptFailed')}</span>
    );
  return null;
}

/** Espera o usuário parar de digitar antes de buscar. */
function useDebounced<T>(value: T, ms: number) {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setCurrent(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return current;
}
