import type { AgentState } from '@agents-yard/ui';
import type { ChannelAgent } from './api';
import type { ChannelState, ChatMessage, RunView } from './reducer';
import { agentStateFor, runErrorText } from './runState';
import type { ApprovalDTO, QuestionDTO, StepDTO } from './types';

const statusKeyFor = (s: AgentState): string | undefined =>
  (
    ({
      running: 'agentRunning',
      typing: 'agentTyping',
      done: 'agentDone',
      waiting: 'agentWaiting',
      paused: 'agentCanceled',
      blocked: 'agentFailed',
    }) as Partial<Record<AgentState, string>>
  )[s];

/** Peça de um bloco de execução, na ordem em que aparece. */
export type RowPart =
  | { kind: 'steps'; steps: StepDTO[] }
  | { kind: 'approval'; approval: ApprovalDTO }
  | { kind: 'question'; question: QuestionDTO }
  | { kind: 'text'; id: string; body: string; streaming: boolean };

/** Selo do bloco da execução: "como chefe" ou "chamado por @x" (§7). */
export type RowBadge =
  | { kind: 'chief' }
  | { kind: 'handoff'; by: string }
  | { kind: 'requested'; by: string };

export type ListRow = {
  /** `run:<id>` para o bloco de uma execução (estável do início ao fim); senão clientId/id. */
  key: string;
  /** Cabeçalho (autor/horário). Num bloco de execução, `body` é o último texto. */
  message: ChatMessage;
  /** Estado do avatar; só faz sentido para autor agente. */
  avatarState: AgentState;
  /** Chave i18n do estado acessível do avatar (nunca visível como linha). */
  statusKey?: string | undefined;
  /** Erro legível (failed/canceled), mostrado no corpo com role="alert". */
  errorText?: string | undefined;
  /** Execução ainda ativa. */
  live: boolean;
  runId?: string | undefined;
  runStatus?: RunView['status'] | undefined;
  /** Handles das filhas ativas enquanto a execução está em `waiting_agents`. */
  waitingFor?: string[] | undefined;
  badge?: RowBadge | undefined;
  /** Conteúdo do bloco da execução: passos → cartões → texto, por trecho (vazio em mensagens comuns). */
  parts: RowPart[];
};

type Item =
  | { t: string; kind: 'step'; step: StepDTO }
  | { t: string; kind: 'approval'; approval: ApprovalDTO }
  | { t: string; kind: 'question'; question: QuestionDTO };

const isHiddenTool = (name: string | null) =>
  !!name && (name.endsWith('stay_silent') || name.endsWith('__delegate'));

