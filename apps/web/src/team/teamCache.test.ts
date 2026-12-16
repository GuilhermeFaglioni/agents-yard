import { describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChannelMembers, ChannelSummary } from '../chat/api';
import type { TeamDTO } from '../chat/types';
import { agentFixture, channelFixture, teamFixture } from './fixtures';
import { applyTeamEvent, teamsKey } from './teamCache';

const setup = () => {
  const qc = new QueryClient();
  qc.setQueryData<ChannelSummary[]>(
    ['channels', 'o1'],
    [
      {
        id: 'c1',
        name: 'geral',
        topic: '',
        chiefAgentId: null,
        agentsAlwaysReply: false,
        createdAt: new Date(0).toISOString(),
        kind: 'channel',
        dmWith: null,
        unread: 0,
      },
    ],
  );
  qc.setQueryData<ChannelMembers>(['members', 'o1', 'c1'], {
    members: [{ id: 'm1', name: 'Ana' }],
    agents: [{ id: 'a1', name: 'Bolt', handle: 'bolt', avatar: null }],
  });
  qc.setQueryData(['agents', 'o1'], [agentFixture()]);
  return qc;
};

describe('A3: eventos do time no cache', () => {
  it('channel.updated troca tópico/chefe do canal na lista', () => {
    const qc = setup();
    applyTeamEvent(qc, 'o1', {
      type: 'channel.updated',
      channel: channelFixture({ topic: 'Bom dia', chiefAgentId: 'a1' }),
    });
    const list = qc.getQueryData<ChannelSummary[]>(['channels', 'o1']);
    expect(list?.[0]?.topic).toBe('Bom dia');
    expect(list?.[0]?.chiefAgentId).toBe('a1');
  });

  it('channel.created entra na lista uma vez só', () => {
    const qc = setup();
    const ev = {
      type: 'channel.created' as const,
      channel: channelFixture({ id: 'c2', name: 'dev' }),
    };
    applyTeamEvent(qc, 'o1', ev);
    applyTeamEvent(qc, 'o1', ev);
    expect(qc.getQueryData<ChannelSummary[]>(['channels', 'o1'])).toHaveLength(
      2,
    );
  });

  it('channel.members converte MemberRef[] em pessoas + agentes', () => {
    const qc = setup();
    applyTeamEvent(qc, 'o1', {
      type: 'channel.members',
      channelId: 'c1',
      members: [
        { kind: 'member', id: 'm1', name: 'Ana' },
        { kind: 'member', id: 'm2', name: 'Bia' },
        {
          kind: 'agent',
          id: 'a2',
          handle: 'yardie',
          name: 'Yardie',
          role: 'workspace_bot',
        },
      ],
    });
    const m = qc.getQueryData<ChannelMembers>(['members', 'o1', 'c1']);
    expect(m?.members.map((x) => x.name)).toEqual(['Ana', 'Bia']);
    expect(m?.agents.map((x) => x.handle)).toEqual(['yardie']);
  });

  it('agent.updated atualiza a lista de agentes e o nome nos canais', () => {
    const qc = setup();
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: agentFixture({ name: 'Bolt 2', handle: 'bolt2' }),
    });
    expect(
      qc.getQueryData<{ name: string }[]>(['agents', 'o1'])?.[0]?.name,
    ).toBe('Bolt 2');
    const m = qc.getQueryData<ChannelMembers>(['members', 'o1', 'c1']);
    expect(m?.agents[0]).toMatchObject({ name: 'Bolt 2', handle: 'bolt2' });
  });

  it('GUI-34: agent.updated preserva canManage do cache (o evento não traz permissão por pessoa)', () => {
    const qc = setup();
    qc.setQueryData(['agents', 'o1'], [agentFixture({ canManage: true })]);
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: agentFixture({ name: 'Bolt 2' }),
    });
    expect(
      qc.getQueryData<{ canManage?: boolean }[]>(['agents', 'o1'])?.[0]
        ?.canManage,
    ).toBe(true);
  });

  it('agent.updated invalida conectores MCP/CLI (linkedAgentIds)', () => {
    const qc = setup();
    qc.setQueryData(['mcpServers', 'o1'], []);
    qc.setQueryData(['cliTools', 'o1'], []);
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: agentFixture(),
    });
    expect(qc.getQueryState(['mcpServers', 'o1'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['cliTools', 'o1'])?.isInvalidated).toBe(true);
  });

  it('agent.updated de agente novo entra na lista', () => {
    const qc = setup();
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: agentFixture({ id: 'a9', handle: 'novo' }),
    });
    expect(qc.getQueryData<unknown[]>(['agents', 'o1'])).toHaveLength(2);
  });

  it('agent.deleted some da lista, dos canais e zera o chefe', () => {
    const qc = setup();
    qc.setQueryData<ChannelSummary[]>(
      ['channels', 'o1'],
      [
        {
          id: 'c1',
          name: 'geral',
          topic: '',
          chiefAgentId: 'a1',
          agentsAlwaysReply: false,
          createdAt: new Date(0).toISOString(),
          kind: 'channel',
          dmWith: null,
          unread: 0,
        },
      ],
    );
    applyTeamEvent(qc, 'o1', { type: 'agent.deleted', agentId: 'a1' });
    expect(qc.getQueryData<unknown[]>(['agents', 'o1'])).toHaveLength(0);
    expect(
      qc.getQueryData<ChannelMembers>(['members', 'o1', 'c1'])?.agents,
    ).toHaveLength(0);
    expect(
      qc.getQueryData<ChannelSummary[]>(['channels', 'o1'])?.[0]?.chiefAgentId,
    ).toBeNull();
  });

  it('sem cache carregado, não inventa dados', () => {
    const qc = new QueryClient();
    applyTeamEvent(qc, 'o1', { type: 'agent.deleted', agentId: 'a1' });
    expect(qc.getQueryData(['agents', 'o1'])).toBeUndefined();
  });
});

