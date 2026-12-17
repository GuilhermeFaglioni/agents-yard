import type { AgentState } from '@agents-yard/ui';
import { channelDisplayOf } from '../tasks/channelDisplay';
import { followUpOf, hiddenByFollowUp } from '../tasks/followUp';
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
  | { kind: 'requested'; by: string }
  | { kind: 'message' };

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
  /** Mensagem âncora de uma tarefa: a linha vira o cartão da tarefa (passo 4). */
  taskId?: string | undefined;
  /** Cartão reenviado quando a raiz fecha: status final do cartão. */
  taskRef?: { id: string; status: 'done' | 'blocked' | 'canceled' } | undefined;
  /** Execução ainda ativa. */
  live: boolean;
  runId?: string | undefined;
  runStatus?: RunView['status'] | undefined;
  /** Handles das filhas ativas enquanto a execução está em `waiting_agents`. */
  waitingFor?: string[] | undefined;
  badge?: RowBadge | undefined;
  /** Execução ativa sem nada visível: renderiza só uma linha compacta de atividade. */
  activity?: boolean | undefined;
  /** Execução de tarefa com acompanhamento reduzido: o canal mostra a linha "só resultado" (R12). */
  silent?: boolean | undefined;
  /** Conteúdo do bloco da execução: passos → cartões → texto, por trecho (vazio em mensagens comuns). */
  parts: RowPart[];
};

type Item =
  | { t: string; kind: 'step'; step: StepDTO }
  | { t: string; kind: 'approval'; approval: ApprovalDTO }
  | { t: string; kind: 'question'; question: QuestionDTO };

const isHiddenTool = (name: string | null, ok?: boolean | null) =>
  !!name &&
  (name.endsWith('stay_silent') ||
    name.endsWith('__delegate') ||
    (name.endsWith('__send_message') && ok !== false));

