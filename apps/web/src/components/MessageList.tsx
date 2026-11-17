import { AgentAvatar, parseAvatarConfig } from '@agents-yard/ui';
import {
  Fragment,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import { groupMessages } from '../chat/grouping';
import type { ChannelState, ChatMessage, RunView } from '../chat/reducer';
import { indicators } from '../chat/reducer';
import { agentStateFor, runErrorText } from '../chat/runState';
import { PersonAvatar } from './PersonAvatar';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function avatarConfig(raw: unknown) {
  if (raw == null) return null;
  try {
    return parseAvatarConfig(raw);
  } catch {
    return null;
  }
}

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

function Avatar({ m }: { m: ChatMessage }) {
  if (m.author.kind === 'agent')
    return (
      <AgentAvatar
        config={avatarConfig(m.author.avatar)}
        seed={m.author.handle}
        state="idle"
        size={48}
        label={m.author.name}
      />
    );
  const a = m.author;
  return a.kind === 'member' ? (
    <PersonAvatar id={a.id} name={a.name} />
  ) : (
    <PersonAvatar id="system" name="·" />
  );
}

function Row({
  group,
  onRetry,
  runsFor,
}: {
  group: ChatMessage[];
  onRetry: (clientId: string) => void;
  runsFor: (messageId: string) => ReactNode;
}) {
  const { t } = useTranslation();
  const first = group[0] as ChatMessage;
  const isAgent = first.author.kind === 'agent';
  const name = first.author.kind === 'system' ? 'Sistema' : first.author.name;
  return (
    <>
      {group.map((m, i) => (
        <Fragment key={m.clientId ?? m.id}>
          <article className={i === 0 ? 'ay-msg first' : 'ay-msg'}>
            {i === 0 ? <Avatar m={m} /> : <span className="ay-gutter" />}
            <div className="ay-body">
              {i === 0 && (
                <div className="ay-who">
                  <b>{name}</b>
                  <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
                </div>
              )}
              {isAgent ? (
                <p className="ay-text">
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
          {runsFor(m.id)}
        </Fragment>
      ))}
    </>
  );
}

function RunRow({
  run,
  agent,
  lang,
}: {
  run: RunView;
  agent: ChannelAgent | undefined;
  lang: 'pt-BR' | 'en-US';
}) {
  const { t } = useTranslation();
  const { state, queued } = agentStateFor(run.status, run.delta.length > 0);
  const label =
    run.status === 'failed'
      ? runErrorText(run.errorCode, lang)
      : queued
        ? t('queued')
        : run.status === 'running'
          ? run.delta
            ? t('agentTyping')
            : t('agentRunning')
          : run.status === 'done'
            ? t('agentDone')
            : t('agentCanceled');
  const name = agent?.name ?? '…';
  return (
    <div className={`ay-run ${run.status}`}>
      <AgentAvatar
        config={avatarConfig(agent?.avatar)}
        seed={agent?.handle ?? run.agentId}
        state={state}
        size={32}
        label={name}
      />
      <div className="ay-body">
        <div className="label">
          <b>{name}</b> · {label}
        </div>
        {run.delta && run.status === 'running' && (
          <p className="ay-delta">{run.delta}</p>
        )}
      </div>
    </div>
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
  const runs = indicators(state);
  const groups = groupMessages(state.messages);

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

  const byTrigger = new Map<string, RunView[]>();
  for (const r of runs)
    byTrigger.set(r.triggerMessageId, [
      ...(byTrigger.get(r.triggerMessageId) ?? []),
      r,
    ]);
  const runsFor = (messageId: string) =>
    (byTrigger.get(messageId) ?? []).map((r) => (
      <RunRow
        key={r.id}
        run={r}
        agent={agents.find((a) => a.id === r.agentId)}
        lang={lang}
      />
    ));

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
        <Row
          key={g.key}
          group={g.messages}
          onRetry={onRetry}
          runsFor={runsFor}
        />
      ))}
    </div>
  );
}
