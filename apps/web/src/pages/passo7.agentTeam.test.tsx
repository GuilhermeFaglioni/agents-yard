import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { applyTeamEvent } from '../team/teamCache';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);
const fake = () => createFakeChat().api;
const mount = (
  api: ChatApi,
  over: Partial<Parameters<typeof AgentsView>[0]> = {},
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) => {
  render(
    <Harness qc={qc}>
      <AgentsView
        api={api}
        orgId="o1"
        isOwner
        tab={'agents' as AgentsTab}
        onTab={() => {}}
        onSelect={() => {}}
        onOpenTask={() => {}}
        selectedId="a3"
        {...over}
      />
    </Harness>,
  );
  return { qc };
};
const openTab = async (name: string) => {
  await screen.findAllByTestId('agent-card');
  fireEvent.click(screen.getByRole('tab', { name }));
};
const sw = (name: string) =>
  screen.getByRole('switch', { name }) as HTMLButtonElement;

describe('agente: aba Ferramentas', () => {
  it('lista as 8 ferramentas, selos de aprovação e salva ao alternar', async () => {
    const api = fake();
    const updateAgent = mock(api.updateAgent);
    mount({ ...api, updateAgent } as ChatApi);
    await openTab(T('agentPanelTools'));
    for (const n of [
      'Read',
      'Glob',
      'Grep',
      'Write',
      'Edit',
      'Bash',
      'WebFetch',
      'WebSearch',
    ])
      expect(await screen.findByRole('switch', { name: n })).toBeTruthy();
    expect(screen.getAllByText(T('toolNoApproval'))).toHaveLength(2);
    expect(screen.getAllByText(T('toolNeedsApproval'))).toHaveLength(3);
    expect(sw('Bash').getAttribute('aria-checked')).toBe('true');
    expect(sw('WebSearch').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw('WebSearch'));
    await waitFor(() => expect(updateAgent).toHaveBeenCalled());
    expect(updateAgent.mock.calls[0]?.[2]).toEqual({
      tools: ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash', 'WebSearch'],
    });
  });

  it('Restaurar padrão volta às seis ferramentas originais', async () => {
    const api = fake();
    const updateAgent = mock(api.updateAgent);
    mount({ ...api, updateAgent } as ChatApi);
    await openTab(T('agentPanelTools'));
    fireEvent.click(await screen.findByText(T('toolsRestore')));
    await waitFor(() => expect(updateAgent).toHaveBeenCalled());
    expect(updateAgent.mock.calls[0]?.[2]).toEqual({
      tools: ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash'],
    });
  });

  it('não-dono vê as chaves bloqueadas e a faixa "só o dono edita"', async () => {
    mount(fake(), { isOwner: false });
    await openTab(T('agentPanelTools'));
    expect(await screen.findByText(T('ownerOnlyStrip'))).toBeTruthy();
    expect(sw('Bash').disabled).toBe(true);
  });
});

