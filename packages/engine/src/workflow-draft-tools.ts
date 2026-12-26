/**
 * Ferramentas do bot do workspace para montar workflows por conversa (GUI-61, R1–R3).
 * A lógica fica aqui; o gateway só anuncia para o bot e repassa a chamada.
 */
import type { Db } from '@agents-yard/db';
import type { WorkflowDiff, WorkflowEdge } from '@agents-yard/protocol';
import { EngineError } from './types';
import { createWorkflowDraft, workflowContext } from './workflow-drafts';

export const WORKFLOW_DRAFT_TOOL_NAMES = [
  'workflow_context',
  'workflow_draft',
  'workflow_propose_change',
] as const;
export type WorkflowDraftToolName = (typeof WORKFLOW_DRAFT_TOOL_NAMES)[number];
export const isWorkflowDraftTool = (
  name: string,
): name is WorkflowDraftToolName =>
  (WORKFLOW_DRAFT_TOOL_NAMES as readonly string[]).includes(name);

const definitionSchema = {
  type: 'object',
  description:
    'WorkflowDefinition versão 1: { version: 1, trigger, start, nodes, edges }. Veja os tipos de nó em workflow_context.',
};
export const WORKFLOW_DRAFT_TOOL_DEFS: {
  name: WorkflowDraftToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}[] = [
  {
    name: 'workflow_context',
    description:
      'Antes de montar ou mudar um workflow, leia o catálogo de tipos de nó, um exemplo pronto, os agentes, canais, conectores e workflows da org. Com workflowId, devolve também a definição publicada dele.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: { workflowId: { type: 'string', maxLength: 80 } },
    },
  },
  {
    name: 'workflow_draft',
    description:
      'Crie um rascunho de workflow novo a partir do que a pessoa descreveu. O rascunho é validado e nunca é publicado por você: responda com o link devolvido para a pessoa conferir o desenho e clicar em Publicar. Se vier erro, corrija a definição e tente de novo.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'request', 'definition'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 },
        request: { type: 'string', minLength: 1, maxLength: 4000 },
        definition: definitionSchema,
      },
    },
  },
  {
    name: 'workflow_propose_change',
    description:
      'Proponha uma mudança num workflow existente: envie a definição completa já alterada (parta da que workflow_context devolve). Gera um rascunho com a diferença entre a versão atual e a proposta; a pessoa publica com um clique.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['workflowId', 'request', 'definition'],
      properties: {
        workflowId: { type: 'string', minLength: 1, maxLength: 80 },
        request: { type: 'string', minLength: 1, maxLength: 4000 },
        definition: definitionSchema,
      },
    },
  },
];

type ToolCtx = { orgId: string; agentId: string; channelId: string | null };
type ToolResult = { content: string; isError: boolean };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value : '');

const edgeText = (edge: WorkflowEdge) =>
  `${edge.from} → ${edge.to}${edge.branch ? ` [${edge.branch}]` : ''}`;

/** Diferença em linhas curtas, para o bot repetir no chat. */
export function workflowDiffLines(diff: WorkflowDiff): string[] {
  return [
    ...(diff.triggerChanged ? ['~ gatilho, início ou limites'] : []),
    ...diff.addedNodes.map((n) => `+ nó ${n.id} (${n.type})`),
    ...diff.removedNodes.map((n) => `- nó ${n.id} (${n.type})`),
    ...diff.changedNodes.map(
      (n) => `~ nó ${n.id} (${n.type}): ${n.fields.join(', ')}`,
    ),
    ...diff.addedEdges.map((e) => `+ ligação ${edgeText(e)}`),
    ...diff.removedEdges.map((e) => `- ligação ${edgeText(e)}`),
  ];
}

export async function runWorkflowDraftTool(
  db: Db,
  ctx: ToolCtx,
  name: WorkflowDraftToolName,
  input: unknown,
): Promise<ToolResult> {
  const args = isObject(input) ? input : {};
  try {
    if (name === 'workflow_context') {
      const workflowId = text(args.workflowId) || undefined;
      return {
        content: JSON.stringify(
          await workflowContext(db, ctx.orgId, workflowId),
        ),
        isError: false,
      };
    }
    const workflowId =
      name === 'workflow_propose_change' ? text(args.workflowId) : undefined;
    if (name === 'workflow_propose_change' && !workflowId)
      return { content: 'Informe o workflowId.', isError: true };
    let workflowName = text(args.name);
    if (workflowId) {
      const context = await workflowContext(db, ctx.orgId, workflowId);
      workflowName = context.workflow?.name ?? workflowName;
    }
    const { draft, diff } = await createWorkflowDraft(
      { db },
      {
        orgId: ctx.orgId,
        name: workflowName,
        request: text(args.request),
        definition: args.definition,
        ...(workflowId ? { workflowId } : {}),
        agentId: ctx.agentId,
        channelId: ctx.channelId,
      },
    );
    const link = `/workflows/drafts/${draft.id}`;
    const lines = workflowDiffLines(diff);
    return {
      content: [
        `Rascunho criado: [${draft.name}](${link}).`,
        'Ele não está publicado: a pessoa abre o link, confere o desenho e clica em Publicar. Responda com o link e um resumo curto do fluxo.',
        ...(workflowId ? ['Diferença para a versão atual:', ...lines] : []),
      ].join('\n'),
      isError: false,
    };
  } catch (error) {
    if (error instanceof EngineError)
      return {
        content: `Não deu para salvar: ${error.message}`,
        isError: true,
      };
    throw error;
  }
}
