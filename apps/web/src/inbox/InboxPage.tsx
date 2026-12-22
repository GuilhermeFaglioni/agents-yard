import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import {
  ArrowLeft,
  Bot,
  Clock,
  Inbox,
  PanelRight,
  StickyNote,
  Trash2,
  TriangleAlert,
  User,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import {
  conversationName,
  formatWhen,
  previewLabel,
  whatsappKeys,
} from '../whatsapp/model';
import type { WhatsappApi } from '../whatsapp/types';
import { Composer, MessageBubble } from '../whatsapp/WhatsappPage';
import {
  deadlineState,
  formatDuration,
  INBOX_FILTERS,
  INBOX_SLA_OPTIONS,
  inboxKeys,
} from './model';
import type {
  InboxApi,
  InboxFilter,
  InboxItemDTO,
  InboxListDTO,
  InboxMetricsDTO,
  InboxPatch,
  InboxStatus,
} from './types';

const route = getRouteApi('/app/atendimento');
const STATUSES: InboxStatus[] = ['open', 'waiting', 'resolved'];

export function InboxPage() {
  const { api, me } = route.useRouteContext();
  return (
    <InboxView
      api={api.inbox}
      whatsapp={api.whatsapp}
      orgId={me.orgs[0]?.id ?? ''}
    />
  );
}

/** GUI-62 (R10): fila do atendimento, métricas e a conversa com responsável, prazo, etiquetas e notas. */
export function InboxView({
  api,
  whatsapp,
  orgId,
  now = () => Date.now(),
}: {
  api: InboxApi | undefined;
  whatsapp: WhatsappApi | undefined;
  orgId: string;
  now?: () => number;
}) {
  const { t, i18n } = useTranslation();
  const [filter, setFilter] = useState<InboxFilter>('open');
  const [selected, setSelected] = useState<string | null>(() =>
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('c'),
  );
  const [lastItem, setLastItem] = useState<InboxItemDTO | null>(null);
  const list = useQuery({
    queryKey: inboxKeys.list(orgId, filter),
    queryFn: () => (api as InboxApi).list(orgId, filter),
    enabled: Boolean(api && orgId),
    refetchInterval: 15_000,
  });
  const isOwner = list.data?.isOwner ?? false;
  const metrics = useQuery({
    queryKey: inboxKeys.metrics(orgId),
    queryFn: () => (api as InboxApi).metrics(orgId, 7),
    enabled: Boolean(api && orgId && isOwner),
    refetchInterval: 60_000,
  });
  const items = list.data?.items ?? [];
  const fromList = items.find((i) => i.id === selected) ?? null;
  useEffect(() => {
    if (fromList) setLastItem(fromList);
  }, [fromList]);
  const current =
    fromList ?? (lastItem && lastItem.id === selected ? lastItem : null);

  if (!api || !whatsapp)
    return (
      <>
        <InboxHeader />
        <div className="ay-scroll">
          <div className="ay-state">
            <h3>{t('inboxLoadFailed')}</h3>
          </div>
        </div>
      </>
    );

  return (
    <>
      <InboxHeader>
        {isOwner && (
          <SlaPicker
            api={api}
            orgId={orgId}
            minutes={list.data?.responseSlaMinutes ?? null}
          />
        )}
      </InboxHeader>
      <div className="ib-layout" data-view={selected ? 'thread' : 'list'}>
        <aside className="wa-list ib-list">
          {isOwner && metrics.data && <Metrics data={metrics.data} />}
          {!isOwner && list.data && (
            <p className="wa-me">{t('inboxMemberHint')}</p>
          )}
          <div
            className="ib-filters"
            role="tablist"
            aria-label={t('inboxFilters')}
          >
            {INBOX_FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                className="ib-filter"
                onClick={() => setFilter(f)}
              >
                {t(`inboxFilter_${f}`)}
                {isOwner && metrics.data && countOf(f, metrics.data) > 0 && (
                  <span
                    className={`ib-count${f === 'overdue' ? ' danger' : ''}`}
                  >
                    {countOf(f, metrics.data)}
                  </span>
                )}
              </button>
            ))}
          </div>
          {list.isPending ? (
            <Skeleton className="wa-skel" />
          ) : list.isError ? (
            <div className="ay-banner danger" role="alert">
              {t('inboxLoadFailed')}
            </div>
          ) : items.length === 0 ? (
            <div className="ay-state">
              <h3>{t('inboxEmptyTitle')}</h3>
              <p>{t(`inboxEmpty_${filter}`)}</p>
            </div>
          ) : (
            <ul aria-label={t('inboxList')}>
              {items.map((item) => (
                <li key={item.id}>
                  <InboxRow
                    item={item}
                    active={item.id === selected}
                    lang={i18n.language}
                    now={now()}
                    me={list.data?.memberId ?? ''}
                    onOpen={() => {
                      setLastItem(item);
                      setSelected(item.id);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </aside>
        <section className="wa-thread ib-thread">
          {selected && current ? (
            <Conversation
              key={current.id}
              api={api}
              whatsapp={whatsapp}
              orgId={orgId}
              item={current}
              list={list.data}
              filter={filter}
              now={now}
              onItem={setLastItem}
              onBack={() => setSelected(null)}
            />
          ) : (
            <div className="ay-state wa-pick">
              <p>{t('inboxPick')}</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function countOf(
  filter: InboxFilter,
  m: { open: number; waiting: number; overdue: number },
) {
  return filter === 'open'
    ? m.open
    : filter === 'waiting'
      ? m.waiting
      : filter === 'overdue'
        ? m.overdue
        : 0;
}

function InboxHeader({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <header className="ay-chead">
      <h2>
        <span className="hash" aria-hidden="true">
          <Inbox size={16} aria-hidden="true" />
        </span>{' '}
        {t('inboxTitle')}
      </h2>
      {children}
    </header>
  );
}

function SlaPicker({
  api,
  orgId,
  minutes,
}: {
  api: InboxApi;
  orgId: string;
  minutes: number | null;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (value: number) => api.setResponseSla(orgId, value),
    onSuccess: () => qc.invalidateQueries({ queryKey: inboxKeys.all(orgId) }),
  });
  if (minutes === null) return null;
  const options = INBOX_SLA_OPTIONS.includes(
    minutes as (typeof INBOX_SLA_OPTIONS)[number],
  )
    ? INBOX_SLA_OPTIONS
    : [...INBOX_SLA_OPTIONS, minutes].sort((a, b) => a - b);
  return (
    <label className="ib-sla">
      <Clock size={14} aria-hidden="true" />
      <span>{t('inboxSla')}</span>
      <select
        value={minutes}
        disabled={save.isPending}
        onChange={(e) => save.mutate(Number(e.target.value))}
      >
        {options.map((m) => (
          <option key={m} value={m}>
            {formatDuration(m * 60_000)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Metrics({ data }: { data: InboxMetricsDTO }) {
  const { t } = useTranslation();
  const none = t('inboxMetricNone');
  const pct =
    data.agentResolutionRate === null
      ? none
      : `${Math.round(data.agentResolutionRate * 100)}%`;
  return (
    <section
      className="ib-metrics"
      aria-label={t('inboxMetrics', { days: data.days })}
    >
      <div className="ib-metric">
        <span className="ib-metric-label">{t('inboxMetricFirstAvg')}</span>
        <strong>
          {data.firstResponseAvgMs === null
            ? none
            : formatDuration(data.firstResponseAvgMs)}
        </strong>
      </div>
      <div className="ib-metric">
        <span className="ib-metric-label">{t('inboxMetricFirstMedian')}</span>
        <strong>
          {data.firstResponseMedianMs === null
            ? none
            : formatDuration(data.firstResponseMedianMs)}
        </strong>
      </div>
      <div className="ib-metric">
        <span className="ib-metric-label">{t('inboxMetricResolved')}</span>
        <strong>{data.resolved}</strong>
      </div>
      <div className="ib-metric">
        <span className="ib-metric-label">{t('inboxMetricAgent')}</span>
        <strong>{pct}</strong>
        {data.resolved > 0 && (
          <span className="ib-metric-sub">
            {t('inboxMetricAgentOf', {
              count: data.resolvedByAgent,
              total: data.resolved,
            })}
          </span>
        )}
      </div>
    </section>
  );
}

function Deadline({
  item,
  now,
  compact = false,
}: {
  item: InboxItemDTO;
  now: number;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const state =
    item.inbox.status === 'open'
      ? deadlineState(item.inbox.responseDueAt, now)
      : null;
  if (!state)
    return compact ? null : (
      <span className="ib-due muted">{t('inboxNoDeadline')}</span>
    );
  return state.overdue ? (
    <Tag tone="danger" className="ay-tag danger ib-due-tag">
      <TriangleAlert size={12} aria-hidden="true" />{' '}
      {t('inboxOverdueBy', { time: state.label })}
    </Tag>
  ) : (
    <span className="ib-due">
      <Clock size={12} aria-hidden="true" />{' '}
      {t('inboxDueIn', { time: state.label })}
    </span>
  );
}

function AssigneeBadge({ item, me }: { item: InboxItemDTO; me: string }) {
  const { t } = useTranslation();
  const a = item.inbox.assignee;
  if (!a) return null;
  return (
    <span className="ib-assignee">
      {a.kind === 'agent' ? (
        <Bot size={12} aria-hidden="true" />
      ) : (
        <User size={12} aria-hidden="true" />
      )}{' '}
      {a.kind === 'member' && a.memberId === me
        ? t('inboxAssigneeYou')
        : a.name}
    </span>
  );
}

function InboxRow({
  item,
  active,
  lang,
  now,
  me,
  onOpen,
}: {
  item: InboxItemDTO;
  active: boolean;
  lang: string;
  now: number;
  me: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="wa-row ib-row"
      aria-current={active || undefined}
      data-overdue={item.inbox.overdue || undefined}
      onClick={onOpen}
    >
      <span className="wa-row-top">
        <span className="wa-name">{conversationName(item)}</span>
        <time className="wa-when" dateTime={item.lastMessageAt ?? undefined}>
          {formatWhen(item.lastMessageAt, lang)}
        </time>
      </span>
      <span className="wa-row-bottom">
        <span className="wa-preview">
          {previewLabel(item.lastMessagePreview, t)}
        </span>
        {item.unreadCount > 0 && (
          <span
            className="wa-unread"
            role="img"
            aria-label={t('whatsappUnread', { count: item.unreadCount })}
          >
            {item.unreadCount}
          </span>
        )}
      </span>
      <span className="ib-row-meta">
        <Deadline item={item} now={now} compact />
        <AssigneeBadge item={item} me={me} />
        {item.inbox.tags.slice(0, 3).map((tag) => (
          <span key={tag} className="ib-tag">
            {tag}
          </span>
        ))}
      </span>
    </button>
  );
}

function Conversation({
  api,
  whatsapp,
  orgId,
  item,
  list,
  filter,
  now,
  onItem,
  onBack,
}: {
  api: InboxApi;
  whatsapp: WhatsappApi;
  orgId: string;
  item: InboxItemDTO;
  list: InboxListDTO | undefined;
  filter: InboxFilter;
  now: () => number;
  onItem: (item: InboxItemDTO) => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [details, setDetails] = useState(false);
  const thread = useQuery({
    queryKey: whatsappKeys.messages(orgId, item.id),
    queryFn: () => whatsapp.messages(orgId, item.id),
    refetchInterval: 15_000,
  });
  const update = useMutation({
    mutationFn: (patch: InboxPatch) =>
      api.update(orgId, item.id, { ...patch, lang: i18n.language }),
    onSuccess: (next) => {
      onItem(next);
      qc.setQueryData<InboxListDTO>(inboxKeys.list(orgId, filter), (old) =>
        old
          ? {
              ...old,
              items: old.items.map((i) => (i.id === next.id ? next : i)),
            }
          : old,
      );
      void qc.invalidateQueries({ queryKey: inboxKeys.all(orgId) });
    },
  });
  return (
    <>
      <div className="wa-thread-head ib-head">
        <Button
          size="sm"
          variant="ghost"
          className="wa-back"
          aria-label={t('whatsappBack')}
          onClick={onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </Button>
        <h3>{conversationName(item)}</h3>
        <Deadline item={item} now={now()} />
        <Button
          size="sm"
          variant="ghost"
          className="ib-details-toggle"
          aria-expanded={details}
          aria-controls="ib-aside"
          onClick={() => setDetails((v) => !v)}
        >
          <PanelRight size={16} aria-hidden="true" /> {t('inboxShowDetails')}
        </Button>
      </div>
      <div className="ib-body">
        <div className="ib-main">
          <div className="wa-messages">
            {thread.isPending ? (
              <Skeleton className="wa-skel" />
            ) : thread.isError ? (
              <div className="ay-banner danger" role="alert">
                {t('inboxLoadFailed')}
              </div>
            ) : (
              <ol aria-label={t('whatsappHistory')}>
                {thread.data.messages.map((m) => (
                  <MessageBubble
                    key={m.id}
                    message={m}
                    mediaUrl={whatsapp.mediaUrl(orgId, m.id)}
                    group={false}
                    lang={i18n.language}
                  />
                ))}
              </ol>
            )}
          </div>
          <Composer api={whatsapp} orgId={orgId} conversationId={item.id} />
        </div>
        <aside
          id="ib-aside"
          className="ib-aside"
          data-open={details}
          aria-label={t('inboxDetails')}
        >
          {update.isError && (
            <p className="wa-error" role="alert">
              {(update.error as { code?: string } | null)?.code ===
              'invalid_tags'
                ? t('inboxTagsInvalid')
                : t('inboxUpdateFailed')}
            </p>
          )}
          <fieldset className="ib-status" disabled={update.isPending}>
            <legend>{t('inboxStatus')}</legend>
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                className="ib-status-btn"
                data-status={s}
                aria-pressed={item.inbox.status === s}
                onClick={() => {
                  if (item.inbox.status !== s) update.mutate({ status: s });
                }}
              >
                {t(`inboxStatus_${s}`)}
              </button>
            ))}
          </fieldset>
          <AssigneeField
            api={api}
            whatsapp={whatsapp}
            orgId={orgId}
            item={item}
            isOwner={list?.isOwner ?? false}
            me={list?.memberId ?? ''}
            busy={update.isPending}
            onChange={(assignee) => update.mutate({ assignee })}
          />
          {item.inbox.firstResponseAt && item.inbox.openedAt && (
            <p className="ib-fact">
              {t('inboxFirstReply', {
                time: formatDuration(
                  new Date(item.inbox.firstResponseAt).getTime() -
                    new Date(item.inbox.openedAt).getTime(),
                ),
              })}
            </p>
          )}
          <TagsField
            tags={item.inbox.tags}
            busy={update.isPending}
            onChange={(tags) => update.mutate({ tags })}
          />
          {item.inbox.status === 'resolved' && item.inbox.summary && (
            <section className="ib-summary">
              <h4>{t('inboxSummary')}</h4>
              <p>{item.inbox.summary}</p>
            </section>
          )}
          <Notes
            api={api}
            orgId={orgId}
            conversationId={item.id}
            isOwner={list?.isOwner ?? false}
            me={list?.memberId ?? ''}
          />
        </aside>
      </div>
    </>
  );
}

function AssigneeField({
  api,
  whatsapp,
  orgId,
  item,
  isOwner,
  me,
  busy,
  onChange,
}: {
  api: InboxApi;
  whatsapp: WhatsappApi;
  orgId: string;
  item: InboxItemDTO;
  isOwner: boolean;
  me: string;
  busy: boolean;
  onChange: (assignee: NonNullable<InboxPatch['assignee']> | null) => void;
}) {
  const { t } = useTranslation();
  const members = useQuery({
    queryKey: inboxKeys.members(orgId),
    queryFn: () => api.members(orgId),
    enabled: isOwner,
  });
  const agents = useQuery({
    queryKey: whatsappKeys.agents(orgId),
    queryFn: () => whatsapp.agents(orgId),
    enabled: isOwner,
  });
  const a = item.inbox.assignee;
  const value = !a
    ? ''
    : a.kind === 'agent'
      ? `agent:${a.agentId}`
      : `member:${a.memberId}`;
  if (!isOwner)
    return (
      <div className="ib-field">
        <span className="ib-label">{t('inboxAssignee')}</span>
        <span>
          {a?.kind === 'member' && a.memberId === me
            ? t('inboxAssigneeYou')
            : (a?.name ?? t('inboxAssigneeNone'))}
        </span>
      </div>
    );
  return (
    <label className="ib-field">
      <span className="ib-label">{t('inboxAssignee')}</span>
      <select
        value={value}
        disabled={busy}
        onChange={(e) => {
          const [kind, id] = e.target.value.split(':');
          onChange(
            !kind || !id
              ? null
              : kind === 'agent'
                ? { kind: 'agent', agentId: id }
                : { kind: 'member', memberId: id },
          );
        }}
      >
        <option value="">{t('inboxAssigneeNone')}</option>
        <optgroup label={t('inboxAssigneePeople')}>
          {(members.data ?? []).map((m) => (
            <option key={m.id} value={`member:${m.id}`}>
              {m.id === me ? `${m.name} (${t('inboxAssigneeYou')})` : m.name}
            </option>
          ))}
        </optgroup>
        {!item.isPrivate && (
          <optgroup label={t('inboxAssigneeAgents')}>
            {(agents.data ?? []).map((agent) => (
              <option key={agent.id} value={`agent:${agent.id}`}>
                {agent.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

function TagsField({
  tags,
  busy,
  onChange,
}: {
  tags: string[];
  busy: boolean;
  onChange: (tags: string[]) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  return (
    <div className="ib-field">
      <span className="ib-label" id="ib-tags-label">
        {t('inboxTags')}
      </span>
      <ul className="ib-tags" aria-labelledby="ib-tags-label">
        {tags.map((tag) => (
          <li key={tag} className="ib-tag">
            {tag}
            <button
              type="button"
              aria-label={t('inboxTagRemove', { tag })}
              disabled={busy}
              onClick={() => onChange(tags.filter((x) => x !== tag))}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <input
        className="ib-input"
        aria-label={t('inboxTagAdd')}
        placeholder={t('inboxTagAddHint')}
        value={draft}
        maxLength={32}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const tag = draft.trim();
          if (!tag) return;
          setDraft('');
          onChange([...tags, tag]);
        }}
      />
    </div>
  );
}

function Notes({
  api,
  orgId,
  conversationId,
  isOwner,
  me,
}: {
  api: InboxApi;
  orgId: string;
  conversationId: string;
  isOwner: boolean;
  me: string;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const notes = useQuery({
    queryKey: inboxKeys.notes(orgId, conversationId),
    queryFn: () => api.notes(orgId, conversationId),
  });
  const refresh = () =>
    qc.invalidateQueries({ queryKey: inboxKeys.notes(orgId, conversationId) });
  const add = useMutation({
    mutationFn: () => api.addNote(orgId, conversationId, body),
    onSuccess: () => {
      setBody('');
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (noteId: string) =>
      api.deleteNote(orgId, conversationId, noteId),
    onSuccess: () => void refresh(),
  });
  return (
    <section className="ib-notes" aria-labelledby="ib-notes-title">
      <h4 id="ib-notes-title">
        <StickyNote size={14} aria-hidden="true" /> {t('inboxNotes')}
      </h4>
      <p className="ib-hint">{t('inboxNotesHint')}</p>
      {notes.isPending ? (
        <Skeleton className="ib-skel" />
      ) : (notes.data ?? []).length === 0 ? (
        <p className="ib-hint">{t('inboxNotesEmpty')}</p>
      ) : (
        <ul className="ib-note-list">
          {(notes.data ?? []).map((note) => (
            <li key={note.id} className="ib-note">
              <span className="ib-note-head">
                <strong>{note.authorName ?? '—'}</strong>
                <time dateTime={note.createdAt}>
                  {formatWhen(note.createdAt, i18n.language)}
                </time>
                {(isOwner || note.memberId === me) && (
                  <button
                    type="button"
                    className="ib-note-del"
                    aria-label={t('inboxNoteDelete')}
                    onClick={() => remove.mutate(note.id)}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                )}
              </span>
              <span className="ib-note-body">{note.body}</span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="ib-note-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (body.trim() && !add.isPending) add.mutate();
        }}
      >
        {add.isError && (
          <p className="wa-error" role="alert">
            {t('inboxNoteFailed')}
          </p>
        )}
        <textarea
          className="ib-input"
          aria-label={t('inboxNotes')}
          placeholder={t('inboxNotePlaceholder')}
          value={body}
          maxLength={2000}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={!body.trim() || add.isPending}
        >
          {t('inboxNoteAdd')}
        </Button>
      </form>
    </section>
  );
}
