/**
 * Grafo do editor de workflows (GUI-60). Spec: docs/specs/workflows/03-editor-em-canvas.md.
 * É o estado único do editor: o canvas mexe nele direto e a lista (GUI-51) é derivada dele.
 */
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowLayout,
  WorkflowLimits,
  WorkflowNode,
  WorkflowTrigger,
} from '@agents-yard/protocol';
import {
  definitionToList,
  listToDefinition,
  type StepKind,
  type WorkflowList,
} from './model';
import type { WorkflowStepDTO, WorkflowStepStatus } from './types';

export type Point = { x: number; y: number };
export type NodeKind =
  | StepKind
  | 'forEach'
  | 'subworkflow'
  | 'join'
  | 'decide'
  | 'tool'
  | 'approval'
  | 'message';
export type WorkflowGraph = {
  trigger: WorkflowTrigger;
  limits?: WorkflowLimits;
  errorWorkflowId?: string;
  start: string | null;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  layout: WorkflowLayout;
};
export type ConnectReason = 'self' | 'duplicate' | 'cycle' | 'branch';
export type ConnectResult =
  | { ok: true; graph: WorkflowGraph }
  | { ok: false; reason: ConnectReason };

export const COLUMN = 280;
export const ROW = 150;

export const emptyGraph = (): WorkflowGraph => ({
  trigger: { kind: 'manual' },
  start: null,
  nodes: [],
  edges: [],
  layout: {},
});

/** Arruma em camadas a partir do início os nós sem posição (ou todos, com `all`). */
export function autoLayout(graph: WorkflowGraph, all = false): WorkflowGraph {
  const layout: WorkflowLayout = all ? {} : { ...graph.layout };
  const depth = new Map<string, number>();
  const order: string[] = [];
  const roots = graph.start
    ? [graph.start]
    : graph.nodes
        .filter((n) => !graph.edges.some((e) => e.to === n.id))
        .map((n) => n.id);
  const queue = roots.map((id) => ({ id, d: 0 }));
  while (queue.length) {
    const { id, d } = queue.shift() as { id: string; d: number };
    if (depth.has(id)) continue;
    depth.set(id, d);
    order.push(id);
    for (const e of graph.edges)
      if (e.from === id && !depth.has(e.to)) queue.push({ id: e.to, d: d + 1 });
  }
  let loose = Math.max(-1, ...depth.values()) + 1;
  for (const n of graph.nodes)
    if (!depth.has(n.id)) {
      depth.set(n.id, loose++);
      order.push(n.id);
    }
  const rows = new Map<number, number>();
  for (const id of order) {
    const d = depth.get(id) ?? 0;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    if (!layout[id]) layout[id] = { x: d * COLUMN, y: row * ROW };
  }
  return { ...graph, layout };
}

export function graphFromDefinition(
  definition: WorkflowDefinition,
): WorkflowGraph {
  const ids = new Set(definition.nodes.map((n) => n.id));
  const layout: WorkflowLayout = {};
  for (const [id, p] of Object.entries(definition.layout ?? {}))
    if (ids.has(id)) layout[id] = p;
  return autoLayout({
    trigger: definition.trigger,
    ...(definition.limits ? { limits: definition.limits } : {}),
    ...(definition.errorWorkflowId
      ? { errorWorkflowId: definition.errorWorkflowId }
      : {}),
    start: definition.start,
    nodes: definition.nodes,
    edges: definition.edges,
    layout,
  });
}

/** Grafo → definição (com `layout`). Null quando não há nós. */
export function graphToDefinition(
  graph: WorkflowGraph,
): WorkflowDefinition | null {
  const start = graph.start ?? graph.nodes[0]?.id;
  if (!start) return null;
  const layout: WorkflowLayout = {};
  for (const n of graph.nodes) {
    const p = graph.layout[n.id];
    if (p) layout[n.id] = { x: Math.round(p.x), y: Math.round(p.y) };
  }
  return {
    version: 1,
    trigger: graph.trigger,
    start,
    nodes: graph.nodes,
    edges: graph.edges,
    ...(graph.limits ? { limits: graph.limits } : {}),
    ...(graph.errorWorkflowId
      ? { errorWorkflowId: graph.errorWorkflowId }
      : {}),
    layout,
  };
}

