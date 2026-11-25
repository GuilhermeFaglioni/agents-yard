import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { Harness, T } from '../testShell';
import { AgentSkillsTab } from './AgentTabs7';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const mount = async (
  make: ((base: ChatApi) => Partial<ChatApi>) | Partial<ChatApi> = {},
  opts: { agentId?: string; isOwner?: boolean } = {},
) => {
  const base = createFakeChat().api;
  const over = typeof make === 'function' ? make(base) : make;
  const api = { ...base, ...over } as ChatApi;
  const agent = (await api.agents('o1')).find(
    (a) => a.id === (opts.agentId ?? 'a3'),
  ) as AgentDTO;
  render(
    <Harness shell={false}>
      <AgentSkillsTab
        api={api}
        orgId="o1"
        agent={agent}
        isOwner={opts.isOwner ?? true}
      />
    </Harness>,
  );
  return api;
};
const sw = (name: string) =>
  screen.getByRole('switch', { name }) as HTMLButtonElement;
const openModal = async () => {
  await screen.findByText('deploy');
  fireEvent.click(screen.getByRole('button', { name: `＋ ${T('skillNew')}` }));
  return screen.getByRole('dialog');
};

describe('passo 9 fix-web · aba Skills: linhas e nova tentativa', () => {
  it('cada skill mostra quantos agentes a usam', async () => {
    await mount();
    await screen.findByText('deploy');
    expect(screen.getByText(T('skillAgentsCount', { count: 1 }))).toBeTruthy();
  });

  it('erro ao carregar oferece "Tentar de novo"', async () => {
    let calls = 0;
    await mount((base) => ({
      skills: async (o: string) => {
        calls += 1;
        if (calls === 1) throw new Error('x');
        return base.skills(o);
      },
    }));
    expect(await screen.findByText(T('skillsLoadFailed'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('retry') }));
    expect(await screen.findByText('deploy')).toBeTruthy();
  });

  it('erros da API viram texto traduzido, não a mensagem em inglês do servidor', async () => {
    await mount({
      createSkill: async () => {
        throw new ApiError(413, 'too_large', 'SKILL.md exceeds 64 KiB');
      },
    } as Partial<ChatApi>);
    await screen.findByText('deploy');
    const d2 = await openModal();
    fireEvent.click(
      within(d2).getByRole('radio', { name: T('skillModeEditor') }),
    );
    fireEvent.change(within(d2).getByLabelText(T('skillMdLabel')), {
      target: { value: '---\nname: nova\ndescription: Quando\n---\nCorpo' },
    });
    fireEvent.click(within(d2).getByText(T('skillCreateAgent')));
    expect(await within(d2).findByText(T('apiErr_too_large'))).toBeTruthy();
    expect(within(d2).queryByText(/exceeds 64 KiB/)).toBeNull();
  });
});

describe('A17 · aba Skills do agente: vínculo', () => {
  it('liga uma skill de escopo agentes somando o agente (PUT /agents)', async () => {
    const setSkillAgents = mock(createFakeChat().api.setSkillAgents);
    await mount({ setSkillAgents } as Partial<ChatApi>, { agentId: 'a5' });
    await screen.findByText('deploy');
    fireEvent.click(sw('deploy'));
    await waitFor(() => expect(setSkillAgents).toHaveBeenCalled());
    expect(setSkillAgents.mock.calls[0]?.slice(1)).toEqual([
      's2',
      ['a3', 'a5'],
    ]);
  });

  it('tirar o último agente do escopo avisa em vez de chamar a API (o servidor recusa lista vazia)', async () => {
    const setSkillAgents = mock(createFakeChat().api.setSkillAgents);
    await mount({ setSkillAgents } as Partial<ChatApi>);
    await screen.findByText('deploy');
    fireEvent.click(sw('deploy'));
    expect(await screen.findByText(T('skillLastTarget'))).toBeTruthy();
    expect(setSkillAgents).not.toHaveBeenCalled();
  });

  it('o fake recusa lista vazia como o servidor (400)', async () => {
    const api = createFakeChat().api;
    await expect(api.setSkillAgents('o1', 's2', [])).rejects.toMatchObject({
      status: 400,
    });
  });

  it('falha ao vincular mostra aviso', async () => {
    await mount(
      {
        setSkillAgents: async () => {
          throw new ApiError(400, 'invalid_body');
        },
      } as Partial<ChatApi>,
      { agentId: 'a5' },
    );
    await screen.findByText('deploy');
    fireEvent.click(sw('deploy'));
    expect(await screen.findByText(T('skillTargetsFailed'))).toBeTruthy();
  });

  it('não-dono não vincula nem cadastra', async () => {
    const setSkillAgents = mock(createFakeChat().api.setSkillAgents);
    await mount({ setSkillAgents } as Partial<ChatApi>, { isOwner: false });
    await screen.findByText('deploy');
    expect(sw('deploy').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(sw('deploy'));
    expect(setSkillAgents).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: `＋ ${T('skillNew')}` }),
    ).toBeNull();
  });
});