describe('agente: aba Memória', () => {
  it('mostra a memória, contador n / 8.000, salva só se mudou', async () => {
    const api = fake();
    const setAgentMemory = mock(api.setAgentMemory);
    mount({ ...api, setAgentMemory } as ChatApi);
    await openTab(T('agentPanelMemory'));
    const ta = (await screen.findByLabelText(
      T('memoryLabel'),
    )) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe('Prefere respostas curtas.'));
    expect(screen.getByTestId('memory-counter').textContent).toMatch(
      /^25 \/ 8[.,]000$/,
    );
    const save = screen.getByText(T('memorySave')) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(ta, { target: { value: 'Outra nota' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(setAgentMemory).toHaveBeenCalled());
    expect(setAgentMemory.mock.calls[0]?.[1]).toBe('a3');
    expect(setAgentMemory.mock.calls[0]?.[2]).toBe('Outra nota');
  });

  it('acima de 8.000: aviso "excede em N" e Salvar desativado', async () => {
    mount(fake());
    await openTab(T('agentPanelMemory'));
    const ta = (await screen.findByLabelText(
      T('memoryLabel'),
    )) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: 'x'.repeat(8003) } });
    expect(screen.getByText(T('memoryOver', { n: 3 }))).toBeTruthy();
    expect(
      (screen.getByText(T('memorySave')) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('Limpar pede confirmação e grava vazio', async () => {
    const api = fake();
    const setAgentMemory = mock(api.setAgentMemory);
    mount({ ...api, setAgentMemory } as ChatApi);
    await openTab(T('agentPanelMemory'));
    await waitFor(() =>
      expect(
        (screen.getByLabelText(T('memoryLabel')) as HTMLTextAreaElement).value,
      ).not.toBe(''),
    );
    fireEvent.click(screen.getByText(T('memoryClear')));
    const dlg = await screen.findByRole('alertdialog');
    expect(setAgentMemory).not.toHaveBeenCalled();
    fireEvent.click(within(dlg).getByText(T('memoryClearConfirm')));
    await waitFor(() => expect(setAgentMemory).toHaveBeenCalled());
    expect(setAgentMemory.mock.calls[0]?.[2]).toBe('');
  });

  it('membro lê, mas não edita nem limpa', async () => {
    mount(fake(), { isOwner: false });
    await openTab(T('agentPanelMemory'));
    const ta = (await screen.findByLabelText(
      T('memoryLabel'),
    )) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe('Prefere respostas curtas.'));
    expect(ta.readOnly).toBe(true);
    expect(screen.queryByText(T('memorySave'))).toBeNull();
    expect(screen.queryByText(T('memoryClear'))).toBeNull();
    expect(screen.getByText(T('ownerOnlyStrip'))).toBeTruthy();
  });
});

describe('agente: aba Skills', () => {
  it('lista as skills com o escopo de cada e quais estão em vigor', async () => {
    mount(fake());
    await openTab(T('agentPanelSkills'));
    await screen.findByText('revisao-pr');
    expect(sw('revisao-pr').getAttribute('aria-checked')).toBe('true');
    expect(sw('deploy').getAttribute('aria-checked')).toBe('true');
    expect(sw('qa-checklist').getAttribute('aria-checked')).toBe('true');
    expect(sw('copy-reels').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(T('skillScopeWorkspace'))).toBeTruthy();
    expect(
      screen.getByText(T('skillViaTeam', { team: 'Time Dev' })),
    ).toBeTruthy();
    expect(screen.getByText(T('skillLockedTeams'))).toBeTruthy();
    expect(screen.getByText(T('skillsCount', { n: 3, total: 4 }))).toBeTruthy();
    // só o escopo "agentes" liga/desliga aqui
    expect(sw('revisao-pr').getAttribute('aria-disabled')).toBe('true');
    expect(sw('deploy').getAttribute('aria-disabled')).toBeNull();
  });

  it('owner liga uma skill de escopo agentes via PUT targets (soma o agente)', async () => {
    const api = fake();
    const setSkillTargets = mock(api.setSkillTargets);
    mount({ ...api, setSkillTargets } as ChatApi, { selectedId: 'a5' });
    await openTab(T('agentPanelSkills'));
    await screen.findByText('deploy');
    expect(sw('deploy').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sw('deploy'));
    await waitFor(() => expect(setSkillTargets).toHaveBeenCalled());
    expect(setSkillTargets.mock.calls[0]?.slice(1)).toEqual([
      's2',
      { scope: 'agents', teamIds: [], agentIds: ['a3', 'a5'] },
    ]);
  });

  it('tirar o último agente do escopo avisa em vez de chamar a API', async () => {
    const api = fake();
    const setSkillTargets = mock(api.setSkillTargets);
    mount({ ...api, setSkillTargets } as ChatApi);
    await openTab(T('agentPanelSkills'));
    await screen.findByText('deploy');
    fireEvent.click(sw('deploy'));
    expect(await screen.findByText(T('skillLastTarget'))).toBeTruthy();
    expect(setSkillTargets).not.toHaveBeenCalled();
  });

  it('Read desligado: avisa que as instruções ficam indisponíveis', async () => {
    const { qc } = mount(fake());
    await openTab(T('agentPanelSkills'));
    await screen.findByText('deploy');
    expect(screen.queryByText(T('skillsReadOff'))).toBeNull();
    const list = qc.getQueryData<AgentDTO[]>(['agents', 'o1']) as AgentDTO[];
    const renato = list.find((x) => x.id === 'a3') as AgentDTO;
    act(() => {
      applyTeamEvent(qc, 'o1', {
        type: 'agent.updated',
        agent: { ...renato, tools: ['Glob', 'Bash'] },
      });
    });
    expect(await screen.findByText(T('skillsReadOff'))).toBeTruthy();
  });
});

describe('time: abas Skills e Memória', () => {
  const team = { tab: 'teams' as AgentsTab, selectedId: 'tm1' };
  const openT = async (name: string) => {
    await screen.findByText(T('agentsHeadTeams'));
    fireEvent.click(screen.getByRole('tab', { name }));
  };

  it('Memória: qualquer membro da org edita e salva (limite 8.000)', async () => {
    const api = fake();
    const setTeamMemory = mock(api.setTeamMemory);
    mount({ ...api, setTeamMemory } as ChatApi, { ...team, isOwner: false });
    await openT(T('teamPanelMemory'));
    const ta = (await screen.findByLabelText(
      T('memoryLabel'),
    )) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toBe('Repo em ./app'));
    expect(ta.readOnly).toBe(false);
    expect(screen.queryByText(T('ownerOnlyStrip'))).toBeNull();
    fireEvent.change(ta, { target: { value: 'Repo em ./web' } });
    fireEvent.click(screen.getByText(T('memorySave')));
    await waitFor(() => expect(setTeamMemory).toHaveBeenCalled());
    expect(setTeamMemory.mock.calls[0]?.slice(1)).toEqual([
      'tm1',
      'Repo em ./web',
    ]);
    fireEvent.change(ta, { target: { value: 'x'.repeat(8001) } });
    expect(
      (screen.getByText(T('memorySave')) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('Skills: mostra as do time; só o escopo times é editável pelo dono', async () => {
    const api = fake();
    const setSkillTargets = mock(api.setSkillTargets);
    mount({ ...api, setSkillTargets } as ChatApi, team);
    await openT(T('teamPanelSkills'));
    await screen.findByText('qa-checklist');
    expect(sw('revisao-pr').getAttribute('aria-checked')).toBe('true');
    expect(sw('qa-checklist').getAttribute('aria-checked')).toBe('true');
    expect(sw('deploy').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(T('skillLockedAgents'))).toBeTruthy();
    // copy-reels é do Time Conteúdo: ligar aqui só soma este time ao escopo "times"
    fireEvent.click(sw('copy-reels'));
    await waitFor(() => expect(setSkillTargets).toHaveBeenCalled());
    expect(setSkillTargets.mock.calls[0]?.slice(1)).toEqual([
      's4',
      { scope: 'teams', teamIds: ['tm2', 'tm1'], agentIds: [] },
    ]);
  });

  it('membro vê Skills e Memória no painel do time', async () => {
    mount(fake(), { ...team, isOwner: false });
    await screen.findByText(T('agentsHeadTeams'));
    expect(
      screen.getByRole('tab', { name: T('teamPanelSkills') }),
    ).toBeTruthy();
    expect(
      screen.getByRole('tab', { name: T('teamPanelMemory') }),
    ).toBeTruthy();
  });
});