describe('P3: canais da lista lateral', () => {
  it('channel.members de canal ausente da lista invalida a lista', () => {
    const qc = setup();
    applyTeamEvent(
      qc,
      'o1',
      {
        type: 'channel.members',
        channelId: 'zz',
        members: [{ kind: 'member', id: 'm1', name: 'Ana' }],
      },
      'm1',
    );
    expect(qc.getQueryState(['channels', 'o1'])?.isInvalidated).toBe(true);
  });
  it('removido do canal: sai da lista lateral', () => {
    const qc = setup();
    applyTeamEvent(
      qc,
      'o1',
      {
        type: 'channel.members',
        channelId: 'c1',
        members: [{ kind: 'member', id: 'outro', name: 'X' }],
      },
      'm1',
    );
    expect(qc.getQueryData<ChannelSummary[]>(['channels', 'o1'])).toEqual([]);
  });
  it('continuando membro, o canal permanece', () => {
    const qc = setup();
    applyTeamEvent(
      qc,
      'o1',
      {
        type: 'channel.members',
        channelId: 'c1',
        members: [{ kind: 'member', id: 'm1', name: 'Ana' }],
      },
      'm1',
    );
    expect(qc.getQueryData<ChannelSummary[]>(['channels', 'o1'])).toHaveLength(
      1,
    );
  });
  it('channel.created entra na lista', () => {
    const qc = setup();
    applyTeamEvent(qc, 'o1', {
      type: 'channel.created',
      channel: channelFixture({ id: 'c9', name: 'novo' }),
    });
    expect(
      qc.getQueryData<ChannelSummary[]>(['channels', 'o1'])?.map((c) => c.id),
    ).toEqual(['c1', 'c9']);
  });
});

describe('passo 5: times e atividade ao vivo no cache', () => {
  const setupTeams = () => {
    const qc = setup();
    qc.setQueryData<TeamDTO[]>(teamsKey('o1'), [teamFixture()]);
    return qc;
  };
  it('agent.activity troca só a atividade do agente na lista', () => {
    const qc = setupTeams();
    applyTeamEvent(qc, 'o1', {
      type: 'agent.activity',
      agentId: 'a1',
      activity: { state: 'working', runId: 'r1', taskId: 't1' },
    });
    const a = qc.getQueryData<ReturnType<typeof agentFixture>[]>([
      'agents',
      'o1',
    ])?.[0];
    expect(a?.activity).toEqual({
      state: 'working',
      runId: 'r1',
      taskId: 't1',
    });
    expect(a?.name).toBe('Bolt');
  });
  it('agent.activity de agente desconhecido não inventa nada', () => {
    const qc = setupTeams();
    applyTeamEvent(qc, 'o1', {
      type: 'agent.activity',
      agentId: 'zz',
      activity: { state: 'working' },
    });
    expect(qc.getQueryData<unknown[]>(['agents', 'o1'])).toHaveLength(1);
  });
  it('team.updated entra na lista uma vez e substitui o existente', () => {
    const qc = setupTeams();
    const ev = {
      type: 'team.updated' as const,
      team: teamFixture({ id: 'tm2', name: 'Conteúdo' }),
    };
    applyTeamEvent(qc, 'o1', ev);
    applyTeamEvent(qc, 'o1', ev);
    applyTeamEvent(qc, 'o1', {
      type: 'team.updated',
      team: teamFixture({ name: 'Dev 2' }),
    });
    const list = qc.getQueryData<TeamDTO[]>(teamsKey('o1')) ?? [];
    expect(list.map((t) => t.name)).toEqual(['Dev 2', 'Conteúdo']);
  });
  it('team.deleted remove o time', () => {
    const qc = setupTeams();
    applyTeamEvent(qc, 'o1', { type: 'team.deleted', teamId: 'tm1' });
    expect(qc.getQueryData<TeamDTO[]>(teamsKey('o1'))).toEqual([]);
  });
  it('team.updated revalida os agentes (a lista de times de cada agente mudou)', () => {
    const qc = setupTeams();
    applyTeamEvent(qc, 'o1', { type: 'team.updated', team: teamFixture() });
    expect(qc.getQueryState(['agents', 'o1'])?.isInvalidated).toBe(true);
  });
});
