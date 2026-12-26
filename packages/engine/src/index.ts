import {
  createAgent,
  deleteAgent,
  listAgents,
  loadAgent,
  updateAgent,
} from './agents';
import {
  addChannelMember,
  createChannel,
  deleteChannel,
  listAgentDms,
  listChannelMembers,
  listChannels,
  loadChannel,
  markChannelRead,
  openDm,
  removeChannelMember,
  updateChannel,
} from './channels';
import {
  listConversations,
  loadConversation,
  stopConversation,
} from './conversations';
import { loadMessage, loadRun } from './dto';
import { createRunHandlers } from './execute-run';
import { createPostMessage } from './post-message';
import type { Tx } from './queue';
import { deleteRecordById, listCollections, listRecords } from './records';
import { getRehearsalReport } from './rehearsal';
import type { WebhookDispatchPayload } from './routines';
import {
  createRoutine,
  deleteRoutine,
  dispatchWebhookDelivery,
  listRoutines,
  maintenanceTick,
  pauseRoutine,
  processRoutineEventOutbox,
  processTaskDeadlines,
  resumeRoutine,
  runRoutineNow,
  tickRoutine,
  updateRoutine,
} from './routines';
import {
  cancelTask,
  commentOnTask,
  completeHumanTask,
  createTask,
  editTask,
  listTasks,
  loadTask,
  loadTaskActivity,
  loadTaskEvent,
  loadTaskEvents,
  loadTaskTreeRuns,
  publishTaskCheckup,
  resumeTask,
  reviewTask,
} from './tasks';
import {
  addTeamMember,
  createTeam,
  deleteTeam,
  listTeams,
  loadTeam,
  removeTeamMember,
  updateTeam,
} from './teams';
import type { EngineDeps } from './types';
import {
  createWorkflowDraft,
  discardWorkflowDraft,
  getWorkflowDraft,
  listWorkflowDrafts,
  publishWorkflowDraft,
  type WorkflowDraftCreate,
  workflowContext,
} from './workflow-drafts';
import {
  createWorkflow,
  decideWorkflowApproval,
  executeWorkflowStep,
  getWorkflow,
  getWorkflowRun,
  isWorkflowApproval,
  listPendingWorkflowApprovals,
  listWorkflowRuns,
  listWorkflows,
  processWorkflowTimers,
  publishWorkflowVersion,
  retryWorkflowStep,
  signalWorkflowEvent,
  startWorkflowRun,
  type WorkflowApprovalDecision,
  type WorkflowCreate,
  type WorkflowRunStart,
} from './workflows';