describe('A17 · cadastro de skill pelo agente', () => {
  it('editor: valida o front matter com o parser compartilhado e cria ligada ao agente', async () => {
    let createSkill = mock(createFakeChat().api.createSkill);
    await mount((b) => {
      createSkill = mock(b.createSkill);
      return { createSkill };
    });
    const dlg = await openModal();
    fireEvent.click(
      within(dlg).getByRole('radio', { name: T('skillModeEditor') }),
    );
    const ta = within(dlg).getByLabelText(
      T('skillMdLabel'),
    ) as HTMLTextAreaElement;
    fireEvent.change(ta, {
      target: { value: '---\nname: Not A Slug\ndescription: x\n---\nCorpo' },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('skillCreateAgent') }),
    );
    expect((await within(dlg).findByRole('alert')).textContent).toContain(
      T('skillErrFrontmatter'),
    );
    expect(createSkill).not.toHaveBeenCalled();
    fireEvent.change(ta, {
      target: {
        value:
          '---\nname: revisao-api\ndescription: Revisar APIs\n---\n# Passos\n1. Leia',
      },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('skillCreateAgent') }),
    );
    await waitFor(() => expect(createSkill).toHaveBeenCalled());
    expect(createSkill.mock.calls[0]?.[1]).toEqual({
      name: 'revisao-api',
      whenToUse: 'Revisar APIs',
      instructionsMarkdown: '# Passos\n1. Leia',
      scope: 'agents',
      teamIds: [],
      agentIds: ['a3'],
    });
    expect(await screen.findByText('revisao-api')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('erro de validação da API aparece no modal, que continua aberto', async () => {
    await mount({
      createSkill: async () => {
        throw new ApiError(400, 'invalid_body', 'Skill package exceeds 1 MiB');
      },
    } as Partial<ChatApi>);
    const dlg = await openModal();
    fireEvent.click(
      within(dlg).getByRole('radio', { name: T('skillModeEditor') }),
    );
    fireEvent.change(within(dlg).getByLabelText(T('skillMdLabel')), {
      target: { value: '---\nname: ok-skill\ndescription: d\n---\n' },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('skillCreateAgent') }),
    );
    const alert = await within(dlg).findByRole('alert');
    expect(alert.textContent).toContain(T('apiErr_invalid_body'));
    expect(alert.textContent).not.toContain('Skill package exceeds 1 MiB');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('importa um ZIP ligado ao agente', async () => {
    let importSkillZip = mock(createFakeChat().api.importSkillZip);
    await mount((b) => {
      importSkillZip = mock(b.importSkillZip);
      return { importSkillZip };
    });
    const dlg = await openModal();
    const zip = new File(['zip'], 'novo-fluxo.zip', {
      type: 'application/zip',
    });
    fireEvent.change(within(dlg).getByLabelText(T('skillPickZip')), {
      target: { files: [zip] },
    });
    await waitFor(() => expect(importSkillZip).toHaveBeenCalled());
    expect(importSkillZip.mock.calls[0]?.slice(1)).toEqual([zip, ['a3']]);
    expect(await screen.findByText('novo-fluxo')).toBeTruthy();
  });

  it('ZIP recusado: mostra o motivo traduzido a partir do código da API', async () => {
    await mount({
      importSkillZip: async () => {
        throw new ApiError(400, 'invalid_body', 'Skill ZIP contains a symlink');
      },
    } as Partial<ChatApi>);
    const dlg = await openModal();
    fireEvent.change(within(dlg).getByLabelText(T('skillPickZip')), {
      target: { files: [new File(['z'], 'x.zip')] },
    });
    const alert = await within(dlg).findByRole('alert');
    expect(alert.textContent).toContain(T('skillImportFailed'));
    expect(alert.textContent).toContain(T('apiErr_invalid_body'));
    expect(alert.textContent).not.toContain('Skill ZIP contains a symlink');
  });

  it('importa uma pasta com caminhos relativos à raiz', async () => {
    let importSkillDirectory = mock(createFakeChat().api.importSkillDirectory);
    await mount((b) => {
      importSkillDirectory = mock(b.importSkillDirectory);
      return { importSkillDirectory };
    });
    const dlg = await openModal();
    const mk = (name: string, rel: string) => {
      const f = new File(['x'], name);
      Object.defineProperty(f, 'webkitRelativePath', { value: rel });
      return f;
    };
    const files = [
      mk('SKILL.md', 'deploy-go/SKILL.md'),
      mk('a.md', 'deploy-go/ref/a.md'),
    ];
    fireEvent.change(within(dlg).getByLabelText(T('skillPickFolder')), {
      target: { files },
    });
    await waitFor(() => expect(importSkillDirectory).toHaveBeenCalled());
    const [, entries, agentIds] = importSkillDirectory.mock
      .calls[0] as unknown as [
      string,
      { path: string; file: File }[],
      string[],
    ];
    expect(entries.map((e) => e.path)).toEqual(['SKILL.md', 'ref/a.md']);
    expect(agentIds).toEqual(['a3']);
  });
});
