import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const view = (api: ChatApi, isOwner = true) =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner={isOwner}
        tab="skills"
      />
    </Harness>,
  );

const fileOf = (text: string, name: string, size?: number) => {
  const f = new File([text], name);
  if (size !== undefined) Object.defineProperty(f, 'size', { value: size });
  return f;
};

describe('Configurações → Skills', () => {
  it('não-dono vê a lista, mas sem “＋ Nova skill”', async () => {
    view(createFakeChat().api, false);
    expect(await screen.findAllByTestId('skill-row')).toHaveLength(4);
    expect(screen.queryByText(T('skillNew'))).toBeNull();
  });

  it('lista com nome, quando usar e selo de escopo', async () => {
    view(createFakeChat().api);
    expect(
      await screen.findByRole('heading', { name: T('settingsSkills') }),
    ).toBeTruthy();
    const rows = await screen.findAllByTestId('skill-row');
    expect(rows).toHaveLength(4);
    expect(within(rows[0] as HTMLElement).getByText('revisao-pr')).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByText(T('skillScopeWorkspace')),
    ).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).getByText(T('skillScopeAgents')),
    ).toBeTruthy();
  });

  it('cria no modal com escopo único e destinos; anexa arquivo', async () => {
    const api = createFakeChat().api;
    const createSkill = mock(api.createSkill);
    const addSkillFile = mock(api.addSkillFile);
    view({ ...api, createSkill, addSkillFile } as ChatApi);
    fireEvent.click(await screen.findByText(T('skillNew')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('skillName')), {
      target: { value: 'lint-css' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('skillWhen')), {
      target: { value: 'Ao revisar CSS' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('skillInstructions')), {
      target: { value: '# Passos' },
    });
    // escopo exclusivo: workspace é o padrão; escolher Times mostra só times
    expect(within(dlg).queryByLabelText('Time Dev')).toBeNull();
    fireEvent.click(
      within(dlg).getByRole('radio', { name: T('skillScopeTeams') }),
    );
    expect(within(dlg).queryByLabelText('@revisor')).toBeNull();
    fireEvent.click(await within(dlg).findByLabelText('Time Dev'));
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.change(within(dlg).getByLabelText(T('skillAttachFile')), {
      target: { files: [fileOf('a{}', 'ref.css')] },
    });
    fireEvent.click(within(dlg).getByText(T('skillCreate')));
    await waitFor(() => expect(createSkill).toHaveBeenCalled());
    expect(createSkill.mock.calls[0]?.[1]).toEqual({
      name: 'lint-css',
      whenToUse: 'Ao revisar CSS',
      instructionsMarkdown: '# Passos',
      scope: 'teams',
      teamIds: ['tm1'],
      agentIds: [],
    });
    await waitFor(() => expect(addSkillFile).toHaveBeenCalled());
    expect(addSkillFile.mock.calls[0]?.[2]).toBe('ref.css');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('escopo times/agentes sem destino não deixa criar', async () => {
    const api = createFakeChat().api;
    const createSkill = mock(api.createSkill);
    view({ ...api, createSkill } as ChatApi);
    fireEvent.click(await screen.findByText(T('skillNew')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('skillName')), {
      target: { value: 'x' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('skillWhen')), {
      target: { value: 'y' },
    });
    fireEvent.click(
      within(dlg).getByRole('radio', { name: T('skillScopeAgents') }),
    );
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    expect(await within(dlg).findByText(T('skillErrTargets'))).toBeTruthy();
    expect(createSkill).not.toHaveBeenCalled();
  });

  it('anexo acima de 10 MB é recusado com aviso', async () => {
    view(createFakeChat().api);
    fireEvent.click(await screen.findByText(T('skillNew')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('skillName')), {
      target: { value: 'grande' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('skillWhen')), {
      target: { value: 'Sempre' },
    });
    fireEvent.click(within(dlg).getByText(T('agentNext')));
    fireEvent.change(within(dlg).getByLabelText(T('skillAttachFile')), {
      target: { files: [fileOf('x', 'big.bin', 10 * 1024 * 1024 + 1)] },
    });
    expect(
      await within(dlg).findByText(T('skillFileTooBig', { name: 'big.bin' })),
    ).toBeTruthy();
  });

  it('Importar SKILL.md preenche nome, quando usar e instruções', async () => {
    view(createFakeChat().api);
    fireEvent.click(await screen.findByText(T('skillNew')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('skillImportFile')), {
      target: {
        files: [
          fileOf(
            '---\nname: revisao-api\ndescription: Revisar rotas\n---\n# Corpo',
            'SKILL.md',
          ),
        ],
      },
    });
    await waitFor(() =>
      expect(
        (within(dlg).getByLabelText(T('skillName')) as HTMLInputElement).value,
      ).toBe('revisao-api'),
    );
    expect(
      (within(dlg).getByLabelText(T('skillWhen')) as HTMLTextAreaElement).value,
    ).toBe('Revisar rotas');
    expect(
      (
        within(dlg).getByLabelText(
          T('skillInstructions'),
        ) as HTMLTextAreaElement
      ).value,
    ).toBe('# Corpo');
  });

  it('SKILL.md inválido mostra erro', async () => {
    view(createFakeChat().api);
    fireEvent.click(await screen.findByText(T('skillNew')));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('skillImportFile')), {
      target: { files: [fileOf('# nada', 'SKILL.md')] },
    });
    expect(await within(dlg).findByText(T('skillImportInvalid'))).toBeTruthy();
  });

  it('editar abre painel com instruções; salva, troca o escopo e exclui', async () => {
    const api = createFakeChat().api;
    const updateSkill = mock(api.updateSkill);
    const setSkillTargets = mock(api.setSkillTargets);
    const deleteSkill = mock(api.deleteSkill);
    view({ ...api, updateSkill, setSkillTargets, deleteSkill } as ChatApi);
    const rows = await screen.findAllByTestId('skill-row');
    fireEvent.click(rows[0] as HTMLElement);
    const ta = (await screen.findByLabelText(
      T('skillInstructions'),
    )) as HTMLTextAreaElement;
    await waitFor(() => expect(ta.value).toContain('revisao-pr'));
    fireEvent.change(ta, { target: { value: '# novo' } });
    fireEvent.click(screen.getByRole('radio', { name: T('skillScopeAgents') }));
    fireEvent.click(await screen.findByLabelText('@teste'));
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(updateSkill).toHaveBeenCalled());
    expect(updateSkill.mock.calls[0]?.slice(1)).toEqual([
      's1',
      {
        name: 'revisao-pr',
        whenToUse: 'Revisar pull requests',
        instructionsMarkdown: '# novo',
      },
    ]);
    await waitFor(() => expect(setSkillTargets).toHaveBeenCalled());
    expect(setSkillTargets.mock.calls[0]?.slice(1)).toEqual([
      's1',
      { scope: 'agents', teamIds: [], agentIds: ['a3'] },
    ]);
    fireEvent.click(screen.getByText(T('skillDelete', { name: 'revisao-pr' })));
    const confirm = await screen.findByRole('alertdialog');
    expect(deleteSkill).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByText(T('skillDeleteConfirm')));
    await waitFor(() => expect(deleteSkill).toHaveBeenCalled());
  });
});

describe('fake setSkillTargets', () => {
  it('rejeita lista vazia com 400, como o servidor (agentes e times)', async () => {
    const api = createFakeChat().api;
    const [skill] = await api.skills('o1');
    if (!skill) throw new Error('sem skill de fixture');
    await expect(
      api.setSkillTargets('o1', skill.id, {
        scope: 'agents',
        teamIds: [],
        agentIds: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      api.setSkillTargets('o1', skill.id, {
        scope: 'teams',
        teamIds: [],
        agentIds: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
