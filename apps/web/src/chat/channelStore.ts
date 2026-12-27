import { isScreenEvent } from '../screen/types';
import { ApiError, type ChatApi } from './api';
import type { ReadyAttachment } from './attachments';
import type { Realtime } from './realtime';
import {
  type ChannelAction,
  type ChannelState,
  channelReducer,
  emptyChannelState,
} from './reducer';
import { DONE_VISIBLE_MS } from './runState';
import {
  type ChannelEvent,
  isConnectionEvent,
  isConversationEvent,
  isGoalEvent,
  isMigrationConflict,
  isModelsEvent,
  isRoutineEvent,
  isRuleEvent,
  isSkillEvent,
  isTaskEvent,
  isTaskOverdueEvent,
  isTeamEvent,
  isWhatsappEvent,
  type MessageAuthor,
} from './types';

type Clock = {
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
};

export type ChannelStoreArgs = {
  api: ChatApi;
  realtime: Realtime;
  orgId: string;
  channelId: string;
  author: MessageAuthor;
  clock?: Clock;
};

const eventChannelId = (e: ChannelEvent): string | null =>
  e.type === 'message.created'
    ? e.message.channelId
    : e.type === 'run.updated'
      ? e.run.channelId
      : e.type === 'run.step'
        ? e.step.channelId
        : e.type === 'approval.updated'
          ? e.approval.channelId
          : e.type === 'question.updated'
            ? e.question.channelId
            : e.channelId;

/**
 * Estado de UM canal. Uma instância por (orgId, channelId): trocar de canal cria outra,
 * então nada vaza. Depois de `stop()` toda resposta pendente é descartada.
 */