/** A lista do grafo, ou null quando ela não o representa (junção, duas saídas, nó solto). */
export function graphToList(graph: WorkflowGraph): WorkflowList | null {
  if (!graph.nodes.length)
    return {
      trigger: graph.trigger,
      ...(graph.limits ? { limits: graph.limits } : {}),
      steps: [],
    };
  const definition = graphToDefinition(graph);
  return definition ? definitionToList(definition) : null;
}

/** Lista editada → grafo, mantendo as posições dos nós que continuam e posicionando os novos. */
export function graphFromList(
  list: WorkflowList,
  layout: WorkflowLayout,
): WorkflowGraph {
  const definition = listToDefinition(list);
  if (!definition)
    return {
      trigger: list.trigger,
      ...(list.limits ? { limits: list.limits } : {}),
      start: null,
      nodes: [],
      edges: [],
      layout: {},
    };
  return graphFromDefinition({ ...definition, layout });
}

/** Prefixo do id (ids só aceitam minúsculas, dígitos, _ e -). */
const ID_PREFIX: Record<NodeKind, string> = {
  agent: 'agent',
  wait: 'wait',
  condition: 'condition',
  forEach: 'each',
  subworkflow: 'sub',
  join: 'join',
  decide: 'decide',
  tool: 'tool',
  approval: 'approval',
  message: 'message',
};

