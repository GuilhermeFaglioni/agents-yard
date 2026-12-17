import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const noSkills = (): ChatApi => {
  const api = createFakeChat().api;
  return {
    ...api,
    skills: async () => [],
    agentSkills: async () => [],
    teamSkills: async () => [],
  } as ChatApi;
};

const settings = (
  api: ChatApi,
  over: Partial<Parameters<typeof SettingsView>[0]> = {},
) =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner
        {...over}
      />
    </Harness>,
  );

const agents = (
  api: ChatApi,
  over: Partial<Parameters<typeof AgentsView>[0]> = {},
) =>
  render(
    <Harness>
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

describe('Configurações em abas (deep link ?tab=)', () => {
  it('abas Aparência · Conta · Notificações · Geral · Skills · Conectores', () => {
    settings(createFakeChat().api);
    const list = screen.getByRole('tablist', { name: T('settings') });
    expect(
      within(list)
        .getAllByRole('tab')
        .map((x) => x.querySelector('.lb')?.textContent),
    ).toEqual([
      T('settingsAppearance'),
      T('settingsAccount'),
      T('settingsNotifications'),
      T('settingsGeneral'),
      T('settingsSkills'),
      T('settingsConnectors'),
    ]);
  });

  it('só a aba ativa é renderizada; padrão = Aparência', () => {
    settings(createFakeChat().api);
    expect(
      screen.getByRole('heading', { name: T('settingsAppearance') }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: T('settingsAccount') }),
    ).toBeNull();
    expect(
      screen.queryByRole('heading', { name: T('settingsSkills') }),
    ).toBeNull();
  });

  it('tab="skills" abre direto em Skills', async () => {
    settings(createFakeChat().api, { tab: 'skills' });
    expect(
      await screen.findByRole('heading', { name: T('settingsSkills') }),
    ).toBeTruthy();
    expect(
      screen.getByRole('tab', { name: T('settingsSkills') }).ariaSelected ??
        screen
          .getByRole('tab', { name: T('settingsSkills') })
          .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('clicar numa aba chama onTab com o id da URL', () => {
    const onTab = mock((_: string) => {});
    settings(createFakeChat().api, { tab: 'appearance', onTab });
    fireEvent.click(screen.getByRole('tab', { name: T('settingsGeneral') }));
    expect(onTab).toHaveBeenCalledWith('workspace');
    fireEvent.click(screen.getByRole('tab', { name: T('settingsSkills') }));
    expect(onTab).toHaveBeenCalledWith('skills');
  });

  it('sem onTab, as abas funcionam sozinhas', async () => {
    settings(createFakeChat().api);
    fireEvent.click(screen.getByRole('tab', { name: T('settingsSkills') }));
    expect(
      await screen.findByRole('heading', { name: T('settingsSkills') }),
    ).toBeTruthy();
  });

  it('não-dono vê a lista de skills, sem criar nem editar', async () => {
    settings(createFakeChat().api, { tab: 'skills', isOwner: false });
    const rows = await screen.findAllByTestId('skill-row');
    expect(rows.length).toBe(4);
    expect(screen.queryByText(`＋ ${T('skillNew')}`)).toBeNull();
    expect(screen.getByText(T('settingsSkillsOwnerOnly'))).toBeTruthy();
  });
});

describe('Skills vazio em Configurações', () => {
  it('dono: explicação + “＋ Criar primeira skill” que abre o modal', async () => {
    settings(noSkills(), { tab: 'skills' });
    expect(await screen.findByText(T('skillsEmptyTitle'))).toBeTruthy();
    expect(screen.getByText(T('skillsEmptyBody'))).toBeTruthy();
    // uma única ação primária: o botão do cabeçalho some
    expect(screen.queryByText(`＋ ${T('skillNew')}`)).toBeNull();
    fireEvent.click(screen.getByText(`＋ ${T('skillsCreateFirst')}`));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('não-dono: explicação e “peça ao dono”, sem botão', async () => {
    settings(noSkills(), { tab: 'skills', isOwner: false });
    expect(await screen.findByText(T('skillsEmptyTitle'))).toBeTruthy();
    expect(screen.getByText(T('skillsEmptyAskOwner'))).toBeTruthy();
    expect(screen.queryByText(`＋ ${T('skillsCreateFirst')}`)).toBeNull();
  });
});

describe('Aba Skills do agente', () => {
  const open = async (over = {}, api: ChatApi = createFakeChat().api) => {
    agents(api, over);
    await screen.findAllByTestId('agent-card');
    fireEvent.click(screen.getByRole('tab', { name: T('agentPanelSkills') }));
  };

  it('dono vê “＋ Nova skill”; o modal do agente cria a skill já ligada a ele (passo 9)', async () => {
    const api = createFakeChat().api;
    const createSkill = mock(api.createSkill);
    await open({}, { ...api, createSkill } as ChatApi);
    fireEvent.click(await screen.findByText(`＋ ${T('skillNew')}`));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(
      within(dlg).getByRole('radio', { name: T('skillModeEditor') }),
    );
    fireEvent.change(within(dlg).getByLabelText(T('skillMdLabel')), {
      target: {
        value: '---\nname: nova\ndescription: Quando precisar\n---\nCorpo',
      },
    });
    fireEvent.click(within(dlg).getByText(T('skillCreateAgent')));
    await waitFor(() => expect(createSkill).toHaveBeenCalled());
    expect(createSkill.mock.calls[0]?.[1]).toMatchObject({
      name: 'nova',
      scope: 'agents',
      agentIds: ['a3'],
      teamIds: [],
    });
  });

  it('o modal do agente importa o ZIP já ligado ao agente (passo 9)', async () => {
    const api = createFakeChat().api;
    const importSkillZip = mock(api.importSkillZip);
    await open({}, { ...api, importSkillZip } as ChatApi);
    fireEvent.click(await screen.findByText(`＋ ${T('skillNew')}`));
    const dlg = await screen.findByRole('dialog');
    const zip = new File(['zip'], 'subida.zip', { type: 'application/zip' });
    fireEvent.change(within(dlg).getByLabelText(T('skillPickZip')), {
      target: { files: [zip] },
    });
    await waitFor(() => expect(importSkillZip).toHaveBeenCalled());
    expect(importSkillZip.mock.calls[0]?.[2]).toEqual(['a3']);
    const created = (await api.skills('o1')).find((s) => s.name === 'subida');
    expect(created?.agentIds).toEqual(['a3']);
  });

  it('“Gerenciar skills” aponta para /settings?tab=skills e chama onManageSkills', async () => {
    const onManageSkills = mock(() => {});
    await open({ onManageSkills });
    const link = (await screen.findByRole('link', {
      name: T('skillsManage'),
    })) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/settings?tab=skills');
    fireEvent.click(link);
    expect(onManageSkills).toHaveBeenCalledTimes(1);
  });

  it('não-dono: sem “＋ Nova skill”; link vira “Ver todas as skills”', async () => {
    await open({ isOwner: false });
    expect(
      await screen.findByRole('link', { name: T('skillsViewAll') }),
    ).toBeTruthy();
    expect(screen.queryByText(`＋ ${T('skillNew')}`)).toBeNull();
  });

  it('vazio (dono): explicação + “＋ Criar primeira skill” já com o agente', async () => {
    await open({}, noSkills());
    expect(await screen.findByText(T('skillsEmptyTitle'))).toBeTruthy();
    expect(screen.queryByText(`＋ ${T('skillNew')}`)).toBeNull();
    fireEvent.click(screen.getByText(`＋ ${T('skillsCreateFirst')}`));
    const dlg = await screen.findByRole('dialog');
    expect(
      within(dlg).getByRole('radio', { name: T('skillModeUpload') }),
    ).toBeTruthy();
  });

  it('vazio (não-dono): “peça ao dono”, sem botão', async () => {
    await open({ isOwner: false }, noSkills());
    expect(await screen.findByText(T('skillsEmptyAskOwner'))).toBeTruthy();
    expect(screen.queryByText(`＋ ${T('skillsCreateFirst')}`)).toBeNull();
  });
});

describe('Aba Skills do time', () => {
  const open = async (over = {}, api: ChatApi = createFakeChat().api) => {
    agents(api, { tab: 'teams' as AgentsTab, selectedId: 'tm1', ...over });
    await screen.findByText(T('agentsHeadTeams'));
    fireEvent.click(screen.getByRole('tab', { name: T('teamPanelSkills') }));
  };

  it('“＋ Nova skill” abre o modal com escopo Times e o time marcado', async () => {
    const api = createFakeChat().api;
    const createSkill = mock(api.createSkill);
    await open({}, { ...api, createSkill } as ChatApi);
    fireEvent.click(await screen.findByText(`＋ ${T('skillNew')}`));
    const dlg = await screen.findByRole('dialog');
    expect(
      (
        within(dlg).getByRole('radio', {
          name: T('skillScopeTeams'),
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (within(dlg).getByLabelText('Time Dev') as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.change(within(dlg).getByLabelText(T('skillName')), {
      target: { value: 'nova-time' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('skillWhen')), {
      target: { value: 'Sempre' },
    });
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.click(within(dlg).getByText(T('skillCreate')));
    await waitFor(() => expect(createSkill).toHaveBeenCalled());
    expect(createSkill.mock.calls[0]?.[1]).toMatchObject({
      scope: 'teams',
      teamIds: ['tm1'],
      agentIds: [],
    });
  });

  it('“Gerenciar skills” leva às Configurações', async () => {
    const onManageSkills = mock(() => {});
    await open({ onManageSkills });
    fireEvent.click(
      await screen.findByRole('link', { name: T('skillsManage') }),
    );
    expect(onManageSkills).toHaveBeenCalledTimes(1);
  });

  it('vazio: dono cria a primeira; não-dono é mandado ao dono', async () => {
    await open({}, noSkills());
    expect(await screen.findByText(T('skillsEmptyTitle'))).toBeTruthy();
    expect(screen.getByText(`＋ ${T('skillsCreateFirst')}`)).toBeTruthy();
    cleanup();
    await open({ isOwner: false }, noSkills());
    expect(await screen.findByText(T('skillsEmptyAskOwner'))).toBeTruthy();
    expect(screen.queryByText(`＋ ${T('skillsCreateFirst')}`)).toBeNull();
  });
});
