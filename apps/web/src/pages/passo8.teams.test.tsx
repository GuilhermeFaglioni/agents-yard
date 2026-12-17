import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { TaskDTO } from '../chat/types';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const mount = (
  api: ChatApi,
  over: Partial<Parameters<typeof AgentsView>[0]> = {},
) =>
  render(
    <Harness
      qc={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AgentsView
        api={api}
        orgId="o1"
        isOwner
        tab={'teams' as AgentsTab}
        onTab={() => {}}
        onSelect={() => {}}
        onOpenTask={() => {}}
        selectedId="tm1"
        {...over}
      />
    </Harness>,
  );
const rootTask = (over: Partial<TaskDTO> = {}): TaskDTO =>
  ({
    id: 'a1b2c3d4e5f6a7b8c9d0',
    channelId: null,
    title: 'Deploy em produção',
    status: 'in_progress',
    parentTaskId: null,
    rootTaskId: null,
    assignee: { kind: 'team', id: 'tm1', name: 'Time Dev' },
    subtasks: [],
    ...over,
  }) as TaskDTO;
const withTasks = (api: ChatApi, tasks: TaskDTO[]) =>
  ({ ...api, tasks: async () => tasks }) as ChatApi;

const openNewTeam = async (api: ChatApi) => {
  mount(api, { newKind: 'team', onNewHandled: () => {} });
  return await screen.findByRole('dialog');
};
const fillName = (dlg: HTMLElement, name = 'Time Site') =>
  fireEvent.change(within(dlg).getByLabelText(T('teamName')), {
    target: { value: name },
  });
/** Avança pelo assistente até a etapa "Tipo e ambiente" (campo de tipo e repositório). */
const toKindStep = (dlg: HTMLElement) => {
  fireEvent.click(within(dlg).getByText(T('agentNext')));
  fireEvent.click(within(dlg).getByText(T('agentNext')));
};

describe('Novo time: Geral | Dev', () => {
  it('abre em Geral, com frase explicando o ambiente e sem campos de repositório', async () => {
    const dlg = await openNewTeam(createFakeChat().api);
    fillName(dlg);
    toKindStep(dlg);
    const kind = within(dlg).getByRole('tablist', { name: T('teamKind') });
    expect(
      within(kind)
        .getByRole('tab', { name: T('teamKindGeneral') })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(within(dlg).getByText(T('teamKindGeneralHelp'))).toBeTruthy();
    expect(within(dlg).queryByLabelText(T('teamRepoUrl'))).toBeNull();
    expect(within(dlg).getByLabelText(T('teamEnvInstructions'))).toBeTruthy();
  });

  it('Dev revela URL (obrigatória), branch base (padrão main), credencial Git e a frase do worktree', async () => {
    const dlg = await openNewTeam(createFakeChat().api);
    fillName(dlg);
    toKindStep(dlg);
    fireEvent.click(within(dlg).getByRole('tab', { name: T('teamKindDev') }));
    expect(within(dlg).getByText(T('teamKindDevHelp'))).toBeTruthy();
    expect(
      (within(dlg).getByLabelText(T('teamBaseBranch')) as HTMLInputElement)
        .value,
    ).toBe('main');
    const select = within(dlg).getByLabelText(
      T('teamGitCredential'),
    ) as HTMLSelectElement;
    const opts = [...select.options].map((o) => o.textContent);
    expect(opts[0]).toBe(T('teamGitCredentialNone'));
    expect(opts).toContain('GitHub CLI');
    expect(within(dlg).getByText(T('teamGitCredentialHelp'))).toBeTruthy();
  });

  it('Dev sem URL: erro inline e nada é criado', async () => {
    const api = createFakeChat().api;
    const createTeam = mock(api.createTeam);
    const dlg = await openNewTeam({ ...api, createTeam } as ChatApi);
    fillName(dlg);
    toKindStep(dlg);
    fireEvent.click(within(dlg).getByRole('tab', { name: T('teamKindDev') }));
    fireEvent.click(within(dlg).getByText(T('teamCreate')));
    expect(await within(dlg).findByText(T('teamErrRepoUrl'))).toBeTruthy();
    expect(
      within(dlg).getByLabelText(T('teamRepoUrl')).getAttribute('aria-invalid'),
    ).toBe('true');
    expect(createTeam).not.toHaveBeenCalled();
  });

  it('URL com token embutido ou esquema inválido é recusada', async () => {
    const api = createFakeChat().api;
    const createTeam = mock(api.createTeam);
    const dlg = await openNewTeam({ ...api, createTeam } as ChatApi);
    fillName(dlg);
    toKindStep(dlg);
    fireEvent.click(within(dlg).getByRole('tab', { name: T('teamKindDev') }));
    fireEvent.change(within(dlg).getByLabelText(T('teamRepoUrl')), {
      target: { value: 'https://user:tok@github.com/a/b.git' },
    });
    fireEvent.click(within(dlg).getByText(T('teamCreate')));
    expect(await within(dlg).findByText(T('teamErrRepoUrl'))).toBeTruthy();
    expect(createTeam).not.toHaveBeenCalled();
  });

  it('cria time Dev com tipo, repo, branch, credencial e instruções', async () => {
    const api = createFakeChat().api;
    const createTeam = mock(api.createTeam);
    const dlg = await openNewTeam({ ...api, createTeam } as ChatApi);
    fillName(dlg);
    toKindStep(dlg);
    fireEvent.click(within(dlg).getByRole('tab', { name: T('teamKindDev') }));
    fireEvent.change(within(dlg).getByLabelText(T('teamRepoUrl')), {
      target: { value: 'https://github.com/acme/site.git' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('teamGitCredential')), {
      target: { value: 'c1' },
    });
    fireEvent.change(within(dlg).getByLabelText(T('teamEnvInstructions')), {
      target: { value: 'rode bun install' },
    });
    fireEvent.click(within(dlg).getByText(T('teamCreate')));
    await waitFor(() => expect(createTeam).toHaveBeenCalled());
    expect(createTeam.mock.calls[0]?.[1]).toMatchObject({
      name: 'Time Site',
      kind: 'dev',
      repoUrl: 'https://github.com/acme/site.git',
      baseBranch: 'main',
      gitCredentialCliId: 'c1',
      envInstructions: 'rode bun install',
    });
  });

  it('Geral não envia repo/branch/credencial e leva as instruções', async () => {
    const api = createFakeChat().api;
    const createTeam = mock(api.createTeam);
    const dlg = await openNewTeam({ ...api, createTeam } as ChatApi);
    fillName(dlg, 'Time Texto');
    toKindStep(dlg);
    fireEvent.change(within(dlg).getByLabelText(T('teamEnvInstructions')), {
      target: { value: 'pasta ./textos' },
    });
    fireEvent.click(within(dlg).getByText(T('teamCreate')));
    await waitFor(() => expect(createTeam).toHaveBeenCalled());
    const body = createTeam.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body.kind).toBe('general');
    expect(body.envInstructions).toBe('pasta ./textos');
    for (const k of ['repoUrl', 'baseBranch', 'gitCredentialCliId'])
      expect(k in body).toBe(false);
  });
});

describe('painel do time: Visão geral', () => {
  it('Geral mostra o selo e o ambiente compartilhado', async () => {
    mount(createFakeChat().api, { selectedId: 'tm2' });
    expect(await screen.findByText(T('teamEnvShared'))).toBeTruthy();
    expect(
      screen.queryByText(T('teamWorktreesTitle', { count: 0 })),
    ).toBeNull();
  });

  it('Dev mostra repositório, branch base, clone único, worktrees ativos e a branch por tarefa', async () => {
    mount(
      withTasks(createFakeChat().api, [
        rootTask(),
        rootTask({ id: 'zzzzzzzzzzzzzzzzzz', status: 'done' }),
        rootTask({
          id: 'subsubsubsub0000',
          parentTaskId: 'a1b2c3d4e5f6a7b8c9d0',
        }),
      ]),
    );
    expect(
      await screen.findByText('https://github.com/acme/site.git'),
    ).toBeTruthy();
    // o chip do cartão também mostra a branch (com ícone); aqui vale a do painel
    expect(
      screen.getAllByText('main').filter((e) => !e.closest('.chip')),
    ).toHaveLength(1);
    expect(screen.getByText('teams/tm1/repo')).toBeTruthy();
    expect(
      screen.getByText(T('teamWorktreesTitle', { count: 1 })),
    ).toBeTruthy();
    expect(screen.getByText('yard/a1b2c3d4e5f6')).toBeTruthy();
    // o título também aparece na lista de tarefas do time; aqui vale o do worktree
    expect(
      screen
        .getAllByText('Deploy em produção')
        .filter((e) => e.closest('.ay-wt')),
    ).toHaveLength(1);
    expect(screen.getByText(T('teamWorktreesHint'))).toBeTruthy();
  });

  it('Dev sem tarefas ativas: nenhum worktree', async () => {
    mount(withTasks(createFakeChat().api, []));
    expect(
      await screen.findByText(T('teamWorktreesTitle', { count: 0 })),
    ).toBeTruthy();
    expect(screen.getByText(T('teamWorktreesNone'))).toBeTruthy();
  });

  it('não-dono vê o repositório, o aviso e nenhuma aba de edição', async () => {
    mount(createFakeChat().api, { isOwner: false });
    expect(
      await screen.findByText('https://github.com/acme/site.git'),
    ).toBeTruthy();
    expect(screen.getByText(T('teamDevOwnerOnly'))).toBeTruthy();
    expect(
      screen.queryByRole('tab', { name: T('teamPanelConfig') }),
    ).toBeNull();
  });

  it('cartão do time mostra o tipo', async () => {
    mount(createFakeChat().api);
    await screen.findAllByText(T('teamKindDev'));
    expect(screen.getAllByText(T('teamKindGeneral')).length).toBeGreaterThan(0);
  });
});

describe('painel do time: Configurar', () => {
  const openConfig = async (api: ChatApi, id = 'tm1') => {
    mount(api, { selectedId: id });
    fireEvent.click(
      await screen.findByRole('tab', { name: T('teamPanelConfig') }),
    );
  };

  it('o tipo é só leitura (definido na criação) e nunca vai no PATCH', async () => {
    const api = createFakeChat().api;
    const updateTeam = mock(api.updateTeam);
    await openConfig({ ...api, updateTeam } as ChatApi);
    const kind = await screen.findByTestId('team-kind');
    expect(kind.textContent).toContain(T('teamKindDev'));
    expect(screen.getByText(T('teamKindImmutable'))).toBeTruthy();
    expect(within(kind).queryAllByRole('tab')).toHaveLength(0);
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(updateTeam).toHaveBeenCalled());
    const patch = updateTeam.mock.calls[0]?.[2] ?? {};
    expect('kind' in patch).toBe(false);
  });

  it('mostra URL/branch/credencial/instruções preenchidos e salva as mudanças', async () => {
    const api = createFakeChat().api;
    const updateTeam = mock(api.updateTeam);
    await openConfig({ ...api, updateTeam } as ChatApi);
    expect(
      ((await screen.findByLabelText(T('teamRepoUrl'))) as HTMLInputElement)
        .value,
    ).toBe('https://github.com/acme/site.git');
    expect(
      (screen.getByLabelText(T('teamBaseBranch')) as HTMLInputElement).value,
    ).toBe('main');
    expect(
      (screen.getByLabelText(T('teamGitCredential')) as HTMLSelectElement)
        .value,
    ).toBe('c1');
    fireEvent.change(screen.getByLabelText(T('teamBaseBranch')), {
      target: { value: 'develop' },
    });
    fireEvent.change(screen.getByLabelText(T('teamEnvInstructions')), {
      target: { value: 'novas instruções' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(updateTeam).toHaveBeenCalled());
    expect(updateTeam.mock.calls[0]?.slice(1)).toEqual([
      'tm1',
      expect.objectContaining({
        repoUrl: 'https://github.com/acme/site.git',
        baseBranch: 'develop',
        gitCredentialCliId: 'c1',
        envInstructions: 'novas instruções',
      }),
    ]);
  });

  it('avisa que alterar URL/branch vale só para tarefas novas', async () => {
    await openConfig(createFakeChat().api);
    const url = await screen.findByLabelText(T('teamRepoUrl'));
    expect(screen.getByText(T('teamRepoHint'))).toBeTruthy();
    expect(screen.queryByText(T('teamRepoChangeWarn'))).toBeNull();
    fireEvent.change(url, {
      target: { value: 'https://github.com/acme/novo.git' },
    });
    const warn = screen.getByText(T('teamRepoChangeWarn'));
    expect(warn.closest('[role="note"]')).toBeTruthy();
  });

  it('apagar a URL de um time Dev é recusado; credencial pode voltar a "Nenhuma"', async () => {
    const api = createFakeChat().api;
    const updateTeam = mock(api.updateTeam);
    await openConfig({ ...api, updateTeam } as ChatApi);
    fireEvent.change(await screen.findByLabelText(T('teamRepoUrl')), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    expect(await screen.findByText(T('teamErrRepoUrl'))).toBeTruthy();
    expect(updateTeam).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(T('teamRepoUrl')), {
      target: { value: 'https://github.com/acme/site.git' },
    });
    fireEvent.change(screen.getByLabelText(T('teamGitCredential')), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(updateTeam).toHaveBeenCalled());
    const sent = updateTeam.mock.calls[0]?.[2] ?? {};
    expect('gitCredentialCliId' in sent).toBe(true);
    expect(
      (sent as { gitCredentialCliId?: unknown }).gitCredentialCliId,
    ).toBeNull();
  });

  it('time Geral edita só as instruções do ambiente (sem repo)', async () => {
    const api = createFakeChat().api;
    const updateTeam = mock(api.updateTeam);
    await openConfig({ ...api, updateTeam } as ChatApi, 'tm2');
    expect(await screen.findByLabelText(T('teamEnvInstructions'))).toBeTruthy();
    expect(screen.queryByLabelText(T('teamRepoUrl'))).toBeNull();
    expect(screen.getByTestId('team-kind').textContent).toContain(
      T('teamKindGeneral'),
    );
    fireEvent.change(screen.getByLabelText(T('teamEnvInstructions')), {
      target: { value: 'tudo em ./textos' },
    });
    fireEvent.click(screen.getByText(T('agentSave')));
    await waitFor(() => expect(updateTeam).toHaveBeenCalled());
    const patch = updateTeam.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(patch.envInstructions).toBe('tudo em ./textos');
    expect('repoUrl' in patch).toBe(false);
  });
});
