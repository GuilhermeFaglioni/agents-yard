import type { QueryClient } from '@tanstack/react-query';
import type { ChannelAgent, ChannelMembers, ChannelSummary } from '../chat/api';
import type { AgentDTO, MemberRef, TeamDTO, TeamEvent } from '../chat/types';

export const channelsKey = (orgId: string) => ['channels', orgId] as const;
export const membersKey = (orgId: string, channelId: string) =>
  ['members', orgId, channelId] as const;
export const agentsKey = (orgId: string) => ['agents', orgId] as const;
export const teamsKey = (orgId: string) => ['teams', orgId] as const;

const toChannelAgent = (a: AgentDTO): ChannelAgent => ({
  id: a.id,
  name: a.name,
  handle: a.handle,
  avatar: a.avatar,
});

export function membersFromRefs(refs: MemberRef[]): ChannelMembers {
  const members: ChannelMembers['members'] = [];
  const agents: ChannelAgent[] = [];
  for (const r of refs)
    if (r.kind === 'member') members.push({ id: r.id, name: r.name });
    else
      agents.push({ id: r.id, name: r.name, handle: r.handle, avatar: null });
  return { members, agents };
}

/**
 * Aplica um evento do time (§6) aos caches do TanStack Query, sem recarregar.
 * Só toca em dados já carregados: sem cache, não inventa nada.
 */
export function applyTeamEvent(
  qc: QueryClient,
  orgId: string,
  event: TeamEvent,
  selfId?: string,
): void {
  switch (event.type) {
    case 'channel.created':
    case 'channel.updated': {
      const ch = event.channel;
      if (event.type === 'channel.created')
        void qc.invalidateQueries({ queryKey: channelsKey(orgId) });
      qc.setQueryData<ChannelSummary[]>(channelsKey(orgId), (list) => {
        if (!list) return list;
        const i = list.findIndex((c) => c.id === ch.id);
        if (i === -1) return [...list, ch];
        return list.map((c, j) => (j === i ? { ...c, ...ch } : c));
      });
      return;
    }
    case 'channel.unread': {
      qc.setQueryData<ChannelSummary[]>(channelsKey(orgId), (list) =>
        list?.map((c) =>
          c.id === event.channelId ? { ...c, unread: event.unread } : c,
        ),
      );
      return;
    }
    case 'channel.members': {
      const known = qc.getQueryData<ChannelSummary[]>(channelsKey(orgId));
      if (
        selfId &&
        !event.members.some((m) => m.kind === 'member' && m.id === selfId)
      ) {
        // o próprio usuário saiu do canal: some da lista lateral
        qc.setQueryData<ChannelSummary[]>(channelsKey(orgId), (list) =>
          list?.filter((c) => c.id !== event.channelId),
        );
      } else if (!known?.some((c) => c.id === event.channelId)) {
        // canal que a lista lateral desconhece (ex.: fui adicionado): rebusca
        void qc.invalidateQueries({ queryKey: channelsKey(orgId) });
      }
      const next = membersFromRefs(event.members);
      qc.setQueryData<ChannelMembers>(
        membersKey(orgId, event.channelId),
        (prev) => {
          if (!prev) return prev;
          // o evento não traz avatar: preserva o que já se conhecia
          const known = new Map(prev.agents.map((a) => [a.id, a.avatar]));
          return {
            members: next.members,
            agents: next.agents.map((a) => ({
              ...a,
              avatar: known.get(a.id) ?? null,
            })),
          };
        },
      );
      return;
    }
    case 'agent.budget_paused':
      // Passo 12 · 20: pausa por orçamento muda o selo e o gasto em Custos
      void qc.invalidateQueries({ queryKey: ['costs', orgId] });
      return;
    case 'agent.updated': {
      const agent = event.agent;
      // modo, limites e pausa do orçamento aparecem em Custos
      void qc.invalidateQueries({ queryKey: ['costs', orgId] });
      // PATCH de memória e mudança de times mudam o que o agente lê e as skills em vigor
      void qc.invalidateQueries({ queryKey: ['agentMemory', orgId, agent.id] });
      void qc.invalidateQueries({ queryKey: ['agentSkills', orgId, agent.id] });
      // vínculos agente↔conector mudam `linkedAgentIds` e o aviso de "confiável sem agentes"
      void qc.invalidateQueries({ queryKey: ['mcpServers', orgId] });
      void qc.invalidateQueries({ queryKey: ['cliTools', orgId] });
      qc.setQueryData<AgentDTO[]>(agentsKey(orgId), (list) => {
        if (!list) return list;
        return list.some((a) => a.id === agent.id)
          ? // O evento é igual para todos; a permissão por pessoa vem só da listagem.
            list.map((a) =>
              a.id === agent.id
                ? {
                    ...agent,
                    ...(a.canManage === undefined
                      ? {}
                      : { canManage: a.canManage }),
                  }
                : a,
            )
          : [...list, agent];
      });
      qc.setQueriesData<ChannelMembers>(
        { queryKey: ['members', orgId] },
        (prev) =>
          prev?.agents.some((a) => a.id === agent.id)
            ? {
                ...prev,
                agents: prev.agents.map((a) =>
                  a.id === agent.id ? toChannelAgent(agent) : a,
                ),
              }
            : prev,
      );
      return;
    }
    case 'agent.activity': {
      // só a atividade muda; sem o agente no cache, não inventa nada
      qc.setQueryData<AgentDTO[]>(agentsKey(orgId), (list) =>
        list?.map((a) =>
          a.id === event.agentId ? { ...a, activity: event.activity } : a,
        ),
      );
      return;
    }
    case 'team.updated': {
      const team = event.team;
      void qc.invalidateQueries({ queryKey: ['teamMemory', orgId, team.id] });
      void qc.invalidateQueries({ queryKey: ['teamSkills', orgId, team.id] });
      void qc.invalidateQueries({ queryKey: ['agentSkills', orgId] });
      qc.setQueryData<TeamDTO[]>(teamsKey(orgId), (list) => {
        if (!list) return list;
        return list.some((x) => x.id === team.id)
          ? list.map((x) => (x.id === team.id ? team : x))
          : [...list, team];
      });
      // cada agente carrega seus times: a lista de agentes ficou velha
      void qc.invalidateQueries({ queryKey: agentsKey(orgId) });
      return;
    }
    case 'team.deleted': {
      qc.setQueryData<TeamDTO[]>(teamsKey(orgId), (list) =>
        list?.filter((x) => x.id !== event.teamId),
      );
      void qc.invalidateQueries({ queryKey: agentsKey(orgId) });
      return;
    }
    case 'agent.deleted': {
      const id = event.agentId;
      qc.setQueryData<AgentDTO[]>(agentsKey(orgId), (list) =>
        list?.filter((a) => a.id !== id),
      );
      qc.setQueriesData<ChannelMembers>(
        { queryKey: ['members', orgId] },
        (prev) =>
          prev?.agents.some((a) => a.id === id)
            ? { ...prev, agents: prev.agents.filter((a) => a.id !== id) }
            : prev,
      );
      qc.setQueryData<ChannelSummary[]>(channelsKey(orgId), (list) =>
        list?.map((c) =>
          c.chiefAgentId === id ? { ...c, chiefAgentId: null } : c,
        ),
      );
      return;
    }
  }
}
