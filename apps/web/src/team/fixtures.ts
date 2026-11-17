import type { AgentDTO, ChannelDTO } from '../chat/types';

export const agentFixture = (over: Partial<AgentDTO> = {}): AgentDTO => ({
  id: 'a1',
  handle: 'bolt',
  name: 'Bolt',
  description: 'Revisa PRs',
  instructions: 'Seja direto.',
  model: null,
  effort: null,
  role: 'agent',
  avatar: null,
  machineId: 'mc1',
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});

export const channelFixture = (over: Partial<ChannelDTO> = {}): ChannelDTO => ({
  id: 'c1',
  name: 'geral',
  topic: '',
  chiefAgentId: null,
  agentsAlwaysReply: false,
  createdAt: '2026-01-01T10:00:00.000Z',
  ...over,
});