/** Oculta silêncio e as chamadas MCP de delegar (+ resultados pareados por toolUseId); o passo `delegate` aparece. */
function visibleSteps(steps: StepDTO[]): StepDTO[] {
  const hidden = new Set<string>();
  for (const s of steps)
    if (s.kind === 'tool_call' && isHiddenTool(s.name) && s.toolUseId)
      hidden.add(s.toolUseId);
  return steps.filter((s) => {
    if (s.kind === 'silent') return false;
    if (s.kind === 'tool_call') return !isHiddenTool(s.name);
    if (s.kind === 'tool_result')
      return !(s.toolUseId && hidden.has(s.toolUseId)) && !isHiddenTool(s.name);
    return true;
  });
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Um bloco por execução: trechos separados pelas mensagens do agente; cada trecho = itens por hora + o texto. */
function buildParts(
  msgs: ChatMessage[],
  steps: StepDTO[],
  approvals: ApprovalDTO[],
  questions: QuestionDTO[],
  delta: string,
  streaming: boolean,
): RowPart[] {
  const callTime = new Map<string, string>();
  for (const s of steps)
    if (s.kind === 'tool_call' && s.toolUseId)
      callTime.set(s.toolUseId, s.createdAt);
  const segs: Item[][] = Array.from({ length: msgs.length + 1 }, () => []);
  const place = (t: string, strict: boolean) => {
    const i = msgs.findIndex((m) =>
      strict ? m.createdAt > t : m.createdAt >= t,
    );
    return i === -1 ? msgs.length : i;
  };
  for (const step of steps) {
    // o resultado fica no trecho da sua chamada
    const t =
      (step.kind === 'tool_result' && step.toolUseId
        ? callTime.get(step.toolUseId)
        : undefined) ?? step.createdAt;
    segs[place(t, false)]?.push({ t, kind: 'step', step });
  }
  for (const approval of approvals)
    segs[place(approval.createdAt, true)]?.push({
      t: approval.createdAt,
      kind: 'approval',
      approval,
    });
  for (const question of questions)
    segs[place(question.createdAt, true)]?.push({
      t: question.createdAt,
      kind: 'question',
      question,
    });
  const parts: RowPart[] = [];
  segs.forEach((items, i) => {
    items.sort(
      (a, b) =>
        cmp(a.t, b.t) ||
        (a.kind === 'step' ? 0 : 1) - (b.kind === 'step' ? 0 : 1) ||
        (a.kind === 'step' && b.kind === 'step' ? a.step.seq - b.step.seq : 0),
    );
    for (const it of items) {
      if (it.kind === 'step') {
        const last = parts[parts.length - 1];
        if (last?.kind === 'steps') last.steps.push(it.step);
        else parts.push({ kind: 'steps', steps: [it.step] });
      } else if (it.kind === 'approval')
        parts.push({ kind: 'approval', approval: it.approval });
      else parts.push({ kind: 'question', question: it.question });
    }
    const m = msgs[i];
    if (m)
      parts.push({ kind: 'text', id: m.id, body: m.body, streaming: false });
    else if (delta)
      parts.push({ kind: 'text', id: 'delta', body: delta, streaming });
  });
  return parts;
}

/**
 * Monta as linhas da lista: cada execução é UM bloco do agente, logo abaixo da mensagem-gatilho
 * (passos → cartões → texto por trecho). As mensagens do agente da execução ficam dentro do bloco;
 * nunca há linha vazia nem duplicata, ao vivo ou após recarga (`runs` pode estar vazio).
 */
export function buildRows(
  state: ChannelState,
  agents: ChannelAgent[],
  lang: 'pt-BR' | 'en-US',
): ListRow[] {
  const msgsByRun = new Map<string, ChatMessage[]>();
  for (const m of state.messages)
    if (m.runId) msgsByRun.set(m.runId, [...(msgsByRun.get(m.runId) ?? []), m]);
  const runIds = new Set<string>([
    ...msgsByRun.keys(),
    ...Object.keys(state.runs),
    ...Object.keys(state.steps),
    ...Object.values(state.approvals).map((a) => a.runId),
    ...Object.values(state.questions).map((q) => q.runId),
  ]);

  type Block = { row: ListRow; time: string; anchor: string | null };
  const blocks: Block[] = [];
  const plain = state.messages.filter((m) => !m.runId);
  const isTerminal = (st: string | undefined) =>
    st === 'done' || st === 'failed' || st === 'canceled';
  for (const runId of runIds) {
    const run = state.runs[runId];
    const allMsgs = msgsByRun.get(runId) ?? [];
    const allSteps = visibleSteps(state.steps[runId] ?? []);
    const allApprovals = Object.values(state.approvals)
      .filter((a) => a.runId === runId)
      .sort((a, b) => cmp(a.createdAt, b.createdAt));
    const allQuestions = Object.values(state.questions)
      .filter((q) => q.runId === runId)
      .sort((a, b) => cmp(a.createdAt, b.createdAt));
    // Retomada de `waiting_agents`: o que a mãe faz depois das filhas vira bloco de continuação.
    const childIds = Object.values(state.runs)
      .filter((c) => c.parentRunId === runId)
      .map((c) => c.id);
    const delegateSteps = allSteps.filter((x) => x.kind === 'delegate');
    let boundary: string | undefined;
    if (childIds.length > 0 || delegateSteps.length > 0) {
      const childTimes: string[] = [];
      for (const cid of childIds) {
        for (const m of msgsByRun.get(cid) ?? []) childTimes.push(m.createdAt);
        for (const st of state.steps[cid] ?? []) childTimes.push(st.createdAt);
      }
      if (childTimes.length > 0) boundary = childTimes.sort(cmp).pop();
      else if (delegateSteps.length > 0) {
        // sem filhas visíveis: o turno 1 termina no texto que segue a delegação
        const lastDel = delegateSteps
          .map((x) => x.createdAt)
          .sort(cmp)
          .pop();
        boundary = allMsgs.find(
          (m) => !!lastDel && m.createdAt >= lastDel,
        )?.createdAt;
      }
    }
    type Seg = {
      cont: boolean;
      msgs: ChatMessage[];
      steps: StepDTO[];
      approvals: ApprovalDTO[];
      questions: QuestionDTO[];
    };
    const segments: Seg[] = [];
    {
      const B = boundary;
      const inHead = (t: string) => !B || t <= B;
      const head: Seg = {
        cont: false,
        msgs: allMsgs.filter((m) => inHead(m.createdAt)),
        steps: allSteps.filter((x) => inHead(x.createdAt)),
        approvals: allApprovals.filter((x) => inHead(x.createdAt)),
        questions: allQuestions.filter((x) => inHead(x.createdAt)),
      };
      const tail: Seg = {
        cont: true,
        msgs: allMsgs.filter((m) => !inHead(m.createdAt)),
        steps: allSteps.filter((x) => !inHead(x.createdAt)),
        approvals: allApprovals.filter((x) => !inHead(x.createdAt)),
        questions: allQuestions.filter((x) => !inHead(x.createdAt)),
      };
      const tailHas =
        tail.msgs.length +
          tail.steps.length +
          tail.approvals.length +
          tail.questions.length >
        0;
      // retomou e ainda não produziu nada visível: a continuação mostra o estado ao vivo
      const resumedLive =
        !!run &&
        childIds.length > 0 &&
        childIds.every((id) => isTerminal(state.runs[id]?.status)) &&
        !isTerminal(run.status) &&
        run.status !== 'waiting_agents';
      const hasTail = !!B && (tailHas || resumedLive);
      if (hasTail) segments.push(head, tail);
      else
        segments.push({
          ...head,
          msgs: allMsgs,
          steps: allSteps,
          approvals: allApprovals,
          questions: allQuestions,
        });
    }
    for (const seg of segments) {
      const { msgs, steps, approvals, questions } = seg;
      const isHead = segments.length > 1 && !seg.cont;
      const contTime = boundary ? `${boundary}~` : '';
      const active =
        !!run &&
        !(
          run.status === 'done' ||
          run.status === 'failed' ||
          run.status === 'canceled'
        );
      // parcial: enquanto ativa ou se falhou/cancelou; `done` já tem a mensagem final
      const delta = run && run.status !== 'done' && !isHead ? run.delta : '';
      const parts = buildParts(
        msgs,
        steps,
        approvals,
        questions,
        delta,
        active,
      );
      const trigger = run
        ? state.messages.find((m) => m.id === run.triggerMessageId)
        : undefined;
      if (!run && (msgs.length === 0 || parts.length === 0)) continue;
      // terminada sem nada visível (ex.: chefe usou stay_silent): sem linha fantasma
      if (run?.status === 'done' && parts.length === 0) continue;
      const times = [
        msgs[0]?.createdAt,
        steps[0]?.createdAt,
        approvals[0]?.createdAt,
        questions[0]?.createdAt,
      ].filter((x): x is string => !!x);
      const first = times.sort(cmp)[0];
      // Sem gatilho conhecido (recarga): âncora = última mensagem comum antes do primeiro item.
      const anchor =
        trigger?.id ??
        (first
          ? ([...plain].reverse().find((m) => m.createdAt <= first)?.id ?? null)
          : null);
      const authorMsg = msgs[0];
      const agent = agents.find(
        (a) =>
          a.id ===
          (run?.agentId ??
            (authorMsg?.author.kind === 'agent'
              ? authorMsg.author.id
              : undefined)),
      );
      const last = msgs[msgs.length - 1];
      const by = trigger?.author.kind === 'agent' ? trigger.author.handle : '';
      const parentRun = run?.parentRunId
        ? state.runs[run.parentRunId]
        : undefined;
      const parentHandle = parentRun
        ? agents.find((a) => a.id === parentRun.agentId)?.handle
        : undefined;
      const waitingFor =
        run?.status === 'waiting_agents' && !seg.cont
          ? Object.values(state.runs)
              .filter(
                (c) =>
                  c.parentRunId === runId &&
                  !['done', 'failed', 'canceled'].includes(c.status),
              )
              .map((c) => agents.find((a) => a.id === c.agentId)?.handle ?? '')
              .filter(Boolean)
          : undefined;
      const badge: RowBadge | undefined = seg.cont
        ? undefined
        : run?.parentRunId && parentHandle
          ? { kind: 'requested', by: parentHandle }
          : run?.reason === 'chief'
            ? { kind: 'chief' }
            : run?.reason === 'handoff' && by
              ? { kind: 'handoff', by }
              : undefined;
      const { state: liveState, queued: liveQueued } = run
        ? agentStateFor(run.status, run.delta.length > 0, state.flash[runId])
        : { state: 'idle' as AgentState, queued: false };
      const avatarState: AgentState = isHead ? 'done' : liveState;
      const queued = isHead ? false : liveQueued;
      const errorText = isHead
        ? undefined
        : run?.status === 'failed'
          ? runErrorText(run.errorCode, lang)
          : run?.status === 'canceled'
            ? runErrorText('canceled', lang)
            : undefined;
      const message: ChatMessage = {
        id: seg.cont ? `run-${runId}-cont` : `run-${runId}`,
        channelId: run?.channelId ?? authorMsg?.channelId ?? '',
        body: last?.body ?? delta,
        hop: 0,
        createdAt: first ?? (seg.cont ? contTime : trigger?.createdAt) ?? '',
        clientId: null,
        author:
          authorMsg?.author.kind === 'agent'
            ? authorMsg.author
            : {
                kind: 'agent',
                id: run?.agentId ?? '',
                name: agent?.name ?? '…',
                handle: agent?.handle ?? '',
                avatar: agent?.avatar ?? null,
              },
        runId,
        status: 'sent',
      };
      blocks.push({
        time: first ?? (seg.cont ? contTime : trigger?.createdAt) ?? '',
        anchor,
        row: {
          key: seg.cont ? `run:${runId}:cont` : `run:${runId}`,
          message,
          avatarState,
          statusKey: queued ? 'queued' : statusKeyFor(avatarState),
          errorText,
          live: active && !isHead,
          runId,
          runStatus: run?.status,
          waitingFor,
          badge,
          parts,
        },
      });
    }
  }
  // Gatilho que é resposta de outro agente (repasse): o bloco vai para junto da âncora do bloco pai.
  const runOfMessage = new Map(
    state.messages.flatMap((m) => (m.runId ? [[m.id, m.runId] as const] : [])),
  );
  const resolveAnchor = (anchor: string | null): string | null => {
    let id = anchor;
    for (let hops = 0; id && hops < 16; hops++) {
      const parent = runOfMessage.get(id);
      if (!parent) return id;
      id = blocks.find((b) => b.row.runId === parent)?.anchor ?? null;
    }
    return null;
  };
  for (const b of blocks) b.anchor = resolveAnchor(b.anchor);
  blocks.sort((a, b) => cmp(a.time, b.time) || cmp(a.row.key, b.row.key));
  const after = (id: string | null) =>
    blocks.filter((b) => b.anchor === id).map((b) => b.row);

  const rows: ListRow[] = after(null);
  for (const m of plain)
    rows.push(
      {
        key: m.clientId ?? m.id,
        live: false,
        message: m,
        avatarState: 'idle',
        parts: [],
      },
      ...after(m.id),
    );
  return rows;
}
