import type { ChatApi } from '../chat/api';
import type { ChannelDTO } from '../chat/types';

/** Liga/desliga "Agentes respondem sempre" (PATCH com o valor oposto ao atual). */
export const toggleAlwaysReply = (
  api: ChatApi,
  orgId: string,
  channel: Pick<ChannelDTO, 'id' | 'agentsAlwaysReply'>,
) =>
  api.updateChannel(orgId, channel.id, {
    agentsAlwaysReply: !channel.agentsAlwaysReply,
  });

/** `''` = "Bot do workspace" (chefe padrão) → `null` no servidor. */
export const setChief = (
  api: ChatApi,
  orgId: string,
  channelId: string,
  agentId: string,
) => api.updateChannel(orgId, channelId, { chiefAgentId: agentId || null });
