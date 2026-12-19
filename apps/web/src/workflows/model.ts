/**
 * Editor em lista dos workflows (GUI-51). Spec: docs/specs/workflows/02-editor-em-lista.md.
 * A lista é uma sequência de passos; uma Condição fica sempre no fim da sua lista e leva o resto nos ramos.
 */
import type {
  WorkflowAgentNode,
  WorkflowConditionNode,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowForEachNode,
  WorkflowJoinNode,
  WorkflowLimits,
  WorkflowMessageNode,
  WorkflowNode,
  WorkflowSubworkflowNode,
  WorkflowToolNode,
  WorkflowTrigger,
  WorkflowWaitNode,
} from '@agents-yard/protocol';

export type ListCondition = WorkflowConditionNode & {
  yes: ListStep[];
  no: ListStep[];
};
export type ListStep =
  | WorkflowAgentNode
  | WorkflowWaitNode
  | WorkflowForEachNode
  | WorkflowSubworkflowNode
  | WorkflowJoinNode
  | WorkflowToolNode
  | WorkflowMessageNode
  | ListCondition;
export type WorkflowList = {
  trigger: WorkflowTrigger;
  limits?: WorkflowLimits;
  steps: ListStep[];
};
export type StepKind = 'agent' | 'wait' | 'condition';
export type BranchRef = { stepId: string; branch: 'yes' | 'no' } | null;

function walk(steps: ListStep[], visit: (step: ListStep) => void) {
  for (const step of steps) {
    visit(step);
    if (step.type === 'condition') {
      walk(step.yes, visit);
      walk(step.no, visit);
    }
  }
}

/** Passo novo com id livre no formato `<tipo>-<n>`. */
export function newStep(list: WorkflowList, kind: 'agent'): WorkflowAgentNode;
export function newStep(list: WorkflowList, kind: 'wait'): WorkflowWaitNode;
export function newStep(list: WorkflowList, kind: 'condition'): ListCondition;
export function newStep(list: WorkflowList, kind: StepKind): ListStep;
export function newStep(list: WorkflowList, kind: StepKind): ListStep {
  const ids = new Set<string>();
  walk(list.steps, (step) => ids.add(step.id));
  let n = 1;
  while (ids.has(`${kind}-${n}`)) n++;
  const id = `${kind}-${n}`;
  if (kind === 'agent')
    return { id, type: 'agent', agentId: '', title: '', criteria: [''] };
  if (kind === 'wait')
    return { id, type: 'wait', mode: 'duration', seconds: 3600 };
  return { id, type: 'condition', expression: 'true', yes: [], no: [] };
}

/** Aplica `change` à lista que contém o alvo (null = lista raiz). Devolve a lista original se nada mudou. */
function mapLists(
  steps: ListStep[],
  target: (list: ListStep[], owner: BranchRef) => ListStep[] | null,
  owner: BranchRef = null,
): ListStep[] | null {
  const own = target(steps, owner);
  if (own) return own;
  let changed = false;
  const next = steps.map((step) => {
    if (step.type !== 'condition') return step;
    const yes = mapLists(step.yes, target, { stepId: step.id, branch: 'yes' });
    const no = mapLists(step.no, target, { stepId: step.id, branch: 'no' });
    if (!yes && !no) return step;
    changed = true;
    return { ...step, yes: yes ?? step.yes, no: no ?? step.no };
  });
  return changed ? next : null;
}

const endsWithCondition = (steps: ListStep[]) =>
  steps.at(-1)?.type === 'condition';

function withSteps(list: WorkflowList, steps: ListStep[] | null) {
  return steps ? { ...list, steps } : list;
}

export function addStep(
  list: WorkflowList,
  where: BranchRef,
  step: ListStep,
): WorkflowList {
  return withSteps(
    list,
    mapLists(list.steps, (steps, owner) => {
      const here =
        where === null
          ? owner === null
          : owner?.stepId === where.stepId && owner.branch === where.branch;
      if (!here || endsWithCondition(steps)) return null;
      return [...steps, step];
    }),
  );
}

