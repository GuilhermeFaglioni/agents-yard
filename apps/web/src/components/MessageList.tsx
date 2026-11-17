import { AgentAvatar } from '@agents-yard/ui';
import { Fragment, useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { groupMessages } from '../chat/grouping';
import type { ChannelState } from '../chat/reducer';
import { buildRows, type ListRow } from '../chat/rows';
import { PersonAvatar } from './PersonAvatar';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function Body({ text }: { text: string }) {
  const parts = text.split(/(@[a-z0-9_]+)/i);
  return (
    <>
      {parts.map((p, i) =>
        /^@[a-z0-9_]+$/i.test(p) ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: partes estáticas do texto
          <span key={i} className="ay-mention">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

function Avatar({ row }: { row: ListRow }) {
  const m = row.message;
  if (m.author.kind === 'agent')
    return (
      <AgentAvatar
        config={avatarConfig(m.author.avatar)}
        seed={m.author.id}
        state={row.avatarState}
        size={48}
        label={
          row.ariaLabel ? `${m.author.name} (${row.ariaLabel})` : m.author.name
        }
      />
    );
  const a = m.author;
  return a.kind === 'member' ? (
    <PersonAvatar id={a.id} name={a.name} />
  ) : (
    <span className="ay-gutter" />
  );
}

function Row({
  group,
  onRetry,
}: {
  group: ListRow[];
  onRetry: (clientId: string) => void;
}) {
  const { t } = useTranslation();
  const first = (group[0] as ListRow).message;
  const isPlain = first.author.kind !== 'member';
  const name = first.author.kind === 'system' ? t('system') : first.author.name;
  return (
    <>
      {group.map((row, i) => {
        const m = row.message;
        return (
          <Fragment key={row.key}>
            <article className={i === 0 ? 'ay-msg first' : 'ay-msg'}>
              {i === 0 ? <Avatar row={row} /> : <span className="ay-gutter" />}
              <div className="ay-body">
                {i === 0 && (
                  <div className="ay-who">
                    <b>{name}</b>
                    <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
                  </div>
                )}
                {isPlain ? (
                  <p
                    className="ay-text"
                    aria-live={row.live ? 'off' : undefined}
                  >
                    <Body text={m.body} />
                  </p>
                ) : (
                  <div className="ay-bubble">
                    <Body text={m.body} />
                  </div>
                )}
                {m.status === 'sending' && (
                  <div className="ay-msg-status">{t('sending')}</div>
                )}
                {m.status === 'failed' && (
                  <div className="ay-msg-status failed" role="alert">
                    {t('sendFailed')}
                    <button
                      type="button"
                      onClick={() => m.clientId && onRetry(m.clientId)}
                    >
                      {t('retry')}
                    </button>
                  </div>
                )}
              </div>
            </article>
          </Fragment>
        );
      })}
    </>
  );
}

export function MessageList({
  state,
  agents,
  lang,
  onRetry,
  onNearTop,
}: {
  state: ChannelState;
  agents: ChannelAgent[];
  lang: 'pt-BR' | 'en-US';
  onRetry: (clientId: string) => void;
  onNearTop: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const prevFirst = useRef<string | undefined>(undefined);
  const rows = buildRows(state, agents, lang);
  const rowById = new Map(rows.map((r) => [r.message.id, r]));
  const groups = groupMessages(rows.map((r) => r.message)).map((g) => ({
    key: g.key,
    rows: g.messages.map((m) => rowById.get(m.id) as ListRow),
  }));

  // biome-ignore lint/correctness/useExhaustiveDependencies: roda quando as mensagens ou execuções mudam
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const first = state.messages[0]?.id;
    if (
      prevFirst.current !== undefined &&
      first !== prevFirst.current &&
      !atBottom.current
    ) {
      // anteriores carregadas: mantém a posição
      el.scrollTop += el.scrollHeight - prevHeight.current;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevFirst.current = first;
    prevHeight.current = el.scrollHeight;
  }, [state.messages, state.runs]);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    prevHeight.current = el.scrollHeight;
    if (el.scrollTop < 40) void onNearTop();
  }, [onNearTop]);

  return (
    <div
      ref={ref}
      className="ay-msgs"
      onScroll={onScroll}
      role="log"
      aria-live="polite"
      aria-label={t('messagesLive')}
    >
      {groups.map((g) => (
        <Row key={g.key} group={g.rows} onRetry={onRetry} />
      ))}
    </div>
  );
}
