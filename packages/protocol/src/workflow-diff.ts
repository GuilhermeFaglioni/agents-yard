/**
 * Diferença entre versões de workflow, catálogo de nós e exemplo do lead (GUI-61).
 * Spec: docs/specs/workflows/06-workflow-por-conversa.md.
 */
import type {
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
} from './workflow';

export type WorkflowNodeChange = {
  id: string;
  type: WorkflowNode['type'];
  fields: string[];
};
export type WorkflowDiff = {
  addedNodes: WorkflowNode[];
  removedNodes: WorkflowNode[];
  changedNodes: WorkflowNodeChange[];
  addedEdges: WorkflowEdge[];
  removedEdges: WorkflowEdge[];
  triggerChanged: boolean;
};

const edgeKey = (edge: WorkflowEdge) =>
  `${edge.from}\u0000${edge.to}\u0000${edge.branch ?? ''}`;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Compara a versão atual (ou nenhuma) com a proposta. O layout do canvas não conta. */
export function diffWorkflowDefinitions(
  current: WorkflowDefinition | null,
  next: WorkflowDefinition,
): WorkflowDiff {
  const before = new Map((current?.nodes ?? []).map((n) => [n.id, n]));
  const after = new Map(next.nodes.map((n) => [n.id, n]));
  const changedNodes: WorkflowNodeChange[] = [];
  for (const node of next.nodes) {
    const old = before.get(node.id);
    if (!old) continue;
    const keys = new Set([...Object.keys(old), ...Object.keys(node)]);
    keys.delete('id');
    const fields = [...keys].filter(
      (key) =>
        !same(
          (old as Record<string, unknown>)[key],
          (node as Record<string, unknown>)[key],
        ),
    );
    if (fields.length)
      changedNodes.push({ id: node.id, type: node.type, fields });
  }
  const beforeEdges = new Map(
    (current?.edges ?? []).map((e) => [edgeKey(e), e]),
  );
  const afterEdges = new Map(next.edges.map((e) => [edgeKey(e), e]));
  return {
    addedNodes: next.nodes.filter((n) => !before.has(n.id)),
    removedNodes: (current?.nodes ?? []).filter((n) => !after.has(n.id)),
    changedNodes,
    addedEdges: next.edges.filter((e) => !beforeEdges.has(edgeKey(e))),
    removedEdges: (current?.edges ?? []).filter(
      (e) => !afterEdges.has(edgeKey(e)),
    ),
    triggerChanged:
      !current ||
      !same(current.trigger, next.trigger) ||
      current.start !== next.start ||
      !same(current.limits, next.limits) ||
      current.errorWorkflowId !== next.errorWorkflowId,
  };
}

export const isEmptyWorkflowDiff = (diff: WorkflowDiff) =>
  !diff.triggerChanged &&
  !diff.addedNodes.length &&
  !diff.removedNodes.length &&
  !diff.changedNodes.length &&
  !diff.addedEdges.length &&
  !diff.removedEdges.length;

export type WorkflowNodeCatalogEntry = {
  type: WorkflowNode['type'];
  label: string;
  summary: string;
  fields: string;
  branches?: string;
};

