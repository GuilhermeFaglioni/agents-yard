/**
 * Modo ensaio (GUI-53): classificação de ferramentas em leitura ou escrita, registro das escritas que não
 * saíram e o relatório. Spec: docs/specs/workflows/06-modo-ensaio.md
 */
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { Tx } from './queue';

export type RehearsalToolClass = 'read' | 'write';

/** Ferramentas do runner que só leem (R2). Qualquer outra, MCP incluída, é escrita. */
const READ_RUNNER_TOOLS = new Set([
  'Read',
  'Glob',
  'Grep',
  'LS',
  'WebSearch',
  'WebFetch',
  'TodoWrite',
]);

/** Ferramentas do Yard que seguem reais no ensaio: leitura e controle da própria execução (R2). */
export const REHEARSAL_REAL_YARD_TOOLS = new Set([
  'recall',
  'records_query',
  'whatsapp_read_conversation',
  'whatsapp_search',
  'stay_silent',
  'complete_task',
  'report_blocker',
  'submit_review',
  'conversation_control',
]);

const READ_COMMANDS = new Set([
  'cat',
  'head',
  'tail',
  'wc',
  'sort',
  'uniq',
  'cut',
  'jq',
  'ls',
  'echo',
  'grep',
  'pwd',
  'find',
]);
const READ_GIT_SUBCOMMANDS = new Set(['status', 'log', 'diff', 'show']);

/**
 * Bash só é leitura quando cada trecho começa por um utilitário de leitura conhecido e não há
 * redirecionamento nem substituição de comando. Na dúvida, é escrita.
 */
export function isReadOnlyBash(command: string): boolean {
  if (!command.trim() || /[>`]|\$\(|<\(|\0|\n/.test(command)) return false;
  const segments = command.split(/\|\||&&|;|\||&/);
  return segments.every((segment) => {
    const words = segment.trim().split(/\s+/).filter(Boolean);
    const [cmd, sub] = words;
    if (!cmd) return false;
    if (cmd === 'git')
      return (
        sub !== undefined &&
        READ_GIT_SUBCOMMANDS.has(sub) &&
        !words.some((w) => w.startsWith('--output'))
      );
    if (cmd === 'find')
      return !words.some((w) =>
        ['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint'].includes(
          w,
        ),
      );
    return READ_COMMANDS.has(cmd);
  });
}

/** Classe de uma ferramenta pedida ao runner (permissão). */
export function classifyRehearsalTool(
  tool: string,
  input: unknown,
): RehearsalToolClass {
  if (READ_RUNNER_TOOLS.has(tool)) return 'read';
  if (tool === 'Bash') {
    const command = (input as { command?: unknown } | null)?.command;
    return typeof command === 'string' && isReadOnlyBash(command)
      ? 'read'
      : 'write';
  }
  return 'write';
}

const clip = (text: string, max = 160) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

function field(input: unknown, key: string): string | undefined {
  const value = (input as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' ? value : undefined;
}

/** Frase curta do que teria acontecido, para o relatório. */
export function summarizeRehearsalWrite(tool: string, input: unknown): string {
  const name = tool.startsWith('mcp__yard__')
    ? tool.slice('mcp__yard__'.length)
    : tool;
  switch (name) {
    case 'Bash':
      return `Rodaria o comando: ${clip(field(input, 'command') ?? '')}`;
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Alteraria o arquivo ${field(input, 'file_path') ?? field(input, 'notebook_path') ?? ''}`.trim();
    case 'send_message':
      return `Enviaria a mensagem: ${clip(field(input, 'text') ?? field(input, 'body') ?? '')}`;
    case 'create_task':
    case 'delegate':
      return `Criaria a tarefa "${clip(field(input, 'title') ?? '', 80)}"`;
    case 'whatsapp_send_text':
      return `Enviaria no WhatsApp: ${clip(field(input, 'text') ?? '')}`;
    case 'whatsapp_send_media':
      return 'Enviaria um arquivo no WhatsApp';
    case 'whatsapp_mark_read':
      return 'Marcaria a conversa do WhatsApp como lida';
    case 'ask_user':
      return `Perguntaria: ${clip(field(input, 'question') ?? '')}`;
  }
  if (name.startsWith('mcp__')) {
    const [, server = '', ...rest] = name.split('__');
    return `Chamaria ${rest.join('__') || name} no conector ${server}`;
  }
  return `Usaria a ferramenta ${name}`;
}

export const REHEARSAL_NOTICE =
  'Modo ensaio: esta ação não foi executada e nada saiu. Considere que ela teria dado certo e continue o trabalho.';

type WriteInput = {
  orgId: string;
  source: 'tool' | 'workflow_node';
  tool: string;
  input: unknown;
  summary?: string;
  taskId?: string | null;
  workflowRunId?: string | null;
  agentRunId?: string | null;
  agentId?: string | null;
};

export async function recordRehearsalWrite(db: Db | Tx, write: WriteInput) {
  const safeInput =
    write.input && typeof write.input === 'object' ? write.input : {};
  await db.insert(schema.rehearsalWrites).values({
    id: newId(),
    orgId: write.orgId,
    source: write.source,
    tool: write.tool,
    summary: write.summary ?? summarizeRehearsalWrite(write.tool, write.input),
    input: safeInput,
    taskId: write.taskId ?? null,
    workflowRunId: write.workflowRunId ?? null,
    agentRunId: write.agentRunId ?? null,
    agentId: write.agentId ?? null,
  });
}

/** Execução de topo da árvore (sobe por Subworkflow/Para cada). */
export async function rootWorkflowRunId(db: Db | Tx, runId: string) {
  let current = runId;
  for (let i = 0; i < 10; i++) {
    const [run] = await db
      .select({ parentStepId: schema.workflowRuns.parentStepId })
      .from(schema.workflowRuns)
      .where(eq(schema.workflowRuns.id, current));
    if (!run?.parentStepId) return current;
    const [step] = await db
      .select({ runId: schema.workflowRunSteps.runId })
      .from(schema.workflowRunSteps)
      .where(eq(schema.workflowRunSteps.id, run.parentStepId));
    if (!step) return current;
    current = step.runId;
  }
  return current;
}

export type RehearsalRunContext = {
  taskId: string;
  workflowRunId: string | null;
};

/** Contexto de ensaio da execução de agente, ou null se ela não é de uma tarefa em ensaio. */
export async function rehearsalContextForRun(
  db: Db | Tx,
  orgId: string,
  agentRunId: string,
): Promise<RehearsalRunContext | null> {
  const [row] = await db
    .select({
      taskId: schema.tasks.id,
      rehearsal: schema.tasks.rehearsal,
      rootTaskId: schema.tasks.rootTaskId,
      workflowStepId: schema.tasks.workflowStepId,
    })
    .from(schema.agentRuns)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.agentRuns.taskId))
    .where(
      and(
        eq(schema.agentRuns.id, agentRunId),
        eq(schema.agentRuns.orgId, orgId),
      ),
    );
  if (!row?.rehearsal) return null;
  let stepId = row.workflowStepId;
  if (!stepId && row.rootTaskId && row.rootTaskId !== row.taskId) {
    const [root] = await db
      .select({ workflowStepId: schema.tasks.workflowStepId })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, row.rootTaskId));
    stepId = root?.workflowStepId ?? null;
  }
  let workflowRunId: string | null = null;
  if (stepId) {
    const [step] = await db
      .select({ runId: schema.workflowRunSteps.runId })
      .from(schema.workflowRunSteps)
      .where(eq(schema.workflowRunSteps.id, stepId));
    if (step) workflowRunId = await rootWorkflowRunId(db, step.runId);
  }
  return { taskId: row.taskId, workflowRunId };
}