/** Oculta silêncio e as chamadas MCP de delegar (+ resultados pareados por toolUseId); o passo `delegate` aparece. */
function visibleSteps(steps: StepDTO[]): StepDTO[] {
  const hidden = new Set<string>();
  // send_message com falha (tool_result ok:false) fica visível, chamada e resultado
  const failed = new Set(
    steps
      .filter((s) => s.kind === 'tool_result' && s.ok === false && s.toolUseId)
      .map((s) => s.toolUseId as string),
  );
  const hide = (s: StepDTO) =>
    isHiddenTool(s.name) &&
    !(
      s.name?.endsWith('__send_message') &&
      s.toolUseId &&
      failed.has(s.toolUseId)
    );
  for (const s of steps)
    if (s.kind === 'tool_call' && hide(s) && s.toolUseId)
      hidden.add(s.toolUseId);
  return steps.filter((s) => {
    if (s.kind === 'silent') return false;
    if (s.kind === 'tool_call') return !hide(s);
    if (s.kind === 'tool_result')
      return !(s.toolUseId && hidden.has(s.toolUseId)) && !hide(s);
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
 * Como uma mensagem de tarefa aparece no canal (run sem impedimento): card, linha de texto ou nada.
 * Âncora = criação; conclusão = mensagem com `taskRef`. Impedimento (bloqueio) sempre aparece como card.
 */
function taskMessageView(
  m: ChatMessage,
  state: ChannelState,
): 'card' | 'text' | 'drop' {
  if (m.author.kind !== 'system' || !m.taskId || m.metadata) return 'card';
  const task = state.tasks[m.taskId];
  if (!task) return 'card';
  const mode = channelDisplayOf(task);
  if (!m.taskRef) return mode === 'running' ? 'card' : 'drop';
  if (m.taskRef.status === 'blocked')
    return mode === 'running' ? 'drop' : 'card';
  if (mode === 'done') return 'card';
  if (mode === 'message') return 'text';
  return 'drop';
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
    if (m.runId && !m.sentByTask)
      msgsByRun.set(m.runId, [...(msgsByRun.get(m.runId) ?? []), m]);
  const runIds = new Set<string>([
    ...msgsByRun.keys(),
    ...Object.keys(state.runs),
    ...Object.keys(state.steps),
    ...Object.values(state.approvals).map((a) => a.runId),
    ...Object.values(state.questions).map((q) => q.runId),
  ]);

  type Block = {
    row: ListRow;
    time: string;
    anchor: string | null;
    runId: string | undefined;
    cont: boolean;
    /** Gatilho conhecido: ordena irmãs pela ordem de criação, não pelo conteúdo. */
    triggerTime: string;
  };
  const blocks: Block[] = [];
  // `sentByTask`: enviada via send_message numa execução de tarefa; é mensagem própria, não resposta da run.
  // Mensagem enviada por send_message é o entregável da tarefa: aparece no canal mesmo em check-ups e só
  // resultado. O que o modo esconde é a transcrição (passos e mensagens intermediárias) da execução.
  const plain = state.messages.filter(
    (m) =>
      (!m.runId || !!m.sentByTask) &&
      (!!m.sentByTask || !hiddenByFollowUp(m, state.tasks[m.taskId ?? ''])),
  );
  const isTerminal = (st: string | undefined) =>
    st === 'done' || st === 'failed' || st === 'canceled';
  for (const runId of runIds) {
    const run = state.runs[runId];
    // R12: em check-ups e só resultado, a execução da tarefa mostra só o resultado final (mensagem final de uma
    // execução terminada), aprovações, perguntas e erro; passos e mensagens intermediárias ficam só na tarefa.
    const followUpTask =
      state.tasks[
        run?.taskId ?? msgsByRun.get(runId)?.find((m) => m.taskId)?.taskId ?? ''
      ];
    // Transcrição da execução: só aparece em "enquanto executa" e com acompanhamento ao vivo.
    const silent =
      !!followUpTask &&
      (followUpOf(followUpTask).mode !== 'live' ||
        channelDisplayOf(followUpTask) !== 'running');
    const runMsgs = msgsByRun.get(runId) ?? [];
    const allMsgs = silent ? [] : runMsgs;
    const allSteps = silent ? [] : visibleSteps(state.steps[runId] ?? []);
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
      const delta =
        run && run.status !== 'done' && !isHead && !silent ? run.delta : '';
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
        : run?.reason === 'message'
          ? { kind: 'message' }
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
      // bloco anterior à retomada: estático (a mãe já não anima ali; quem trabalha é a continuação)
      // GUI-24: pedido de ajuda (waiting_human) aparece como bloqueado na mensagem
      const helpNeeded = !isHead && run?.status === 'waiting_human';
      const avatarState: AgentState = isHead
        ? 'idle'
        : helpNeeded
          ? 'blocked'
          : liveState;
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
      const hasVisible = parts.length > 0 || !!errorText;
      blocks.push({
        runId,
        cont: seg.cont,
        triggerTime: trigger?.createdAt ?? '',
        time: first ?? (seg.cont ? contTime : trigger?.createdAt) ?? '',
        anchor,
        row: {
          key: seg.cont ? `run:${runId}:cont` : `run:${runId}`,
          message,
          avatarState,
          statusKey: queued
            ? 'queued'
            : helpNeeded
              ? 'live_blocked'
              : statusKeyFor(avatarState),
          errorText,
          live: active && !isHead,
          runId,
          runStatus: run?.status,
          waitingFor,
          badge,
          silent:
            (silent && channelDisplayOf(followUpTask ?? {}) !== 'hidden') ||
            undefined,
          activity:
            active &&
            !isHead &&
            !hasVisible &&
            (run?.status === 'queued' || run?.status === 'running'),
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
  // Ordem estável: filhas (parentRunId) ficam logo após o bloco original da mãe, na ordem em que
  // foram delegadas; a continuação da mãe vem depois das filhas. Independe de timestamps de conteúdo.
  const runOrder = new Map(Object.keys(state.runs).map((id, i) => [id, i]));
  const delegateOrder = new Map<string, number>();
  for (const [rid, list] of Object.entries(state.steps))
    for (const st of list)
      if (st.kind === 'delegate' && st.childRunId && st.runId === rid)
        delegateOrder.set(st.childRunId, st.seq);
  const withBlocks = new Set(blocks.map((b) => b.runId));
  const parentOf = (rid: string | undefined) => {
    const p = rid ? state.runs[rid]?.parentRunId : undefined;
    return p && withBlocks.has(p) ? p : undefined;
  };
  const childOrder = (a: string, b: string) =>
    (delegateOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
      (delegateOrder.get(b) ?? Number.MAX_SAFE_INTEGER) ||
    (runOrder.get(a) ?? 0) - (runOrder.get(b) ?? 0) ||
    cmp(a, b);
  const unitRows = (rid: string): ListRow[] => {
    const mine = blocks.filter((b) => b.runId === rid);
    const kids = [...withBlocks]
      .filter((x): x is string => !!x && parentOf(x) === rid)
      .sort(childOrder);
    return [
      ...mine.filter((b) => !b.cont).map((b) => b.row),
      ...kids.flatMap(unitRows),
      ...mine.filter((b) => b.cont).map((b) => b.row),
    ];
  };
  const tops = blocks
    .filter(
      (b) =>
        !parentOf(b.runId) &&
        (!b.cont || !blocks.some((h) => h.runId === b.runId && !h.cont)),
    )
    .sort(
      (a, b) =>
        cmp(a.triggerTime || a.time, b.triggerTime || b.time) ||
        (runOrder.get(a.runId ?? '') ?? 0) -
          (runOrder.get(b.runId ?? '') ?? 0) ||
        cmp(a.time, b.time) ||
        cmp(a.row.key, b.row.key),
    );
  const anchorOf = new Map<string | null, ListRow[]>();
  for (const b of tops)
    anchorOf.set(b.anchor, [
      ...(anchorOf.get(b.anchor) ?? []),
      ...(b.runId ? unitRows(b.runId) : [b.row]),
    ]);
  const after = (id: string | null) => anchorOf.get(id) ?? [];

  const rows: ListRow[] = after(null);
  for (const m of plain) {
    const view = taskMessageView(m, state);
    if (view === 'drop') {
      rows.push(...after(m.id));
      continue;
    }
    rows.push(
      {
        key: m.clientId ?? m.id,
        taskId: view === 'card' ? (m.taskId ?? undefined) : undefined,
        taskRef: m.taskRef ?? undefined,
        live: false,
        message: m,
        avatarState: 'idle',
        parts: [],
      },
      ...after(m.id),
    );
  }
  return rows;
}