export function createEngine(deps: EngineDeps) {
  const postMessage = createPostMessage(deps);
  const { executeRun, recoverStaleRuns, cancelRun, cancelTaskRuns, retryRun } =
    createRunHandlers(deps);
  const taskDeps: EngineDeps = { ...deps, cancelTaskRuns };
  return {
    listAgents: (orgId: string) => listAgents(deps.db, orgId),
    loadAgent: (orgId: string, agentId: string) =>
      loadAgent(deps.db, orgId, agentId),
    createAgent: (orgId: string, input: Parameters<typeof createAgent>[2]) =>
      createAgent(deps.db, orgId, input),
    updateAgent: (
      orgId: string,
      agentId: string,
      patch: Parameters<typeof updateAgent>[3],
    ) => updateAgent(deps.db, orgId, agentId, patch),
    deleteAgent: (orgId: string, agentId: string) =>
      deleteAgent(deps.db, orgId, agentId),
    listTeams: (orgId: string) => listTeams(deps.db, orgId),
    loadTeam: (orgId: string, teamId: string) =>
      loadTeam(deps.db, orgId, teamId),
    createTeam: (orgId: string, input: Parameters<typeof createTeam>[2]) =>
      createTeam(deps.db, orgId, input),
    updateTeam: (
      orgId: string,
      teamId: string,
      patch: Parameters<typeof updateTeam>[3],
    ) => updateTeam(deps.db, orgId, teamId, patch),
    deleteTeam: (orgId: string, teamId: string) =>
      deleteTeam(deps.db, orgId, teamId),
    addTeamMember: (orgId: string, teamId: string, agentId: string) =>
      addTeamMember(deps.db, orgId, teamId, agentId),
    removeTeamMember: (orgId: string, teamId: string, agentId: string) =>
      removeTeamMember(deps.db, orgId, teamId, agentId),
    listChannels: (orgId: string, memberId: string) =>
      listChannels(deps.db, orgId, memberId),
    listAgentDms: (orgId: string, agentId: string) =>
      listAgentDms(deps.db, orgId, agentId),
    openDm: (
      orgId: string,
      memberId: string,
      ref: Parameters<typeof openDm>[3],
    ) => openDm(deps.db, orgId, memberId, ref),
    markChannelRead: (
      orgId: string,
      channelId: string,
      memberId: string,
      messageId: string,
    ) => markChannelRead(deps.db, orgId, channelId, memberId, messageId),
    loadChannel: (orgId: string, channelId: string) =>
      loadChannel(deps.db, orgId, channelId),
    createChannel: (
      orgId: string,
      memberId: string,
      input: Parameters<typeof createChannel>[3],
    ) => createChannel(deps.db, orgId, memberId, input),
    listAgentCollections: (orgId: string, agentId: string) =>
      listCollections(deps.db, orgId, agentId),
    listAgentRecords: (
      orgId: string,
      agentId: string,
      collection: string,
      limit: number,
    ) => listRecords(deps.db, orgId, agentId, collection, limit),
    deleteAgentRecord: (orgId: string, agentId: string, recordId: string) =>
      deleteRecordById(deps.db, orgId, agentId, recordId),
    deleteChannel: (orgId: string, channelId: string) =>
      deleteChannel(deps.db, orgId, channelId),
    updateChannel: (
      orgId: string,
      channelId: string,
      patch: Parameters<typeof updateChannel>[3],
    ) => updateChannel(deps.db, orgId, channelId, patch),
    listChannelMembers: (channelId: string) =>
      listChannelMembers(deps.db, channelId),
    addChannelMember: (
      orgId: string,
      channelId: string,
      ref: Parameters<typeof addChannelMember>[3],
    ) => addChannelMember(deps.db, orgId, channelId, ref),
    removeChannelMember: (
      channelId: string,
      kind: 'agent' | 'member',
      id: string,
    ) => removeChannelMember(deps.db, channelId, kind, id),
    postMessage,
    executeRun,
    retryRun,
    publishTaskCheckup: (taskId: string, runId: string, checkpoint?: number) =>
      publishTaskCheckup(deps, taskId, runId, checkpoint),
    recoverStaleRuns,
    cancelRun,
    listConversations: (orgId: string, channelId: string, limit?: number) =>
      listConversations(deps.db, orgId, channelId, limit),
    loadConversation: (orgId: string, conversationId: string) =>
      loadConversation(deps.db, orgId, conversationId),
    stopConversation: (input: { orgId: string; conversationId: string }) =>
      stopConversation({ db: deps.db, events: deps.events, cancelRun }, input),
    createTask: (input: Parameters<typeof createTask>[1]) =>
      createTask(deps, input),
    editTask: (input: Parameters<typeof editTask>[1]) => editTask(deps, input),
    commentOnTask: (input: Parameters<typeof commentOnTask>[1]) =>
      commentOnTask(deps, input),
    cancelTask: (input: Parameters<typeof cancelTask>[1]) =>
      cancelTask(taskDeps, input),
    completeHumanTask: (input: Parameters<typeof completeHumanTask>[1]) =>
      completeHumanTask(taskDeps, input),
    reviewTask: (input: Parameters<typeof reviewTask>[1]) =>
      reviewTask(taskDeps, input),
    resumeTask: (input: Parameters<typeof resumeTask>[1]) =>
      resumeTask(deps, input),
    createRoutine: (input: Parameters<typeof createRoutine>[1], now?: Date) =>
      createRoutine(deps.db, input, now ?? deps.clock?.()),
    listRoutines: (orgId: string) => listRoutines(deps.db, orgId),
    updateRoutine: (
      orgId: string,
      routineId: string,
      patch: Parameters<typeof updateRoutine>[3],
    ) => updateRoutine(deps.db, orgId, routineId, patch, deps.clock?.()),
    runRoutineNow: (orgId: string, routineId: string, now?: Date) =>
      runRoutineNow(deps, orgId, routineId, now ?? deps.clock?.()),
    enqueueWebhookDispatch: (tx: Tx, payload: WebhookDispatchPayload) =>
      deps.queue.enqueue(tx, {
        name: 'webhook.dispatch',
        payload,
        jobKey: `webhook:${payload.deliveryId}`,
        priority: 1,
        maxAttempts: 10,
      }),
    dispatchWebhookDelivery: (payload: WebhookDispatchPayload) =>
      dispatchWebhookDelivery(deps, payload, deps.clock?.()),
    tickRoutine: (routineId: string, now?: Date) =>
      tickRoutine(deps, routineId, now ?? deps.clock?.()),
    pauseRoutine: (orgId: string, routineId: string) =>
      pauseRoutine(deps.db, orgId, routineId),
    resumeRoutine: (orgId: string, routineId: string, now?: Date) =>
      resumeRoutine(deps.db, orgId, routineId, now ?? deps.clock?.()),
    deleteRoutine: (orgId: string, routineId: string) =>
      deleteRoutine(deps.db, orgId, routineId),
    processTaskDeadlines: (now?: Date) =>
      processTaskDeadlines(deps, now ?? deps.clock?.()),
    maintenanceTick: (now?: Date) =>
      maintenanceTick(deps, now ?? deps.clock?.()),
    createWorkflow: (input: WorkflowCreate, now?: Date) =>
      createWorkflow(deps, input, now ?? deps.clock?.()),
    publishWorkflowVersion: (
      orgId: string,
      workflowId: string,
      definition: unknown,
      now?: Date,
    ) =>
      publishWorkflowVersion(
        deps,
        orgId,
        workflowId,
        definition,
        now ?? deps.clock?.(),
      ),
    listWorkflows: (orgId: string) => listWorkflows(deps.db, orgId),
    createWorkflowDraft: (input: WorkflowDraftCreate, now?: Date) =>
      createWorkflowDraft(deps, input, now ?? deps.clock?.()),
    listWorkflowDrafts: (orgId: string) => listWorkflowDrafts(deps.db, orgId),
    getWorkflowDraft: (orgId: string, draftId: string) =>
      getWorkflowDraft(deps.db, orgId, draftId),
    publishWorkflowDraft: (
      orgId: string,
      draftId: string,
      memberId: string,
      now?: Date,
    ) =>
      publishWorkflowDraft(
        deps,
        orgId,
        draftId,
        memberId,
        now ?? deps.clock?.(),
      ),
    discardWorkflowDraft: (
      orgId: string,
      draftId: string,
      memberId: string,
      now?: Date,
    ) =>
      discardWorkflowDraft(
        deps,
        orgId,
        draftId,
        memberId,
        now ?? deps.clock?.(),
      ),
    workflowContext: (orgId: string, workflowId?: string) =>
      workflowContext(deps.db, orgId, workflowId),
    getWorkflow: (orgId: string, workflowId: string) =>
      getWorkflow(deps.db, orgId, workflowId),
    listWorkflowRuns: (orgId: string, workflowId: string) =>
      listWorkflowRuns(deps.db, orgId, workflowId),
    getWorkflowRun: (orgId: string, runId: string) =>
      getWorkflowRun(deps.db, orgId, runId),
    startWorkflowRun: (input: WorkflowRunStart, now?: Date) =>
      startWorkflowRun(deps, input, now ?? deps.clock?.()),
    getRehearsalReport: (
      orgId: string,
      target: { workflowRunId: string } | { taskId: string },
    ) => getRehearsalReport(deps.db, orgId, target),
    executeWorkflowStep: (stepId: string, now?: Date) =>
      executeWorkflowStep(deps, stepId, now ?? deps.clock?.()),
    retryWorkflowStep: (
      orgId: string,
      runId: string,
      stepId: string,
      now?: Date,
    ) => retryWorkflowStep(deps, orgId, runId, stepId, now ?? deps.clock?.()),
    decideWorkflowApproval: (input: WorkflowApprovalDecision, now?: Date) =>
      decideWorkflowApproval(deps, input, now ?? deps.clock?.()),
    listPendingWorkflowApprovals: (
      orgId: string,
      member: { id: string; role: string },
      now?: Date,
    ) =>
      listPendingWorkflowApprovals(
        deps.db,
        orgId,
        member,
        now ?? deps.clock?.() ?? new Date(),
      ),
    isWorkflowApproval: (orgId: string, approvalId: string) =>
      isWorkflowApproval(deps.db, orgId, approvalId),
    signalWorkflowEvent: (
      input: Parameters<typeof signalWorkflowEvent>[1],
      now?: Date,
    ) => signalWorkflowEvent(deps, input, now ?? deps.clock?.()),
    processWorkflowTimers: (now?: Date) =>
      processWorkflowTimers(deps, now ?? deps.clock?.()),
    listTasks: (input: Parameters<typeof listTasks>[1]) =>
      listTasks(deps.db, input),
    loadTask: (orgId: string, taskId: string) =>
      loadTask(deps.db, orgId, taskId),
    loadTaskActivity: (orgId: string, taskId: string) =>
      loadTaskActivity(deps.db, orgId, taskId),
    loadTaskTreeRuns: (orgId: string, taskId: string) =>
      loadTaskTreeRuns(deps.db, orgId, taskId),
    loadTaskEvents: (orgId: string, taskId: string) =>
      loadTaskEvents(deps.db, orgId, taskId),
    loadTaskEvent: (orgId: string, taskId: string, eventId: string) =>
      loadTaskEvent(deps.db, orgId, taskId, eventId),
    loadMessage: (id: string) => loadMessage(deps.db, id),
    loadRun: (id: string) => loadRun(deps.db, id),
  };
}
export type { AgentGoalDTO, AgentGoalStatus } from './agent-goals';
export {
  addAgentGoal,
  listAgentGoals,
  removeAgentGoal,
  updateAgentGoal,
} from './agent-goals';
export type { AgentInput, AgentPatch } from './agents';
export { listAgents, loadAgent, redactActivity } from './agents';
export {
  AttachmentError,
  type AttachmentMediaType,
  type AttachmentUpload,
  loadAttachment,
  MAX_ATTACHMENTS_BYTES,
} from './attachments';
export type { BudgetMode, BudgetScope, BudgetSnapshot } from './budget';
export {
  BUDGET_MODES,
  budgetReservationAmount,
  checkRunBudget,
  DEFAULT_TURN_RESERVE_USD,
  exceededBudgetScope,
  loadBudgetSnapshot,
  pauseAgentForBudget,
  pausedInMonth,
  RESERVATION_TTL_MS,
  reserveRunBudget,
  resumeAgentBudget,
  settleRunBudget,
} from './budget';
export type { ChannelInput, ChannelPatch } from './channels';
export {
  addChannelMember,
  createChannel,
  deleteChannel,
  listAgentDms,
  listChannelMembers,
  listChannels,
  loadChannel,
  markChannelRead,
  openDm,
  removeChannelMember,
  updateChannel,
} from './channels';
export type {
  CliPreset,
  ConnectorCategory,
  ConnectorPreset,
  ConnectorSetup,
  ConnectorSource,
  McpPreset,
} from './connectors/catalog';
export {
  connectorCatalog,
  connectorCategories,
  presetSetup,
} from './connectors/catalog';
export type { ConversationDTO } from './conversations';
export { loadConversation } from './conversations';
export type {
  AgentBudgetRow,
  AgentBudgetSettings,
  BudgetStatus,
  CostPeriod,
  CostReport,
  CostTotals,
  CostViewer,
} from './costs';
export {
  budgetStatus,
  loadCostReport,
  projectMonthlySpend,
  setAgentBudget,
  setOrgBudget,
} from './costs';
export { formatStepSummary } from './execute-run';
export type {
  ApprovalDTO,
  GatewayEvents,
  QuestionDTO,
  ToolDef,
  TurnCtx,
} from './gateway/gateway';
export {
  approvalToolFields,
  createToolGateway,
  GatewayError,
} from './gateway/gateway';
export { actionHash } from './gateway/hash';
export type { Decision, Evaluation } from './gateway/policy';
export { evaluate } from './gateway/policy';
export * from './inference';
export {
  createAuthorizationUrl,
  discoverOAuth,
  equalOAuthState,
  exchangeAuthorizationCode,
  hashOAuthState,
  newOAuthState,
  refreshOAuthToken,
} from './mcp-oauth';
export * from './model-providers';
export type { EngineJob, JobQueue, Tx } from './queue';
export { MemoryJobQueue } from './queue';
export { createGraphileQueue, graphileTaskList } from './queue-graphile';
export {
  classifyRehearsalTool,
  getRehearsalReport,
  type RehearsalWriteDTO,
} from './rehearsal';
export type {
  RoutineCreate,
  RoutineEventFilter,
  RoutinePreset,
  WebhookDispatchPayload,
} from './routines';
export {
  createRoutine as createRoutineRecord,
  deleteRoutine,
  dispatchWebhookDelivery,
  listRoutines,
  maintenanceTick,
  nextCronOccurrence,
  pauseRoutine,
  presetCron,
  processRoutineEventOutbox,
  processTaskDeadlines,
  resumeRoutine,
  runRoutineNow,
  tickRoutine,
  updateRoutine,
} from './routines';
export type {
  EndReason,
  MachineCapabilities,
  ScreenEvent,
  ScreenService,
  Validity,
} from './screen';
export {
  BROWSER_PROMPT,
  buildScreenTurn,
  createScreenService,
  desktopReady,
  EVIDENCE_LIMITS,
  ScreenError,
} from './screen';
export {
  chunkMemory,
  chunkMessage,
  runRecallTool,
  SEMANTIC_KINDS,
  SEMANTIC_MIN_SCORE,
  SemanticEmbedderError,
  type SemanticResult,
  type SemanticSourceKind,
  type SemanticViewer,
  semanticSearch,
  syncSemanticIndex,
} from './semantic';
export type { TaskEdit } from './tasks';
export { completeHumanTask, publishTaskCheckup, reviewTask } from './tasks';
export { TeamError } from './team-error';
export type { TeamInput, TeamPatch } from './teams';
export {
  addTeamMember,
  createTeam,
  deleteTeam,
  listTeams,
  loadTeam,
  removeTeamMember,
  updateTeam,
} from './teams';
export type {
  AgentActivity,
  AgentActivityDetail,
  AgentDmDTO,
  AgentDTO,
  Brain,
  BrainErrorCode,
  BrainEvent,
  BrainTurn,
  BrainTurnWire,
  ChannelDTO,
  Effort,
  EngineDeps,
  EngineEvent,
  MemberRef,
  MessageDTO,
  RunDTO,
  RunFailureCode,
  RunStepEvent,
  StepDTO,
  TaskDTO,
  TaskEventDTO,
  TaskEventKind,
  TaskRefDTO,
  TaskRunDTO,
  TaskRunsDTO,
  TaskStatus,
  TeamDTO,
  ToolName,
  WorkflowMessageSender,
} from './types';
export { EngineError, enginePackage, TOOL_NAMES } from './types';
export * from './whatsapp';
export type { WorkflowDraftCreate, WorkflowDraftRow } from './workflow-drafts';
export type {
  PendingWorkflowApproval,
  WorkflowApprovalDecision,
  WorkflowCreate,
  WorkflowRunStart,
} from './workflows';