/** Catálogo que o bot do workspace recebe para montar definições (GUI-61, R1). */
export const WORKFLOW_NODE_CATALOG: WorkflowNodeCatalogEntry[] = [
  {
    type: 'agent',
    label: 'Agente',
    summary: 'Cria uma tarefa para um agente e espera ele concluir.',
    fields: 'agentId, title, description?, criteria: string[] (ao menos 1)',
  },
  {
    type: 'decide',
    label: 'Decidir com IA',
    summary: 'Um agente escolhe por qual saída o fluxo segue.',
    fields:
      'agentId, question, options: {id, label}[] (2 a 6), input? (expressão)',
    branches: 'uma ligação por opção, com branch = id da opção',
  },
  {
    type: 'tool',
    label: 'Ferramenta',
    summary: 'Um agente usa uma ferramenta ou conector como passo.',
    fields: 'agentId, tool, input? (expressão), instructions?',
  },
  {
    type: 'approval',
    label: 'Aprovação humana',
    summary: 'Pausa até uma pessoa aprovar ou recusar.',
    fields:
      'title, detail? (texto com {{ expressão }}), timeoutSeconds? (60 a 604800)',
    branches: 'approved e denied',
  },
  {
    type: 'message',
    label: 'Mensagem',
    summary:
      'Envia texto por um canal do app ou por uma conversa fixa do WhatsApp.',
    fields:
      "channel: 'app' | 'whatsapp', to (id do canal ou da conversa), text ({{ expressão }})",
  },
  {
    type: 'condition',
    label: 'Condição',
    summary: 'Segue por sim ou não conforme uma expressão.',
    fields: 'expression (ex.: input.valor > 100)',
    branches: 'true e false',
  },
  {
    type: 'wait',
    label: 'Esperar',
    summary: 'Pausa por um tempo, até uma data ou até um evento.',
    fields:
      "mode: 'duration' + seconds | 'until' + at (ISO) | 'event' + event, timeoutSeconds?",
  },
  {
    type: 'forEach',
    label: 'Para cada',
    summary: 'Roda outro workflow para cada item de uma lista.',
    fields: 'items (expressão), workflowId, concurrency (1 a 20)',
  },
  {
    type: 'subworkflow',
    label: 'Subworkflow',
    summary: 'Chama outro workflow e espera a saída dele.',
    fields: 'workflowId, input? (expressão)',
  },
  {
    type: 'join',
    label: 'Juntar',
    summary: 'Espera todos os ramos ou segue com o primeiro.',
    fields: "mode: 'all' | 'first'",
  },
];

/**
 * Exemplo de referência: "quando chegar lead no WhatsApp, classifica, se for quente me pede aprovação e
 * responde, se não, volta em dois dias". O gatilho é manual com `input.contact` e `input.text`, porque o
 * motor ainda não tem gatilho de mensagem recebida. A resposta fica com um agente, porque o nó Mensagem só
 * fala com uma conversa fixa.
 */
export function workflowLeadExample(agentId: string): WorkflowDefinition {
  return {
    version: 1,
    trigger: { kind: 'manual' },
    start: 'classificar',
    nodes: [
      {
        id: 'classificar',
        type: 'decide',
        agentId,
        question:
          'O lead que chegou no WhatsApp está quente (quer comprar agora) ou frio?',
        options: [
          { id: 'quente', label: 'Quente' },
          { id: 'frio', label: 'Frio' },
        ],
        input: 'input',
      },
      {
        id: 'aprovar',
        type: 'approval',
        title: 'Responder o lead quente',
        detail: '{{ input.contact }} escreveu: {{ input.text }}',
      },
      {
        id: 'responder',
        type: 'agent',
        agentId,
        title: 'Responder o lead no WhatsApp',
        description:
          'Responda o contato do input pelo WhatsApp, a partir da mensagem que ele mandou.',
        criteria: ['Resposta enviada ao lead no WhatsApp'],
      },
      {
        id: 'esperar',
        type: 'wait',
        mode: 'duration',
        seconds: 2 * 24 * 60 * 60,
      },
      {
        id: 'retomar',
        type: 'agent',
        agentId,
        title: 'Retomar contato com o lead',
        description:
          'Mande uma mensagem curta no WhatsApp para retomar a conversa.',
        criteria: ['Mensagem de retomada enviada no WhatsApp'],
      },
    ],
    edges: [
      { from: 'classificar', to: 'aprovar', branch: 'quente' },
      { from: 'classificar', to: 'esperar', branch: 'frio' },
      { from: 'aprovar', to: 'responder', branch: 'approved' },
      { from: 'esperar', to: 'retomar' },
    ],
  };
}