function freeId(graph: WorkflowGraph, kind: NodeKind) {
  const ids = new Set(graph.nodes.map((n) => n.id));
  const prefix = ID_PREFIX[kind];
  let n = 1;
  while (ids.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

function blankNode(id: string, kind: NodeKind): WorkflowNode {
  if (kind === 'forEach')
    return {
      id,
      type: 'forEach',
      items: 'input.lista',
      workflowId: '',
      concurrency: 3,
    };
  if (kind === 'subworkflow')
    return { id, type: 'subworkflow', workflowId: '' };
  if (kind === 'join') return { id, type: 'join', mode: 'all' };
  if (kind === 'decide')
    return {
      id,
      type: 'decide',
      agentId: '',
      question: '',
      options: [
        { id: 'sim', label: 'Sim' },
        { id: 'nao', label: 'Não' },
      ],
    };
  if (kind === 'tool') return { id, type: 'tool', agentId: '', tool: '' };
  if (kind === 'approval') return { id, type: 'approval', title: '' };
  if (kind === 'message')
    return { id, type: 'message', channel: 'app', to: '', text: '' };
  if (kind === 'agent')
    return { id, type: 'agent', agentId: '', title: '', criteria: [''] };
  if (kind === 'wait')
    return { id, type: 'wait', mode: 'duration', seconds: 3600 };
  return { id, type: 'condition', expression: 'true' };
}

/** Nó novo; sem posição, entra à direita do último. O primeiro nó vira o início. */
export function addNode(
  graph: WorkflowGraph,
  kind: NodeKind,
  at?: Point,
): { graph: WorkflowGraph; id: string } {
  const id = freeId(graph, kind);
  const points = Object.values(graph.layout);
  const place =
    at ??
    (points.length
      ? {
          x: Math.max(...points.map((p) => p.x)) + COLUMN,
          y: points.reduce((s, p) => s + p.y, 0) / points.length,
        }
      : { x: 0, y: 0 });
  return {
    id,
    graph: {
      ...graph,
      start: graph.start ?? id,
      nodes: [...graph.nodes, blankNode(id, kind)],
      layout: { ...graph.layout, [id]: place },
    },
  };
}

/** Saídas com nome do nó (Condição, Decidir com IA, Aprovação); null quando tem uma saída só. */
export function nodeBranches(node: WorkflowNode | undefined): string[] | null {
  if (node?.type === 'condition') return ['true', 'false'];
  if (node?.type === 'decide') return node.options.map((o) => o.id);
  if (node?.type === 'approval') return ['approved', 'denied'];
  return null;
}

/** Id da opção a partir do rótulo: minúsculas sem acento, dígitos e hífen. */
export function optionId(label: string, taken: Set<string>) {
  const base =
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'opcao';
  let id = base === 'error' ? 'erro' : base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Muda o nó; setas de saídas com nome que deixaram de existir caem junto. */
export function updateNode(
  graph: WorkflowGraph,
  id: string,
  patch: Record<string, unknown>,
): WorkflowGraph {
  const before = graph.nodes.find((n) => n.id === id);
  const nodes = graph.nodes.map((n) =>
    n.id === id ? ({ ...n, ...patch } as WorkflowNode) : n,
  );
  const after = nodes.find((n) => n.id === id);
  // Renomear uma saída do Decidir (mesma posição) leva a seta junto.
  const renamed = new Map<string, string>();
  if (
    before?.type === 'decide' &&
    after?.type === 'decide' &&
    before.options.length === after.options.length
  )
    before.options.forEach((o, i) => {
      const next = after.options[i]?.id;
      if (next && next !== o.id) renamed.set(o.id, next);
    });
  const moved = renamed.size
    ? graph.edges.map((e) =>
        e.from === id && e.branch && renamed.has(e.branch)
          ? { ...e, branch: renamed.get(e.branch) as string }
          : e,
      )
    : graph.edges;
  const branches = nodeBranches(after);
  const edges = branches
    ? moved.filter(
        (e) =>
          e.from !== id ||
          e.branch === 'error' ||
          (e.branch !== undefined && branches.includes(e.branch)),
      )
    : moved;
  return { ...graph, nodes, edges };
}

export function moveNode(
  graph: WorkflowGraph,
  id: string,
  to: Point,
): WorkflowGraph {
  return { ...graph, layout: { ...graph.layout, [id]: to } };
}

export function setStart(graph: WorkflowGraph, id: string): WorkflowGraph {
  return graph.nodes.some((n) => n.id === id) ? { ...graph, start: id } : graph;
}

/** Apaga o nó e suas arestas; se era o início, o papel passa a um nó sem entrada. */
export function removeNode(graph: WorkflowGraph, id: string): WorkflowGraph {
  const nodes = graph.nodes.filter((n) => n.id !== id);
  const edges = graph.edges.filter((e) => e.from !== id && e.to !== id);
  const { [id]: _gone, ...layout } = graph.layout;
  let start = graph.start;
  if (start === id)
    start =
      (nodes.find((n) => !edges.some((e) => e.to === n.id)) ?? nodes[0])?.id ??
      null;
  return { ...graph, start, nodes, edges, layout };
}

function reaches(edges: WorkflowEdge[], from: string, target: string) {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop() as string;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}

/** Liga dois nós. Nós com saídas com nome exigem uma delas e aceitam uma aresta por saída; os outros não têm ramo. */
export function connect(
  graph: WorkflowGraph,
  edge: WorkflowEdge,
): ConnectResult {
  if (edge.from === edge.to) return { ok: false, reason: 'self' };
  const source = graph.nodes.find((n) => n.id === edge.from);
  const isError = edge.branch === 'error';
  const named = isError ? null : nodeBranches(source);
  const isCondition = !!named;
  if (
    isError
      ? source?.onError !== 'continue'
      : named
        ? !edge.branch || !named.includes(edge.branch)
        : !!edge.branch
  )
    return { ok: false, reason: 'branch' };
  if (
    graph.edges.some(
      (e) =>
        e.from === edge.from &&
        (e.to === edge.to ||
          ((isCondition || isError) && e.branch === edge.branch)),
    )
  )
    return { ok: false, reason: 'duplicate' };
  if (reaches(graph.edges, edge.to, edge.from))
    return { ok: false, reason: 'cycle' };
  const clean: WorkflowEdge = edge.branch
    ? { from: edge.from, to: edge.to, branch: edge.branch }
    : { from: edge.from, to: edge.to };
  return { ok: true, graph: { ...graph, edges: [...graph.edges, clean] } };
}

export function disconnect(
  graph: WorkflowGraph,
  edge: WorkflowEdge,
): WorkflowGraph {
  return {
    ...graph,
    edges: graph.edges.filter(
      (e) =>
        !(e.from === edge.from && e.to === edge.to && e.branch === edge.branch),
    ),
  };
}

/** Estado de cada nó = status do passo de maior `seq` daquele nó. */
export function nodeStatuses(
  steps: Pick<WorkflowStepDTO, 'nodeId' | 'seq' | 'status'>[],
): Record<string, WorkflowStepStatus> {
  const best = new Map<string, { seq: number; status: WorkflowStepStatus }>();
  for (const s of steps) {
    const cur = best.get(s.nodeId);
    if (!cur || s.seq > cur.seq)
      best.set(s.nodeId, { seq: s.seq, status: s.status });
  }
  return Object.fromEntries([...best].map(([id, v]) => [id, v.status]));
}

export const edgeKey = (e: WorkflowEdge) =>
  `${e.from}->${e.to}${e.branch ? `:${e.branch}` : ''}`;
