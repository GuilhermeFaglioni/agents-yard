import { AgentAvatar } from '@agents-yard/ui';
import { BellOff, Ellipsis } from 'lucide-react';
import {
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent, RunLogDTO } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { groupRows } from '../chat/grouping';
import type { ChannelState, ChatMessage } from '../chat/reducer';
import { buildRows, type ListRow, type RowPart } from '../chat/rows';
import { timelineFromLog, timelineFromSteps } from '../chat/timeline';
import type { StepDTO } from '../chat/types';
import { followUpOf, isCheckup } from '../tasks/followUp';
import { Tag, type TagTone } from '../ui/Tag';
import { ApprovalCard } from './ApprovalCard';
import { CheckupCard } from './CheckupCard';
import { Markdown, Mentions } from './Markdown';
import { MessageAttachments } from './MessageAttachments';
import { PersonAvatar } from './PersonAvatar';
import { QuestionCard } from './QuestionCard';
import { RunTimeline } from './RunTimeline';
import { TaskCard } from './TaskCard';

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const sameDay = (a: string, b: string) =>
  new Date(a).toDateString() === new Date(b).toDateString();
const dayLabel = (iso: string, today: string, lang: string) =>
  sameDay(iso, new Date().toISOString())
    ? today
    : new Date(iso).toLocaleDateString(lang, {
        day: '2-digit',
        month: 'long',
      });

function Body({ text }: { text: string }) {
  return <Mentions text={text} />;
}

