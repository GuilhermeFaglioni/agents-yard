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
  type ListStep,
  listToDefinition,
  type StepKind,
  type WorkflowList,
} from './model';
import type { WorkflowStepDTO, WorkflowStepStatus } from './types';

export type Point = { x: number; y: number };
export type WorkflowGraph = {
  trigger: WorkflowTrigger;
  limits?: WorkflowLimits;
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

function freeId(graph: WorkflowGraph, kind: StepKind) {
  const ids = new Set(graph.nodes.map((n) => n.id));
  let n = 1;
  while (ids.has(`${kind}-${n}`)) n++;
  return `${kind}-${n}`;
}

function blankNode(id: string, kind: StepKind): WorkflowNode {
  if (kind === 'agent')
    return { id, type: 'agent', agentId: '', title: '', criteria: [''] };
  if (kind === 'wait')
    return { id, type: 'wait', mode: 'duration', seconds: 3600 };
  return { id, type: 'condition', expression: 'true' };
}

/** Nó novo; sem posição, entra à direita do último. O primeiro nó vira o início. */
export function addNode(
  graph: WorkflowGraph,
  kind: StepKind,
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

export function updateNode(
  graph: WorkflowGraph,
  id: string,
  patch: Partial<Omit<ListStep, 'id' | 'type' | 'yes' | 'no'>>,
): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((n) =>
      n.id === id ? ({ ...n, ...patch } as WorkflowNode) : n,
    ),
  };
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

/** Liga dois nós. Condição exige ramo e aceita uma aresta por ramo; os outros não têm ramo. */
export function connect(
  graph: WorkflowGraph,
  edge: WorkflowEdge,
): ConnectResult {
  if (edge.from === edge.to) return { ok: false, reason: 'self' };
  const source = graph.nodes.find((n) => n.id === edge.from);
  const isCondition = source?.type === 'condition';
  if (isCondition !== !!edge.branch) return { ok: false, reason: 'branch' };
  if (
    graph.edges.some(
      (e) =>
        e.from === edge.from &&
        (e.to === edge.to || (isCondition && e.branch === edge.branch)),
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