export function removeStep(list: WorkflowList, id: string): WorkflowList {
  return withSteps(
    list,
    mapLists(list.steps, (steps) =>
      steps.some((s) => s.id === id) ? steps.filter((s) => s.id !== id) : null,
    ),
  );
}

export function moveStep(
  list: WorkflowList,
  id: string,
  direction: -1 | 1,
): WorkflowList {
  return withSteps(
    list,
    mapLists(list.steps, (steps) => {
      const i = steps.findIndex((s) => s.id === id);
      const j = i + direction;
      if (i < 0 || j < 0 || j >= steps.length) return null;
      if (steps[i]?.type === 'condition' || steps[j]?.type === 'condition')
        return null;
      const next = [...steps];
      [next[i], next[j]] = [next[j] as ListStep, next[i] as ListStep];
      return next;
    }),
  );
}

export function updateStep(
  list: WorkflowList,
  id: string,
  patch: Record<string, unknown>,
): WorkflowList {
  return withSteps(
    list,
    mapLists(list.steps, (steps) =>
      steps.some((s) => s.id === id)
        ? steps.map((s) => (s.id === id ? ({ ...s, ...patch } as ListStep) : s))
        : null,
    ),
  );
}

function plain(step: ListStep): WorkflowNode {
  if (step.type !== 'condition') return step;
  const { yes: _yes, no: _no, ...node } = step;
  return node;
}

/** Lista → definição. Null quando não há passos. */
export function listToDefinition(
  list: WorkflowList,
): WorkflowDefinition | null {
  const first = list.steps[0];
  if (!first) return null;
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];
  const emit = (steps: ListStep[]) => {
    steps.forEach((step, i) => {
      nodes.push(plain(step));
      const next = steps[i + 1];
      if (next) edges.push({ from: step.id, to: next.id });
      if (step.type === 'condition') {
        const yes = step.yes[0];
        const no = step.no[0];
        if (yes) edges.push({ from: step.id, to: yes.id, branch: 'true' });
        if (no) edges.push({ from: step.id, to: no.id, branch: 'false' });
        emit(step.yes);
        emit(step.no);
      }
    });
  };
  emit(list.steps);
  return {
    version: 1,
    trigger: list.trigger,
    start: first.id,
    nodes,
    edges,
    ...(list.limits ? { limits: list.limits } : {}),
  };
}

/** Definição → lista; null quando o grafo tem junção, ciclo, nó solto ou mais de uma saída simples. */
export function definitionToList(
  definition: WorkflowDefinition,
): WorkflowList | null {
  const byId = new Map(definition.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, number>();
  for (const edge of definition.edges)
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  if ([...incoming.values()].some((n) => n > 1)) return null;
  if (incoming.get(definition.start)) return null;
  const seen = new Set<string>();
  const chain = (id: string | undefined): ListStep[] | null => {
    const steps: ListStep[] = [];
    let current = id;
    while (current) {
      const node = byId.get(current);
      if (!node || seen.has(current)) return null;
      seen.add(current);
      const out = definition.edges.filter((e) => e.from === current);
      // Porta de erro (GUI-52) não cabe na lista.
      if (out.some((e) => e.branch === 'error')) return null;
      // Saídas com nome além de Sim/Não (Decidir com IA, Aprovação) só cabem no canvas.
      if (node.type === 'decide' || node.type === 'approval') return null;
      if (node.type === 'condition') {
        if (out.some((e) => !e.branch)) return null;
        const yes = chain(out.find((e) => e.branch === 'true')?.to);
        const no = chain(out.find((e) => e.branch === 'false')?.to);
        if (!yes || !no) return null;
        steps.push({ ...node, yes, no });
        return steps;
      }
      if (out.length > 1) return null;
      steps.push(node);
      current = out[0]?.to;
    }
    return steps;
  };
  const steps = chain(definition.start);
  if (!steps || seen.size !== definition.nodes.length) return null;
  return {
    trigger: definition.trigger,
    ...(definition.limits ? { limits: definition.limits } : {}),
    steps,
  };
}
