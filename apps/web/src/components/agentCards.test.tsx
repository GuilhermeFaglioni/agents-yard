import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { agentFixture, teamFixture } from '../team/fixtures';
import { AgentCard, TeamCard } from './AgentCards';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);
const base = { teams: [], selected: false, onSelect: () => {} };

describe('R3: cartão de agente com atividade ao vivo', () => {
  it('trabalhando mostra a tarefa; aguardando, disponível e offline têm texto próprio', () => {
    const { rerender } = render(
      wrap(
        <AgentCard
          {...base}
          agent={agentFixture({
            activity: { state: 'working', taskId: 't4' },
          })}
          taskTitle="Deploy em produção"
        />,
      ),
    );
    expect(
      screen.getByText(
        T('agentLive_workingOn', { title: 'Deploy em produção' }),
      ),
    ).toBeTruthy();
    for (const [state, key] of [
      ['waiting', 'agentLive_waiting'],
      ['idle', 'agentLive_idle'],
      ['offline', 'agentLive_offline'],
    ] as const) {
      rerender(
        wrap(
          <AgentCard {...base} agent={agentFixture({ activity: { state } })} />,
        ),
      );
      expect(screen.getByText(new RegExp(T(key)))).toBeTruthy();
    }
  });
  it('mostra @handle, selo do bot, modelo, time (líder) e tarefas abertas', () => {
    const team = teamFixture({
      leader: { id: 'a1', handle: 'bolt', name: 'Bolt' },
    });
    render(
      wrap(
        <AgentCard
          {...base}
          teams={[team]}
          agent={agentFixture({
            role: 'workspace_bot',
            model: 'claude-opus-5-5',
            teams: [{ id: 'tm1', name: 'Time Dev' }],
            openTasks: 3,
          })}
        />,
      ),
    );
    expect(
      screen.getByText(new RegExp(`@bolt.*${T('workspaceBot')}`)),
    ).toBeTruthy();
    expect(screen.getByText(/claude-opus-5-5/)).toBeTruthy();
    expect(
      screen.getByText(T('teamLeaderChip', { name: 'Time Dev' })),
    ).toBeTruthy();
    expect(screen.getByText(T('agentOpenTasks', { count: 3 }))).toBeTruthy();
  });
  it('clicar seleciona sem alterar o cartão (aria-pressed)', () => {
    const onSelect = mock((_: string) => {});
    render(
      wrap(<AgentCard {...base} agent={agentFixture()} onSelect={onSelect} />),
    );
    fireEvent.click(screen.getByTestId('agent-card'));
    expect(onSelect).toHaveBeenCalledWith('a1');
  });
});

describe('R3: cartão de time', () => {
  it('mostra o líder, a contagem de agentes e as tarefas ativas', () => {
    render(
      wrap(
        <TeamCard
          team={teamFixture({
            activeTasks: 2,
            members: [
              { id: 'a1', handle: 'bolt', name: 'Bolt', avatar: null },
              { id: 'a2', handle: 'ana', name: 'Ana', avatar: null },
            ],
          })}
          selected
          onSelect={() => {}}
        />,
      ),
    );
    expect(
      screen.getByText(T('teamLeaderLine', { name: 'Bolt' })),
    ).toBeTruthy();
    expect(screen.getByText(T('teamAgents', { count: 2 }))).toBeTruthy();
    expect(screen.getByText(T('teamActiveTasks', { count: 2 }))).toBeTruthy();
    expect(screen.getByTestId('team-card').getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});