export function createChannelStore({
  api,
  realtime,
  orgId,
  channelId,
  author,
  // Wrappers: no navegador, `clock.setTimeout(...)` com o setTimeout nativo lança
  // "Illegal invocation" (this errado) — era o que travava o `done` na tela.
  clock = {
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  },
}: ChannelStoreArgs) {
  let state: ChannelState = emptyChannelState;
  let active = false;
  let loadingOlder = false;
  let exhausted = false;
  let stopRealtime: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const scheduled = new Set<string>();
  /** Estado da primeira carga (loading/erro/vazio da tela); não faz parte do reducer. */
  let loadStatus: 'loading' | 'ready' | 'error' = 'loading';
  const setLoadStatus = (next: typeof loadStatus) => {
    if (!active || next === loadStatus) return;
    loadStatus = next;
    for (const l of listeners) l();
  };

  const dispatch = (action: ChannelAction) => {
    if (!active) return;
    const next = channelReducer(state, action);
    if (next === state) return;
    state = next;
    for (const runId of Object.keys(state.flash)) {
      if (scheduled.has(runId)) continue;
      scheduled.add(runId);
      const id = clock.setTimeout(() => {
        timers.delete(id);
        scheduled.delete(runId);
        dispatch({ type: 'clearFlash', runId });
      }, DONE_VISIBLE_MS);
      timers.add(id);
    }
    for (const l of listeners) l();
  };

  const reloadTasks = () =>
    Promise.resolve(api.tasks?.(orgId, { channelId }))
      .then((tasks) => tasks && dispatch({ type: 'tasksLoaded', tasks }))
      .catch(() => undefined);

  const reload = () =>
    api
      .messages(orgId, channelId)
      .then((page) => {
        dispatch({
          type: 'loaded',
          messages: page.messages,
          runs: page.runs,
          steps: page.steps ?? [],
          approvals: page.approvals ?? [],
          questions: page.questions ?? [],
        });
        if (page.tasks?.length)
          dispatch({ type: 'tasksLoaded', tasks: page.tasks });
        setLoadStatus('ready');
      })
      .catch(() => {
        // recarga que falha depois de já ter carregado não derruba a tela
        if (loadStatus === 'loading') setLoadStatus('error');
      });

  /** 200 → aplica o evento; 403 → mensagem no cartão; 409 → recarrega o estado real. */
  /** `true` quando a ação valeu (quem chama pode encadear algo, ex.: salvar a regra da resposta). */
  const act = async (
    id: string,
    call: () => Promise<ChannelEvent>,
  ): Promise<boolean> => {
    try {
      dispatch({ type: 'event', event: await call() });
      return true;
    } catch (e) {
      // teto de regras ao negar com "Lembrar como regra": a aprovação segue pendente, nada a recarregar
      if (e instanceof ApiError && e.status === 409 && e.code === 'rule_limit')
        dispatch({ type: 'cardError', id, error: 'ruleLimit' });
      else if (e instanceof ApiError && e.status === 409) await reload();
      else
        dispatch({
          type: 'cardError',
          id,
          error:
            e instanceof ApiError && e.status === 403 ? 'forbidden' : 'failed',
        });
      return false;
    }
  };

  /** Arquivos das mensagens ainda não confirmadas, para "Tentar de novo". */
  const outgoing = new Map<string, ReadyAttachment[]>();
  const releaseFiles = (clientId: string) => {
    for (const { url } of outgoing.get(clientId) ?? [])
      if (url) URL.revokeObjectURL(url);
    outgoing.delete(clientId);
  };
  const post = async (clientId: string, body: string) => {
    const files = outgoing.get(clientId)?.map(({ file }) => file);
    try {
      const res = await api.post(orgId, channelId, {
        body,
        clientId,
        ...(files ? { files } : {}),
      });
      dispatch({ type: 'posted', message: res.message, runs: res.runs });
      releaseFiles(clientId);
    } catch {
      dispatch({ type: 'sendFailed', clientId });
      // o canal já foi fechado: ninguém mais pode tentar de novo
      if (!active) releaseFiles(clientId);
    }
  };

  return {
    getState: () => state,
    getLoadStatus: () => loadStatus,
    /** "Tentar de novo" da tela de erro. */
    refresh() {
      if (!active) return;
      setLoadStatus('loading');
      void reload();
      void reloadTasks();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    start() {
      if (active) return;
      active = true;
      void reload();
      void reloadTasks();
      stopRealtime = realtime.connect(orgId, {
        onEvent: (event) => {
          if (isTeamEvent(event) || isMigrationConflict(event)) return; // vai para o cache da org
          if (isTaskEvent(event)) {
            if (
              event.type === 'task.updated' &&
              event.task.channelId === channelId
            )
              dispatch({ type: 'event', event });
            return;
          }
          if (
            event.type === 'notification' ||
            event.type === 'task.runs.updated' ||
            event.type === 'file.changed' ||
            isSkillEvent(event) ||
            isRuleEvent(event) ||
            isGoalEvent(event) ||
            isRoutineEvent(event) ||
            isTaskOverdueEvent(event) ||
            isConnectionEvent(event) ||
            isScreenEvent(event) ||
            isWhatsappEvent(event) ||
            isModelsEvent(event) ||
            isConversationEvent(event)
          )
            return; // toast: vive na lateral; arquivos: tela Arquivos
          const evChannel = eventChannelId(event);
          if (evChannel === channelId) dispatch({ type: 'event', event });
        },
        onOpen: (reconnected) => {
          if (reconnected) {
            void reload();
            void reloadTasks();
          }
        },
      });
    },
    stop() {
      active = false;
      for (const { clientId, status } of state.messages)
        if (clientId && status === 'failed') releaseFiles(clientId);
      stopRealtime?.();
      stopRealtime = null;
      for (const t of timers) clock.clearTimeout(t);
      timers.clear();
      scheduled.clear();
    },
    send(body: string, attachments: ReadyAttachment[] = []) {
      const clientId = crypto.randomUUID();
      if (attachments.length) outgoing.set(clientId, attachments);
      dispatch({
        type: 'optimistic',
        clientId,
        channelId,
        body,
        author,
        createdAt: new Date().toISOString(),
        attachments: attachments.map(({ file, url }, index) => ({
          id: `local-${clientId}-${index}`,
          name: file.name,
          mediaType: file.type || 'application/pdf',
          size: file.size,
          width: null,
          height: null,
          ...(url ? { url } : {}),
        })),
      });
      void post(clientId, body);
    },
    decideApproval: (
      approvalId: string,
      decision: 'approve' | 'deny',
      opts?: { rememberRule?: string; validity?: '15m' | '1h' | 'run' },
    ) =>
      act(approvalId, async () => ({
        type: 'approval.updated' as const,
        approval: opts
          ? await api.decideApproval(orgId, approvalId, decision, opts)
          : await api.decideApproval(orgId, approvalId, decision),
      })),
    answerQuestion: (questionId: string, answer: string) =>
      act(questionId, async () => ({
        type: 'question.updated' as const,
        question: await api.answerQuestion(orgId, questionId, answer),
      })),
    retry(clientId: string) {
      const m = state.messages.find((x) => x.clientId === clientId);
      if (!m) return;
      dispatch({ type: 'retry', clientId });
      void post(clientId, m.body);
    },
    async loadOlder() {
      if (!active || loadingOlder || exhausted) return false;
      const first = state.messages.find((m) => m.status === 'sent');
      if (!first) return false;
      loadingOlder = true;
      try {
        const page = await api.messages(orgId, channelId, { before: first.id });
        if (page.messages.length === 0) exhausted = true;
        dispatch({ type: 'older', messages: page.messages });
        // Execuções, passos e cartões da página antiga também entram (sem efeito de 3 s).
        dispatch({
          type: 'loaded',
          messages: [],
          runs: page.runs,
          steps: page.steps ?? [],
          approvals: page.approvals ?? [],
          questions: page.questions ?? [],
        });
        if (page.tasks?.length)
          dispatch({ type: 'tasksLoaded', tasks: page.tasks });
        return page.messages.length > 0;
      } catch {
        return false;
      } finally {
        loadingOlder = false;
      }
    },
  };
}
