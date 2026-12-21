import type { WorkflowDefinition } from '@agents-yard/protocol';

/** Contratos da API de workflows (GUI-49/51). Datas chegam como texto ISO. */
export type WorkflowDTO = {
  id: string;
  name: string;
  publishedVersionId: string | null;
  triggerKind: 'manual' | 'cron';
  cronExpression: string | null;
  timezone: string;
  nextRunAt: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};
export type WorkflowVersionDTO = {
  id: string;
  version: number;
  definition: WorkflowDefinition;
  createdAt: string;
};
export type WorkflowRunStatus =
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'canceled';
export type WorkflowRunDTO = {
  id: string;
  workflowId: string;
  status: WorkflowRunStatus;
  triggerKind: 'manual' | 'schedule';
  input: unknown;
  stepCount: number;
  errorCode: string | null;
  /** Modo ensaio (GUI-53): nada sai, as escritas vão para o relatório. */
  rehearsal?: boolean;
  createdAt: string;
  finishedAt: string | null;
};
/** Escrita que o ensaio teria feito (GUI-53). */
export type RehearsalWriteDTO = {
  id: string;
  source: 'tool' | 'workflow_node';
  tool: string;
  summary: string;
  taskId: string | null;
  agentId: string | null;
  createdAt: string;
};
export type WorkflowStepStatus =
  | 'pending'
  | 'waiting'
  | 'succeeded'
  | 'failed'
  | 'skipped';
export type WorkflowStepDTO = {
  id: string;
  nodeId: string;
  seq: number;
  status: WorkflowStepStatus;
  input: unknown;
  output: unknown;
  errorCode: string | null;
  taskId: string | null;
  createdAt: string;
  finishedAt: string | null;
};
export type WorkflowApi = {
  workflows(orgId: string): Promise<WorkflowDTO[]>;
  workflow(
    orgId: string,
    workflowId: string,
  ): Promise<{ workflow: WorkflowDTO; version: WorkflowVersionDTO | null }>;
  createWorkflow(
    orgId: string,
    input: { name: string; definition: WorkflowDefinition },
  ): Promise<{ workflow: WorkflowDTO }>;
  publishWorkflow(
    orgId: string,
    workflowId: string,
    definition: WorkflowDefinition,
  ): Promise<WorkflowVersionDTO>;
  startWorkflowRun(
    orgId: string,
    workflowId: string,
    input?: Record<string, unknown>,
    options?: { rehearsal?: boolean },
  ): Promise<WorkflowRunDTO>;
  /** Relatório do ensaio (GUI-53). */
  rehearsalReport?(orgId: string, runId: string): Promise<RehearsalWriteDTO[]>;
  workflowRuns(orgId: string, workflowId: string): Promise<WorkflowRunDTO[]>;
  workflowRun(
    orgId: string,
    runId: string,
  ): Promise<{ run: WorkflowRunDTO; steps: WorkflowStepDTO[] }>;
  retryWorkflowStep(
    orgId: string,
    runId: string,
    stepId: string,
  ): Promise<WorkflowRunDTO>;
  /** Aprovação humana (GUI-68): mesma rota das aprovações; o id é o do passo. */
  decideApproval(
    orgId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
  ): Promise<void>;
};