function Avatar({ row, size = 40 }: { row: ListRow; size?: number }) {
  const { t } = useTranslation();
  const m = row.message;
  if (m.author.kind === 'agent')
    return (
      <AgentAvatar
        config={avatarConfig(m.author.avatar)}
        seed={m.author.id}
        state={row.avatarState}
        size={size}
        label={
          row.statusKey
            ? `${m.author.name} (${t(row.statusKey)})`
            : m.author.name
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

/**
 * Menu de ações da mensagem (hover/foco da linha; acessível por teclado). Só mensagens reais.
 * Passo 12 · 07 (A6): abre com foco no primeiro item; Escape devolve o foco ao botão; clicar fora fecha.
 */
function MessageMenu({ onMakeTask }: { onMakeTask: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const outside = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape fecha o menu aberto
    <span
      ref={wrap}
      className="ay-msg-menu"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="ay-btn ghost sm ay-msg-action"
        aria-label={t('messageActions')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={16} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label={t('messageActions')}>
          <button
            ref={first}
            type="button"
            role="menuitem"
            className="ay-btn ghost sm"
            onClick={() => {
              setOpen(false);
              onMakeTask();
            }}
          >
            {t('taskFromMessage')}
          </button>
        </div>
      )}
    </span>
  );
}

const BADGE_TONE: Record<NonNullable<ListRow['badge']>['kind'], TagTone> = {
  chief: 'accent',
  handoff: 'accent',
  requested: 'accent',
  message: 'info',
};

type Actions = {
  orgId?: string | undefined;
  selectedTaskId?: string | null | undefined;
  onSelectTask?: ((taskId: string) => void) | undefined;
  tasks: ChannelState['tasks'];
  onOpenTask?: ((taskId: string) => void) | undefined;
  onOpenChannel?:
    | ((channelId: string, fromAgentId?: string) => void)
    | undefined;
  onMakeTask?: ((message: ChatMessage) => void) | undefined;
  renderTaskActivity?: ((taskId: string) => ReactNode) | undefined;
  /** Passo 12 · 25: cartão da conversa cuja mensagem de abertura é `messageId`. */
  renderConversation?: ((messageId: string) => ReactNode) | undefined;
  cardErrors: ChannelState['cardErrors'];
  onDecide: (
    id: string,
    decision: 'approve' | 'deny',
    opts?: { rememberRule: string } | { validity: '15m' | '1h' | 'run' },
  ) => unknown;
  /** Passo 10: só o dono decide aprovações de desktop. */
  isOwner?: boolean | undefined;
  agentNames?: Record<string, string>;
  onAnswer: (
    id: string,
    answer: string,
    opts?: { rememberRule: string },
  ) => unknown;
  /** "Ver regras" depois de negar com "Lembrar como regra". */
  onOpenRules?: ((agentId: string) => void) | undefined;
  /** Aprovação de MCP: leva a Configurações → MCPs ("marcar como confiável"). */
  onOpenMcpSettings?: (() => void) | undefined;
  /** Passo 12 · 04: reexecuta a run falha; sem ele o cartão não mostra o botão. */
  onRetryRun?: ((runId: string) => Promise<unknown>) | undefined;
  /** Passo 12 · 04: busca o erro e os passos de erro da run falha ("Ver o que aconteceu"). */
  onLoadRunLog?: ((runId: string) => Promise<RunLogDTO>) | undefined;
};

/**
 * Passo 12 · 04: "Tentar de novo" e "Ver o que aconteceu" no cartão de run falha.
 * Passo 12 · 07 (A4, A5): falhas viram alerta; os detalhes abrem e fecham (`aria-expanded`).
 * O log usa a mesma linha do tempo da run ao vivo (GUI-25): passos da run já no canal (ou a
 * transcrição, quando o servidor a manda) e erros.
 */
function RunFailureActions({
  runId,
  steps,
  onRetry,
  onLoadLog,
}: {
  runId: string;
  steps: StepDTO[];
  onRetry: (runId: string) => Promise<unknown>;
  onLoadLog: (runId: string) => Promise<RunLogDTO>;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [log, setLog] = useState<RunLogDTO | null>(null);
  const [failed, setFailed] = useState<'retry' | 'log' | null>(null);
  const retry = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await onRetry(runId);
    } catch {
      setFailed('retry');
    } finally {
      setBusy(false);
    }
  };
  const toggleLog = async () => {
    if (log) {
      setLog(null);
      return;
    }
    setLoading(true);
    setFailed(null);
    try {
      setLog(await onLoadLog(runId));
    } catch {
      setFailed('log');
    } finally {
      setLoading(false);
    }
  };
  const items = log ? timelineFromLog(log, steps) : [];
  return (
    <div className="ay-run-failure">
      <button type="button" disabled={busy} onClick={() => void retry()}>
        {t('runRetry')}
      </button>
      <button
        type="button"
        disabled={loading}
        aria-expanded={!!log}
        onClick={() => void toggleLog()}
      >
        {t(log ? 'runLogHide' : 'runLog')}
      </button>
      {failed && (
        <p className="ay-run-failed" role="alert">
          {t(failed === 'retry' ? 'runRetryFailed' : 'runLogFailed')}
        </p>
      )}
      {log && (
        <div className="ay-run-log">
          {items.length === 0 ? (
            <p>{t('runLogEmpty')}</p>
          ) : (
            <RunTimeline
              items={items}
              live={false}
              label={t('runLogTimeline')}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Row({
  group,
  onRetry,
  actions,
}: {
  group: ListRow[];
  onRetry: (clientId: string) => void;
  actions: Actions;
}) {
  const { t } = useTranslation();
  const first = (group[0] as ListRow).message;
  const isPlain = first.author.kind !== 'member';
  const name = first.author.kind === 'system' ? t('system') : first.author.name;
  return (
    <>
      {group.map((row, i) => {
        const m = row.message;
        if (m.author.kind === 'system') {
          const task = row.taskId ? actions.tasks[row.taskId] : undefined;
          const conversation = actions.renderConversation?.(m.id);
          return (
            <Fragment key={row.key}>
              {conversation ? (
                conversation
              ) : isCheckup(m) ? (
                <CheckupCard
                  message={m}
                  intervalMinutes={task ? followUpOf(task).interval : 15}
                />
              ) : task ? (
                // a âncora é só o cartão; o texto "Tarefa: …" não repete acima dele
                <TaskCard
                  task={
                    row.taskRef ? { ...task, status: row.taskRef.status } : task
                  }
                  activity={actions.renderTaskActivity?.(task.id)}
                  onOpen={actions.onOpenTask}
                  onSelect={actions.onSelectTask}
                  selected={actions.selectedTaskId === task.id}
                />
              ) : (
                <div className="ay-system" role="note">
                  <span className="sr-only">{t('system')}: </span>
                  {m.body}
                </div>
              )}
            </Fragment>
          );
        }
        const silentLine = row.silent && (
          <div className="ay-strip ay-silent" role="note">
            <BellOff size={14} aria-hidden="true" /> {t('followUpSilentLine')}
          </div>
        );
        // Run começando sem nada visível: o mesmo bloco da run, com a linha do tempo em esqueleto (GUI-25)
        const parts: RowPart[] = row.activity
          ? [{ kind: 'steps', steps: [] }]
          : row.parts;
        const runLive =
          row.runStatus !== undefined &&
          row.runStatus !== 'done' &&
          row.runStatus !== 'failed' &&
          row.runStatus !== 'canceled';
        const lastSteps = parts.map((p) => p.kind).lastIndexOf('steps');
        const runSteps = row.parts.flatMap((p) =>
          p.kind === 'steps' ? p.steps : [],
        );
        return (
          <Fragment key={row.key}>
            <article className={i === 0 ? 'ay-msg first' : 'ay-msg'}>
              {i === 0 ? <Avatar row={row} /> : <span className="ay-gutter" />}
              <div className="ay-body">
                {i === 0 && (
                  <div className="ay-who">
                    <b>{name}</b>
                    {m.createdAt && (
                      <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
                    )}
                    {m.sentByTask && (
                      <button
                        type="button"
                        className="ay-via"
                        onClick={() =>
                          m.sentByTask &&
                          actions.onSelectTask?.(m.sentByTask.id)
                        }
                      >
                        {t('viaTask', { title: m.sentByTask.title })}
                      </button>
                    )}
                    {row.runStatus === 'failed' && (
                      <Tag tone="danger">{t('agentFailed')}</Tag>
                    )}
                  </div>
                )}
                {row.badge && (
                  <Tag
                    tone={BADGE_TONE[row.badge.kind]}
                    data-badge={row.badge.kind}
                  >
                    {row.badge.kind === 'chief'
                      ? t('badgeChief')
                      : row.badge.kind === 'message'
                        ? t('badgeMessage')
                        : row.badge.kind === 'requested'
                          ? t('badgeRequestedBy', { handle: row.badge.by })
                          : t('badgeCalledBy', { handle: row.badge.by })}
                  </Tag>
                )}
                {row.waitingFor && row.waitingFor.length > 0 && (
                  <p className="ay-waiting-agents">
                    {t('waitingAgents', {
                      handles: row.waitingFor.map((h) => `@${h}`).join(', '),
                    })}
                  </p>
                )}
                {row.runId !== undefined ? (
                  parts.map((p, pi) =>
                    p.kind === 'steps' ? (
                      <RunTimeline
                        // biome-ignore lint/suspicious/noArrayIndexKey: trechos são posicionais e estáveis
                        key={`s${pi}`}
                        items={timelineFromSteps(p.steps)}
                        live={runLive}
                        edge={pi === lastSteps}
                        skeleton={row.activity}
                        collapseWhenDone
                        status={
                          row.activity
                            ? t('agentWorking', { name })
                            : row.statusKey
                              ? t(row.statusKey)
                              : undefined
                        }
                        onOpenChannel={
                          actions.onOpenChannel
                            ? (cid) =>
                                actions.onOpenChannel?.(
                                  cid,
                                  m.author.kind === 'agent'
                                    ? m.author.id
                                    : undefined,
                                )
                            : undefined
                        }
                      />
                    ) : p.kind === 'approval' ? (
                      <ApprovalCard
                        key={p.approval.id}
                        approval={p.approval}
                        error={actions.cardErrors[p.approval.id]}
                        onDecide={actions.onDecide}
                        isOwner={actions.isOwner ?? false}
                        agentName={
                          actions.agentNames?.[p.approval.agentId] ?? ''
                        }
                        onOpenMcpSettings={actions.onOpenMcpSettings}
                        onOpenRules={actions.onOpenRules}
                      />
                    ) : p.kind === 'question' ? (
                      <QuestionCard
                        key={p.question.id}
                        question={p.question}
                        error={actions.cardErrors[p.question.id]}
                        onAnswer={actions.onAnswer}
                      />
                    ) : (
                      <div
                        key={p.id}
                        className="ay-text ay-text-md"
                        data-streaming={p.streaming || undefined}
                        aria-live={p.streaming ? 'off' : undefined}
                      >
                        <Markdown text={p.body} />
                        {p.streaming && (
                          <span className="ay-caret" aria-hidden="true" />
                        )}
                      </div>
                    ),
                  )
                ) : isPlain ? (
                  m.body ? (
                    <p className="ay-text">
                      <Body text={m.body} />
                    </p>
                  ) : null
                ) : (
                  m.body && (
                    <div className="ay-bubble">
                      <Body text={m.body} />
                    </div>
                  )
                )}
                {actions.orgId && m.attachments && m.channelId && (
                  <MessageAttachments
                    attachments={m.attachments}
                    orgId={actions.orgId}
                    channelId={m.channelId}
                  />
                )}
                {actions.onMakeTask &&
                  row.runId === undefined &&
                  !m.id.startsWith('run-') &&
                  m.status === 'sent' &&
                  (m.body || m.attachments) && (
                    <MessageMenu onMakeTask={() => actions.onMakeTask?.(m)} />
                  )}
                {row.errorText && (
                  <div className="ay-msg-status failed" role="alert">
                    {row.errorText}
                  </div>
                )}
                {row.errorText &&
                  row.runStatus === 'failed' &&
                  row.runId !== undefined &&
                  actions.onRetryRun &&
                  actions.onLoadRunLog && (
                    <RunFailureActions
                      runId={row.runId}
                      steps={runSteps}
                      onRetry={actions.onRetryRun}
                      onLoadLog={actions.onLoadRunLog}
                    />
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
            {silentLine}
          </Fragment>
        );
      })}
    </>
  );
}

export function MessageList({
  orgId,
  state,
  agents,
  lang,
  onRetry,
  onNearTop,
  onDecide,
  onAnswer,
  onOpenTask,
  onOpenChannel,
  onMakeTask,
  renderTaskActivity,
  renderConversation,
  selectedTaskId,
  onSelectTask,
  onOpenMcpSettings,
  onOpenRules,
  onRetryRun,
  onLoadRunLog,
  isOwner,
  readOnly = false,
}: {
  /** Sem ele os anexos não aparecem (não há endereço para baixá-los). */
  orgId?: string | undefined;
  state: ChannelState;
  agents: ChannelAgent[];
  lang: 'pt-BR' | 'en-US';
  onRetry: (clientId: string) => void;
  onNearTop: () => Promise<boolean>;
  onDecide: Actions['onDecide'];
  onAnswer: Actions['onAnswer'];
  onOpenTask?: Actions['onOpenTask'];
  onOpenChannel?: Actions['onOpenChannel'];
  onMakeTask?: Actions['onMakeTask'];
  renderTaskActivity?: Actions['renderTaskActivity'];
  renderConversation?: Actions['renderConversation'];
  onOpenMcpSettings?: Actions['onOpenMcpSettings'];
  onOpenRules?: Actions['onOpenRules'];
  isOwner?: boolean | undefined;
  /** Painel de conversa entre agentes: sem ações de mensagem. */
  readOnly?: boolean;
  selectedTaskId?: Actions['selectedTaskId'];
  onSelectTask?: Actions['onSelectTask'];
  onRetryRun?: Actions['onRetryRun'];
  onLoadRunLog?: Actions['onLoadRunLog'];
}) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef(0);
  const prevFirst = useRef<string | undefined>(undefined);
  const rows = buildRows(state, agents, lang);
  const groups = groupRows(rows);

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
  }, [
    state.messages,
    state.runs,
    state.approvals,
    state.questions,
    state.steps,
    state.tasks,
  ]);

  // Conteúdo que muda de altura depois do render (imagens, blocos, painéis):
  // enquanto o usuário estiver no fim, continua ancorado nele.
  // biome-ignore lint/correctness/useExhaustiveDependencies: observa só na montagem
  useLayoutEffect(() => {
    const el = ref.current;
    const col = el?.firstElementChild;
    if (!el || !col || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) {
        el.scrollTop = el.scrollHeight;
        prevHeight.current = el.scrollHeight;
      }
    });
    ro.observe(col);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
      className="ay-scroll"
      onScroll={onScroll}
      role="log"
      aria-live="polite"
      aria-label={t('messagesLive')}
    >
      <div className="ay-col">
        {groups.map((g, gi) => {
          const at = (g.rows[0] as ListRow).message.createdAt;
          const prev = groups[gi - 1]?.rows[0]?.message.createdAt;
          const newDay = !!at && (!prev || !sameDay(at, prev));
          return (
            <Fragment key={g.key}>
              {newDay && (
                <div className="ay-day">
                  {dayLabel(at, t('today'), i18n.language)}
                </div>
              )}
              <Row
                group={g.rows}
                onRetry={onRetry}
                actions={{
                  orgId,
                  cardErrors: state.cardErrors,
                  tasks: state.tasks,
                  onDecide,
                  onAnswer,
                  onOpenTask,
                  onOpenChannel,
                  onMakeTask: readOnly ? undefined : onMakeTask,
                  selectedTaskId,
                  onSelectTask,
                  renderTaskActivity,
                  renderConversation,
                  onOpenMcpSettings,
                  onOpenRules,
                  onRetryRun: readOnly ? undefined : onRetryRun,
                  onLoadRunLog: readOnly ? undefined : onLoadRunLog,
                  isOwner,
                  agentNames: Object.fromEntries(
                    agents.map((a) => [a.id, a.name]),
                  ),
                }}
              />
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