export type RehearsalWriteDTO = {
  id: string;
  source: 'tool' | 'workflow_node';
  tool: string;
  summary: string;
  input: unknown;
  taskId: string | null;
  agentId: string | null;
  createdAt: string;
};

/** Relatório do ensaio (R5): escritas de uma execução de workflow (árvore toda) ou de uma tarefa e subtarefas. */
export async function getRehearsalReport(
  db: Db,
  orgId: string,
  target: { workflowRunId: string } | { taskId: string },
): Promise<RehearsalWriteDTO[]> {
  let where: ReturnType<typeof eq> | undefined;
  if ('workflowRunId' in target) {
    const root = await rootWorkflowRunId(db, target.workflowRunId);
    where = eq(schema.rehearsalWrites.workflowRunId, root);
  } else {
    const tasks = await db
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(
        and(
          eq(schema.tasks.orgId, orgId),
          or(
            eq(schema.tasks.id, target.taskId),
            eq(schema.tasks.rootTaskId, target.taskId),
          ),
        ),
      );
    if (!tasks.length) return [];
    where = inArray(
      schema.rehearsalWrites.taskId,
      tasks.map((t) => t.id),
    );
  }
  const rows = await db
    .select()
    .from(schema.rehearsalWrites)
    .where(and(eq(schema.rehearsalWrites.orgId, orgId), where))
    .orderBy(
      asc(schema.rehearsalWrites.createdAt),
      asc(schema.rehearsalWrites.id),
    );
  return rows.map((row) => ({
    id: row.id,
    source: row.source as RehearsalWriteDTO['source'],
    tool: row.tool,
    summary: row.summary,
    input: row.input,
    taskId: row.taskId,
    agentId: row.agentId,
    createdAt: row.createdAt.toISOString(),
  }));
}
