/** Spec: docs/specs/workflows/02-editor-em-lista.md */
import { describe, expect, it } from 'bun:test';
import {
  validateWorkflowDefinition,
  type WorkflowDefinition,
} from '@agents-yard/protocol';
import {
  addStep,
  definitionToList,
  listToDefinition,
  moveStep,
  newStep,
  removeStep,
  updateStep,
  type WorkflowList,
} from './model';

function sample(): WorkflowList {
  let list: WorkflowList = { trigger: { kind: 'manual' }, steps: [] };
  list = addStep(list, null, {
    ...newStep(list, 'agent'),
    agentId: 'ag1',
    title: 'Pesquisar preços',
    criteria: ['Lista com 3 preços'],
  });
  list = addStep(list, null, {
    ...newStep(list, 'condition'),
    expression: 'steps["agent-1"].output.status == "done"',
  });
  list = addStep(
    list,
    { stepId: 'condition-1', branch: 'yes' },
    {
      ...newStep(list, 'agent'),
      agentId: 'ag1',
      title: 'Resumir',
      criteria: ['Resumo curto'],
    },
  );
  list = addStep(
    list,
    { stepId: 'condition-1', branch: 'no' },
    newStep(list, 'wait'),
  );
  return list;
}

describe('A1: lista ↔ definição', () => {
  it('Agente → Condição (sim: Agente; não: Esperar) vira definição válida e volta igual', () => {
    const list = sample();
    const definition = listToDefinition(list);
    expect(definition).not.toBeNull();
    const checked = validateWorkflowDefinition(definition);
    expect(checked.ok).toBe(true);
    expect((definition as WorkflowDefinition).start).toBe('agent-1');
    expect((definition as WorkflowDefinition).edges).toEqual([
      { from: 'agent-1', to: 'condition-1' },
      { from: 'condition-1', to: 'agent-2', branch: 'true' },
      { from: 'condition-1', to: 'wait-1', branch: 'false' },
    ]);
    expect(definitionToList(definition as WorkflowDefinition)).toEqual(list);
  });

  it('não aceita passo depois de uma Condição no mesmo nível', () => {
    const list = sample();
    const after = addStep(list, null, newStep(list, 'agent'));
    expect(after).toBe(list);
  });
});

describe('A2: reordenar, configurar e remover', () => {
  it('move passos, mantém a Condição no fim e leva os ramos junto ao remover', () => {
    let list: WorkflowList = { trigger: { kind: 'manual' }, steps: [] };
    list = addStep(list, null, { ...newStep(list, 'agent'), title: 'A' });
    list = addStep(list, null, newStep(list, 'wait'));
    list = addStep(list, null, newStep(list, 'condition'));
    list = moveStep(list, 'wait-1', -1);
    expect(list.steps.map((s) => s.id)).toEqual([
      'wait-1',
      'agent-1',
      'condition-1',
    ]);
    expect(moveStep(list, 'condition-1', -1)).toBe(list);
    expect(moveStep(list, 'agent-1', 1)).toBe(list);
    list = updateStep(list, 'agent-1', { title: 'B' });
    expect(list.steps[1]).toMatchObject({ id: 'agent-1', title: 'B' });
    list = addStep(
      list,
      { stepId: 'condition-1', branch: 'yes' },
      newStep(list, 'agent'),
    );
    expect(newStep(list, 'agent').id).toBe('agent-3');
    list = removeStep(list, 'condition-1');
    expect(list.steps.map((s) => s.id)).toEqual(['wait-1', 'agent-1']);
  });
});

describe('A3: definição que a lista não representa', () => {
  it('junção (dois nós para o mesmo) devolve null', () => {
    const definition: WorkflowDefinition = {
      version: 1,
      trigger: { kind: 'manual' },
      start: 'c',
      nodes: [
        { id: 'c', type: 'condition', expression: 'true' },
        { id: 'a', type: 'wait', mode: 'duration', seconds: 60 },
        { id: 'b', type: 'wait', mode: 'duration', seconds: 60 },
        { id: 'd', type: 'wait', mode: 'duration', seconds: 60 },
      ],
      edges: [
        { from: 'c', to: 'a', branch: 'true' },
        { from: 'c', to: 'b', branch: 'false' },
        { from: 'a', to: 'd' },
        { from: 'b', to: 'd' },
      ],
    };
    expect(definitionToList(definition)).toBeNull();
  });
});
