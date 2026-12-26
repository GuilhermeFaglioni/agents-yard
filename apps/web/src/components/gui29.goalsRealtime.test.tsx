import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { Realtime, RealtimeHandlers } from '../chat/realtime';
import { type AgentDTO, isTeamEvent, type ServerEvent } from '../chat/types';
import { agentGoalsKey, applyGoalEvent } from '../goals/cache';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness } from '../testShell';
import { AgentGoalsTab } from './AgentGoalsTab';

const { act, cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

const goalEvent = (agentId: string, goalId: string) =>
  ({ type: 'agent.goal.updated', agentId, goalId }) satisfies ServerEvent;

describe('GUI-29 · agent.goal.updated em tempo real', () => {
  it('A6: revalida só os objetivos do agente citado', () => {
    const qc = new QueryClient();
    qc.setQueryData(agentGoalsKey('o1', 'a3'), []);
    qc.setQueryData(agentGoalsKey('o1', 'a4'), []);
    applyGoalEvent(qc, 'o1', {
      type: 'agent.goal.updated',
      agentId: 'a3',
      goalId: 'g1',
    });
    expect(qc.getQueryState(agentGoalsKey('o1', 'a3'))?.isInvalidated).toBe(
      true,
    );
    expect(qc.getQueryState(agentGoalsKey('o1', 'a4'))?.isInvalidated).toBe(
      false,
    );
  });

  it('A7: o evento de objetivo não é evento de time', () => {
    expect(isTeamEvent(goalEvent('a3', 'g1'))).toBe(false);
  });

  it('A6: a aba aberta mostra o objetivo criado em outra aba sem ação da pessoa', async () => {
    let handlers: RealtimeHandlers | undefined;
    const realtime: Realtime = {
      connect: (_o, h) => {
        handlers = h;
        return () => {};
      },
    };
    const api = createFakeChat().api as ChatApi;
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const agent = (await api.agents('o1')).find(
      (a) => a.id === 'a3',
    ) as AgentDTO;
    // biome-ignore lint/correctness/noComponentHookFactories: componente de teste com o hook de realtime
    const Live = () => {
      useTeamRealtime(realtime, 'o1');
      return <AgentGoalsTab api={api} orgId="o1" agent={agent} canManage />;
    };
    render(
      <Harness shell={false} qc={qc}>
        <Live />
      </Harness>,
    );
    await screen.findByText('Zerar a fila de revisão de PRs.');
    const goal = await api.createGoal(
      'o1',
      'a3',
      'Objetivo vindo de outra aba.',
    );
    expect(screen.queryByText('Objetivo vindo de outra aba.')).toBeNull();
    act(() => handlers?.onEvent(goalEvent('a3', goal.id)));
    expect(
      await screen.findByText('Objetivo vindo de outra aba.'),
    ).toBeTruthy();
  });
});
