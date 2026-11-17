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
  listChannelMembers,
  listChannels,
  loadChannel,
  removeChannelMember,
  updateChannel,
} from './channels';
import { loadMessage, loadRun } from './dto';
import { createRunHandlers } from './execute-run';
import { createPostMessage } from './post-message';
import type { EngineDeps } from './types';

export function createEngine(deps: EngineDeps) {
  const postMessage = createPostMessage(deps);
  const { executeRun, recoverStaleRuns, cancelRun } = createRunHandlers(deps);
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
    listChannels: (orgId: string, memberId: string) =>
      listChannels(deps.db, orgId, memberId),
    loadChannel: (orgId: string, channelId: string) =>
      loadChannel(deps.db, orgId, channelId),
    createChannel: (
      orgId: string,
      memberId: string,
      input: Parameters<typeof createChannel>[3],
    ) => createChannel(deps.db, orgId, memberId, input),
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
    recoverStaleRuns,
    cancelRun,
    loadMessage: (id: string) => loadMessage(deps.db, id),
    loadRun: (id: string) => loadRun(deps.db, id),
  };
}
export type { AgentInput, AgentPatch } from './agents';
export { listAgents, loadAgent } from './agents';
export type { ChannelInput, ChannelPatch } from './channels';
export {
  addChannelMember,
  createChannel,
  listChannelMembers,
  listChannels,
  loadChannel,
  removeChannelMember,
  updateChannel,
} from './channels';
export { formatStepSummary } from './execute-run';
export type {
  ApprovalDTO,
  GatewayEvents,
  QuestionDTO,
  ToolDef,
  TurnCtx,
} from './gateway/gateway';
export { createToolGateway, GatewayError } from './gateway/gateway';
export { actionHash } from './gateway/hash';
export type { Decision, Evaluation } from './gateway/policy';
export { evaluate } from './gateway/policy';
export type { EngineJob, JobQueue, Tx } from './queue';
export { MemoryJobQueue } from './queue';
export { createGraphileQueue, graphileTaskList } from './queue-graphile';
export { TeamError } from './team-error';
export type {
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
  RunStepEvent,
  StepDTO,
} from './types';
export { EngineError, enginePackage } from './types';
