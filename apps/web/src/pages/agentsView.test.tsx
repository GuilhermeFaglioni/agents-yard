import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { applyTeamEvent } from '../team/teamCache';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
// A aba do painel fica no localStorage; outro arquivo pode ter deixado outra aba aberta.
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const fake = () => createFakeChat().api;
const mount = (
  api: ChatApi,
  over: Partial<Parameters<typeof AgentsView>[0]> = {},
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) => {
  const props = {
    api,
    orgId: 'o1',
    isOwner: true,
    tab: 'agents' as AgentsTab,
    onTab: () => {},
    onSelect: () => {},
    onOpenTask: () => {},
    ...over,
  };
  const r = render(
    <Harness qc={qc}>
      <AgentsView {...props} />
    </Harness>,
  );
  return { ...r, qc, props };
};
const card = (name: string) =>
  screen
    .getAllByTestId('agent-card')
    .find((c) => c.textContent?.includes(name)) as HTMLElement;

describe('R3/A4: agentes', () => {
  it('cartões com atividade ao vivo; muda quando chega agent.activity', async () => {
    const { qc } = mount(fake());
    await screen.findAllByTestId('agent-card');
    expect(
      within(card('Léo')).getByText(new RegExp(T('agentLive_idle'))),
    ).toBeTruthy();
    act(() => {
      applyTeamEvent(qc, 'o1', {
        type: 'agent.activity',
        agentId: 'a5',
        activity: { state: 'working', taskId: 't4' },
      });
    });
    expect(
      await within(card('Léo')).findByText(
        T('agentLive_workingOn', { title: 'Deploy em produção' }),
      ),
    ).toBeTruthy();
  });

  it('abas Agentes/Times (tablist) e busca filtram a lista', async () => {
    const onTab = mock((_: AgentsTab) => {});
    mount(fake(), { onTab });
    await screen.findAllByTestId('agent-card');
    const tabs = screen.getByRole('tablist', { name: T('agentsTabsLabel') });
    expect(within(tabs).getAllByRole('tab')).toHaveLength(2);
    fireEvent.click(within(tabs).getByRole('tab', { name: /Times/ }));
    expect(onTab).toHaveBeenCalledWith('teams');
    fireEvent.change(screen.getByLabelText(T('agentsSearchLabel')), {
      target: { value: 'bia' },
    });
    expect(screen.getAllByTestId('agent-card')).toHaveLength(1);
  });

  it('clicar no cartão abre o perfil no painel (sem mudar o cartão)', async () => {
    const onSelect = mock((_: string) => {});
    const api = fake();
    const { rerender, props, qc } = mount(api, { onSelect });
    await screen.findAllByTestId('agent-card');
    fireEvent.click(card('Renato Augusto'));
    expect(onSelect).toHaveBeenCalledWith('a3');
    rerender(
      <Harness qc={qc}>
        <AgentsView {...props} selectedId="a3" />
      </Harness>,
    );
    expect(await screen.findByText(T('agentBrainTitle'))).toBeTruthy();
  });

  it('cria agente em 3 etapas com avatar: POST e depois PATCH avatar; time opcional', async () => {
    const api = fake();
    const createAgent = mock(api.createAgent);
    const updateAgent = mock(api.updateAgent);
    const addTeamMember = mock(api.addTeamMember);
    mount({ ...api, createAgent, updateAgent, addTeamMember } as ChatApi);
    await screen.findAllByTestId('agent-card');
    fireEvent.click(
      screen.getAllByRole('button', {
        name: new RegExp(T('agentCardNew')),
      })[0] as HTMLElement,
    );
    const dlg = await screen.findByRole('dialog');
    // etapa 1: validação
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    expect(await within(dlg).findAllByRole('alert')).not.toHaveLength(0);
    fireEvent.change(
      within(dlg).getByLabelText(new RegExp(`^${T('agentName')}`)),
      { target: { value: 'Marina Souza' } },
    );
    expect(
      (within(dlg).getByLabelText(T('agentHandle')) as HTMLInputElement).value,
    ).toBe('marina_souza');
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    // etapa 2: builder
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('avatarOpt_coque') }),
    );
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    // etapa 3
    fireEvent.change(within(dlg).getByLabelText(T('agentTeamOptional')), {
      target: { value: 'tm2' },
    });
    fireEvent.click(within(dlg).getByText(T('agentCreate')));
    await waitFor(() => expect(addTeamMember).toHaveBeenCalled());
    expect(createAgent.mock.calls[0]?.[1]).toMatchObject({
      handle: 'marina_souza',
      name: 'Marina Souza',
    });
    expect(updateAgent.mock.calls[0]?.[2]).toMatchObject({
      avatar: { hair: 'coque' },
    });
    expect(addTeamMember.mock.calls[0]?.[1]).toBe('tm2');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      await screen.findByText(T('agentCreated', { handle: 'marina_souza' })),
    ).toBeTruthy();
  });

  it('handle em uso volta à etapa de identidade com o erro', async () => {
    const api = fake();
    mount({
      ...api,
      createAgent: async () => {
        throw new ApiError(409, 'handle_taken');
      },
    } as ChatApi);
    await screen.findAllByTestId('agent-card');
    fireEvent.click(
      screen.getAllByRole('button', {
        name: new RegExp(T('agentCardNew')),
      })[0] as HTMLElement,
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('agentName')), {
      target: { value: 'Yardie 2' },
    });
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.click(within(dlg).getByText(T('agentCreate')));
    expect(await within(dlg).findByText(T('errHandleTaken'))).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('edita no painel (Configurar), edita avatar e apaga com confirmação', async () => {
    const api = fake();
    const updateAgent = mock(api.updateAgent);
    const deleteAgent = mock(api.deleteAgent);
    mount({ ...api, updateAgent, deleteAgent } as ChatApi, {
      selectedId: 'a5',
    });
    await screen.findAllByTestId('agent-card');
    fireEvent.click(screen.getByRole('tab', { name: T('agentPanelConfig') }));
    const name = (await screen.findByLabelText(
      T('agentName'),
    )) as HTMLInputElement;
    expect(name.value).toBe('Léo');
    fireEvent.change(name, { target: { value: 'Leonardo' } });
    fireEvent.submit(name.closest('form') as HTMLFormElement);
    await waitFor(() => expect(updateAgent).toHaveBeenCalled());
    expect(updateAgent.mock.calls[0]?.[2]).toMatchObject({ name: 'Leonardo' });
    // avatar
    fireEvent.click(screen.getByText(T('agentAvatarEdit')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('avatarOpt_longo') }),
    );
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    await waitFor(() => expect(updateAgent.mock.calls.length).toBe(2));
    expect(updateAgent.mock.calls[1]?.[2]).toMatchObject({
      avatar: { hair: 'longo' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // apagar: só depois de confirmar
    fireEvent.click(
      screen.getByText(T('agentDangerButton', { name: 'Leonardo' })),
    );
    const confirm = await screen.findByRole('alertdialog');
    expect(deleteAgent).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByText(T('agentDelete')));
    await waitFor(() => expect(deleteAgent).toHaveBeenCalled());
  });

  it('agente ocupado: apagar mostra o erro no painel', async () => {
    const api = fake();
    mount(api, { selectedId: 'a3' });
    await screen.findAllByTestId('agent-card');
    fireEvent.click(screen.getByRole('tab', { name: T('agentPanelConfig') }));
    fireEvent.click(
      await screen.findByText(
        T('agentDangerButton', { name: 'Renato Augusto' }),
      ),
    );
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByText(
        T('agentDelete'),
      ),
    );
    expect(await screen.findByText(T('errAgentBusy'))).toBeTruthy();
  });

  it('estados: carregando (skeleton), vazio e erro com "Tentar de novo"', async () => {
    const never = new Promise<never>(() => {});
    const { unmount } = mount({ ...fake(), agents: () => never } as ChatApi);
    expect(document.querySelector('.ay-skel')).not.toBeNull();
    unmount();
    const empty = mount({ ...fake(), agents: async () => [] } as ChatApi);
    expect(await screen.findByText(T('agentsEmptyTitle'))).toBeTruthy();
    empty.unmount();
    mount({
      ...fake(),
      agents: async () => {
        throw new ApiError(500);
      },
    } as ChatApi);
    expect(await screen.findByText(T('agentsErrorTitle'))).toBeTruthy();
    expect(screen.getByText(new RegExp(T('retry')))).toBeTruthy();
  });

  it('o "+" da lateral (?new=agent) abre o modal e limpa a busca', async () => {
    const onNewHandled = mock(() => {});
    mount(fake(), { newKind: 'agent', onNewHandled });
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(onNewHandled).toHaveBeenCalled();
  });
});

