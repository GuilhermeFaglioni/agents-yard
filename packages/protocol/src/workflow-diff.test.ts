import { describe, expect, it } from 'bun:test';
import {
  validateWorkflowDefinition,
  type WorkflowDefinition,
} from './workflow';
import {
  diffWorkflowDefinitions,
  isEmptyWorkflowDiff,
  WORKFLOW_NODE_CATALOG,
  workflowLeadExample,
} from './workflow-diff';

const base: WorkflowDefinition = {
  version: 1,
  trigger: { kind: 'manual' },
  start: 'a',
  nodes: [
    {
      id: 'a',
      type: 'agent',
      agentId: 'ag-1',
      title: 'Pesquisar',
      criteria: ['Lista pronta'],
    },
    { id: 'b', type: 'wait', mode: 'duration', seconds: 60 },
  ],
  edges: [{ from: 'a', to: 'b' }],
};

describe('diffWorkflowDefinitions (GUI-61)', () => {
  it('A1: definições iguais dão diferença vazia, mesmo com layout diferente', () => {
    const diff = diffWorkflowDefinitions(base, {
      ...base,
      layout: { a: { x: 10, y: 20 } },
    });
    expect(isEmptyWorkflowDiff(diff)).toBe(true);
  });

  it('A1: aponta nós adicionados, removidos e alterados, ligações e gatilho', () => {
    const next: WorkflowDefinition = {
      ...base,
      trigger: {
        kind: 'cron',
        cron: '0 9 * * 1',
        timezone: 'America/Sao_Paulo',
      },
      nodes: [
        {
          id: 'a',
          type: 'agent',
          agentId: 'ag-1',
          title: 'Pesquisar concorrentes',
          criteria: ['Lista pronta'],
        },
        {
          id: 'c',
          type: 'message',
          channel: 'app',
          to: 'vendas',
          text: 'Pronto',
        },
      ],
      edges: [{ from: 'a', to: 'c' }],
    };
    const diff = diffWorkflowDefinitions(base, next);
    expect(diff.addedNodes.map((n) => n.id)).toEqual(['c']);
    expect(diff.removedNodes.map((n) => n.id)).toEqual(['b']);
    expect(diff.changedNodes).toEqual([
      { id: 'a', type: 'agent', fields: ['title'] },
    ]);
    expect(diff.addedEdges).toEqual([{ from: 'a', to: 'c' }]);
    expect(diff.removedEdges).toEqual([{ from: 'a', to: 'b' }]);
    expect(diff.triggerChanged).toBe(true);
    expect(isEmptyWorkflowDiff(diff)).toBe(false);
  });

  it('A1: sem versão atual, tudo conta como adicionado', () => {
    const diff = diffWorkflowDefinitions(null, base);
    expect(diff.addedNodes).toHaveLength(2);
    expect(diff.addedEdges).toHaveLength(1);
    expect(diff.triggerChanged).toBe(true);
  });
});

describe('catálogo e exemplo do lead (GUI-61)', () => {
  it('A2: o exemplo do lead é válido e usa Decidir, Aprovação, Agente e Esperar', () => {
    const example = workflowLeadExample('ag-1');
    const result = validateWorkflowDefinition(example);
    expect(result).toEqual({ ok: true, value: example });
    expect(new Set(example.nodes.map((n) => n.type))).toEqual(
      new Set(['decide', 'approval', 'agent', 'wait']),
    );
  });

  it('A9: o catálogo cobre todos os tipos de nó', () => {
    expect(WORKFLOW_NODE_CATALOG.map((n): string => n.type).sort()).toEqual(
      [
        'agent',
        'approval',
        'condition',
        'decide',
        'forEach',
        'join',
        'message',
        'subworkflow',
        'tool',
        'wait',
      ].sort(),
    );
  });
});
