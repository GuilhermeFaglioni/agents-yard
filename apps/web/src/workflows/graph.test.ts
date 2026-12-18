/** Spec: docs/specs/workflows/03-editor-em-canvas.md (A1–A3, A5). */
import { describe, expect, it } from 'bun:test';
import { validateWorkflowDefinition } from '@agents-yard/protocol';
import {
  addNode,
  connect,
  emptyGraph,
  graphFromList,
  graphToDefinition,
  graphToList,
  nodeStatuses,
  removeNode,
  updateNode,
  type WorkflowGraph,
} from './graph';
import {
  addStep,
  listToDefinition,
  newStep,
  updateStep,
  type WorkflowList,
} from './model';
import type { WorkflowStepDTO } from './types';

function must(result: ReturnType<typeof connect>): WorkflowGraph {
  if (!result.ok) throw new Error(result.reason);
  return result.graph;
}

/** Agente → Condição; sim: Agente; não: Esperar, montado no grafo. */
function exampleGraph() {
  let g = emptyGraph();
  let a: string;
  let c: string;
  let yes: string;
  let no: string;
  ({ graph: g, id: a } = addNode(g, 'agent'));
  ({ graph: g, id: c } = addNode(g, 'condition'));
  ({ graph: g, id: yes } = addNode(g, 'agent'));
  ({ graph: g, id: no } = addNode(g, 'wait'));
  g = updateNode(g, a, {
    agentId: 'ag1',
    title: 'Pesquisar',
    criteria: ['ok'],
  });
  g = updateNode(g, c, { expression: 'output.ok == true' });
  g = updateNode(g, yes, {
    agentId: 'ag1',
    title: 'Publicar',
    criteria: ['ok'],
  });
  g = must(connect(g, { from: a, to: c }));
  g = must(connect(g, { from: c, to: yes, branch: 'true' }));
  g = must(connect(g, { from: c, to: no, branch: 'false' }));
  return { g, a, c, yes, no };
}

/** O mesmo exemplo montado pelo editor em lista (GUI-51). */
function exampleList(): WorkflowList {
  let list: WorkflowList = { trigger: { kind: 'manual' }, steps: [] };
  const a = newStep(list, 'agent');
  list = addStep(list, null, a);
  const c = newStep(list, 'condition');
  list = addStep(list, null, c);
  const yes = newStep(list, 'agent');
  list = addStep(list, { stepId: c.id, branch: 'yes' }, yes);
  list = addStep(list, { stepId: c.id, branch: 'no' }, newStep(list, 'wait'));
  list = updateStep(list, a.id, {
    agentId: 'ag1',
    title: 'Pesquisar',
    criteria: ['ok'],
  });
  list = updateStep(list, c.id, { expression: 'output.ok == true' });
  list = updateStep(list, yes.id, {
    agentId: 'ag1',
    title: 'Publicar',
    criteria: ['ok'],
  });
  return list;
}

describe('grafo do canvas', () => {
  it('A1: o exemplo montado no grafo gera definição válida e a mesma lista do editor em lista', () => {
    const { g, a } = exampleGraph();
    const definition = graphToDefinition(g);
    expect(definition).not.toBeNull();
    if (!definition) return;
    const checked = validateWorkflowDefinition(definition);
    expect(checked.ok).toBe(true);
    expect(definition.start).toBe(a);
    expect(Object.keys(definition.layout ?? {}).sort()).toEqual(
      definition.nodes.map((n) => n.id).sort(),
    );
    const fromGraph = graphToList(g);
    expect(fromGraph).toEqual(exampleList());
    const { layout: _layout, ...rest } = definition;
    expect(rest).toEqual(listToDefinition(exampleList()) as typeof rest);
  });

  it('A2: editar pela lista mantém as posições antigas e posiciona o novo passo', () => {
    const { g, a, c } = exampleGraph();
    const moved = { ...g, layout: { ...g.layout, [a]: { x: 40, y: 400 } } };
    const list = graphToList(moved);
    if (!list) throw new Error('lista esperada');
    const extra = newStep(list, 'wait');
    const next = graphFromList(
      addStep(list, { stepId: c, branch: 'yes' }, extra),
      moved.layout,
    );
    expect(next.layout[a]).toEqual({ x: 40, y: 400 });
    expect(next.layout[c]).toEqual(moved.layout[c] as { x: number; y: number });
    const placed = next.layout[extra.id];
    expect(
      placed && Number.isFinite(placed.x) && Number.isFinite(placed.y),
    ).toBe(true);
  });

  it('A3: recusa laço, aresta repetida, ciclo e Condição sem ramo; apagar o início apaga as arestas', () => {
    const { g, a, c, yes } = exampleGraph();
    expect(connect(g, { from: a, to: a })).toEqual({
      ok: false,
      reason: 'self',
    });
    expect(connect(g, { from: a, to: c })).toEqual({
      ok: false,
      reason: 'duplicate',
    });
    expect(connect(g, { from: yes, to: a })).toEqual({
      ok: false,
      reason: 'cycle',
    });
    expect(connect(g, { from: c, to: a })).toEqual({
      ok: false,
      reason: 'branch',
    });
    expect(connect(g, { from: a, to: yes, branch: 'true' })).toEqual({
      ok: false,
      reason: 'branch',
    });
    const without = removeNode(g, a);
    expect(without.nodes.some((n) => n.id === a)).toBe(false);
    expect(without.edges.some((e) => e.from === a || e.to === a)).toBe(false);
    expect(without.start).toBe(c);
    expect(without.layout[a]).toBeUndefined();
  });

  it('A3: um nó comum pode abrir duas setas e duas setas podem chegar no mesmo nó (a lista fica só leitura)', () => {
    const { g, a, yes, no } = exampleGraph();
    const joined = must(connect(g, { from: no, to: yes }));
    expect(graphToList(joined)).toBeNull();
    const fanned = must(connect(g, { from: a, to: yes }));
    expect(graphToList(fanned)).toBeNull();
    expect(validateWorkflowDefinition(graphToDefinition(joined)).ok).toBe(true);
  });

  it('A5: o estado do nó vem do passo de maior seq daquele nó', () => {
    const step = (
      nodeId: string,
      seq: number,
      status: WorkflowStepDTO['status'],
    ) => ({ id: `s${seq}`, nodeId, seq, status }) as WorkflowStepDTO;
    expect(
      nodeStatuses([
        step('a', 1, 'failed'),
        step('b', 2, 'waiting'),
        step('a', 3, 'succeeded'),
      ]),
    ).toEqual({ a: 'succeeded', b: 'waiting' });
    expect(nodeStatuses([])).toEqual({});
  });
});