describe('R3/A5: times', () => {
  const teams = (
    over: Partial<Parameters<typeof AgentsView>[0]> = {},
    api = fake(),
  ) => mount(api, { tab: 'teams', ...over });
  it('cartões de time com líder e contagem', async () => {
    teams();
    const cards = await screen.findAllByTestId('team-card');
    expect(cards).toHaveLength(2);
    expect(
      within(cards[0] as HTMLElement).getByText(
        T('teamLeaderLine', { name: 'Yardie' }),
      ),
    ).toBeTruthy();
  });

  it('cria time com líder e membros (líder sempre membro)', async () => {
    const api = fake();
    const createTeam = mock(api.createTeam);
    const addTeamMember = mock(api.addTeamMember);
    teams({}, { ...api, createTeam, addTeamMember } as ChatApi);
    await screen.findAllByTestId('team-card');
    fireEvent.click(
      screen.getAllByRole('button', {
        name: new RegExp(T('teamCardNew')),
      })[0] as HTMLElement,
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    expect(await within(dlg).findByText(T('teamErrName'))).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(new RegExp(T('teamName'))), {
      target: { value: 'Atendimento' },
    });
    fireEvent.change(
      within(dlg).getByLabelText(new RegExp(T('teamLeaderField'))),
      { target: { value: 'a2' } },
    );
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.click(within(dlg).getByRole('checkbox', { name: /Bia/ }));
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    await waitFor(() => expect(addTeamMember).toHaveBeenCalled());
    expect(createTeam.mock.calls[0]?.[1]).toEqual({
      name: 'Atendimento',
      leaderAgentId: 'a2',
      kind: 'general',
    });
    expect(addTeamMember.mock.calls.map((c) => c[2])).toEqual(['a4']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('nome em uso mostra o erro e mantém o modal', async () => {
    teams({}, {
      ...fake(),
      createTeam: async () => {
        throw new ApiError(409, 'team_name_taken');
      },
    } as ChatApi);
    await screen.findAllByTestId('team-card');
    fireEvent.click(
      screen.getAllByRole('button', {
        name: new RegExp(T('teamCardNew')),
      })[0] as HTMLElement,
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(new RegExp(T('teamName'))), {
      target: { value: 'Time Dev' },
    });
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.submit(within(dlg).getByRole('form', { hidden: true }));
    expect(await within(dlg).findByText(T('errTeamName'))).toBeTruthy();
  });

  it('troca o líder, remove membro (líder não) e exclui com confirmação', async () => {
    const api = fake();
    const updateTeam = mock(api.updateTeam);
    const removeTeamMember = mock(api.removeTeamMember);
    const deleteTeam = mock(api.deleteTeam);
    teams({ selectedId: 'tm1' }, {
      ...api,
      updateTeam,
      removeTeamMember,
      deleteTeam,
    } as ChatApi);
    await screen.findAllByTestId('team-card');
    // membros
    fireEvent.click(screen.getByRole('tab', { name: T('teamPanelMembers') }));
    const removeLeader = (await screen.findByRole('button', {
      name: T('teamMemberRemove', { name: 'Yardie' }),
    })) as HTMLButtonElement;
    expect(removeLeader.disabled).toBe(true);
    fireEvent.click(
      screen.getByRole('button', {
        name: T('teamMemberRemove', { name: 'Revisor' }),
      }),
    );
    await waitFor(() => expect(removeTeamMember).toHaveBeenCalled());
    expect(removeTeamMember.mock.calls[0]?.[2]).toBe('a2');
    // configurar: líder
    fireEvent.click(screen.getByRole('tab', { name: T('teamPanelConfig') }));
    fireEvent.change(await screen.findByLabelText(T('teamLeaderField')), {
      target: { value: 'a3' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(updateTeam).toHaveBeenCalled());
    expect(updateTeam.mock.calls[0]?.[2]).toMatchObject({
      leaderAgentId: 'a3',
    });
    // excluir
    fireEvent.click(
      screen.getByText(T('teamDangerButton', { name: 'Time Dev' })),
    );
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByText(T('teamDelete')),
    );
    await waitFor(() => expect(deleteTeam).toHaveBeenCalled());
  });

  it('remover o líder pelo servidor mostra o erro "troque o líder"', async () => {
    const api = fake();
    teams({ selectedId: 'tm1' }, {
      ...api,
      removeTeamMember: async () => {
        throw new ApiError(409, 'team_leader_required');
      },
    } as ChatApi);
    await screen.findAllByTestId('team-card');
    fireEvent.click(screen.getByRole('tab', { name: T('teamPanelMembers') }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('teamMemberRemove', { name: 'Revisor' }),
      }),
    );
    expect(await screen.findByText(T('teamLeaderRemoveBlocked'))).toBeTruthy();
  });
});

describe('autorização: não-owner não gerencia agentes/times', () => {
  it('agentes: sem botão criar, sem card tracejado, sem aba Configurar, ?new= ignorado', async () => {
    const onNewHandled = mock(() => {});
    mount(fake(), { isOwner: false, newKind: 'agent', onNewHandled });
    await screen.findAllByTestId('agent-card');
    expect(
      screen.queryAllByRole('button', { name: new RegExp(T('agentCardNew')) }),
    ).toHaveLength(0);
    expect(document.querySelector('.add-card')).toBeNull();
    expect(
      screen.queryByRole('tab', { name: T('agentPanelConfig') }),
    ).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onNewHandled).toHaveBeenCalled();
  });

  it('times: sem criar, sem abas Membros/Configurar', async () => {
    mount(fake(), {
      isOwner: false,
      tab: 'teams' as AgentsTab,
      selectedId: 'tm1',
    });
    await screen.findByText(T('agentsHeadTeams'));
    expect(
      screen.queryAllByRole('button', { name: new RegExp(T('teamCardNew')) }),
    ).toHaveLength(0);
    expect(document.querySelector('.add-card')).toBeNull();
    expect(
      screen.queryByRole('tab', { name: T('teamPanelMembers') }),
    ).toBeNull();
    expect(
      screen.queryByRole('tab', { name: T('teamPanelConfig') }),
    ).toBeNull();
    expect(
      screen.getByRole('tab', { name: T('teamPanelOverview') }),
    ).toBeTruthy();
  });

  it('owner vê tudo', async () => {
    mount(fake());
    await screen.findAllByTestId('agent-card');
    expect(document.querySelector('.add-card')).not.toBeNull();
    expect(
      screen.getByRole('tab', { name: T('agentPanelConfig') }),
    ).toBeTruthy();
  });

  it('apagar o agente selecionado limpa a seleção da URL', async () => {
    const onClearSelection = mock(() => {});
    mount(fake(), { onClearSelection, selectedId: 'a5' });
    await screen.findAllByTestId('agent-card');
    fireEvent.click(screen.getByRole('tab', { name: T('agentPanelConfig') }));
    fireEvent.click(
      await screen.findByText(T('agentDangerButton', { name: 'Léo' })),
    );
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByText(T('agentDelete')));
    await waitFor(() => expect(onClearSelection).toHaveBeenCalled());
  });
});
