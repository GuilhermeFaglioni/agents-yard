import type { AgentDTO, ChannelDTO, TeamDTO } from '../chat/types';

export const agentFixture = (over: Partial<AgentDTO> = {}): AgentDTO => ({
  id: 'a1',
  handle: 'bolt',
  name: 'Bolt',
  description: 'Revisa PRs',
  instructions: 'Seja direto.',
  model: null,
  effort: null,
  role: 'agent',
  tools: ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash'],
  avatar: null,
  machineId: 'mc1',
  createdAt: '2026-01-01T10:00:00.000Z',
  teams: [],
  activity: { state: 'idle' },
  openTasks: 0,
  mcpServerIds: [],
  cliToolIds: [],
  ...over,
});

export const channelFixture = (over: Partial<ChannelDTO> = {}): ChannelDTO => ({
  id: 'c1',
  name: 'geral',
  topic: '',
  chiefAgentId: null,
  agentsAlwaysReply: false,
  createdAt: '2026-01-01T10:00:00.000Z',
  kind: 'channel',
  dmWith: null,
  unread: 0,
  ...over,
});

export const teamFixture = (over: Partial<TeamDTO> = {}): TeamDTO => ({
  id: 'tm1',
  kind: 'general',
  envInstructions: '',
  repoUrl: null,
  baseBranch: null,
  gitCredentialCliId: null,
  name: 'Time Dev',
  description: 'Desenvolvimento e entrega',
  avatar: null,
  leader: { id: 'a1', handle: 'bolt', name: 'Bolt' },
  members: [{ id: 'a1', handle: 'bolt', name: 'Bolt', avatar: null }],
  activeTasks: 0,
  ...over,
});
