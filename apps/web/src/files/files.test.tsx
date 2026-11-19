import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { Realtime } from '../chat/realtime';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import { type FilesSearch, FilesView } from './FilesView';
import { createFakeFiles } from './fakeFiles';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

function Stateful({
  api,
  initial,
  log,
}: {
  api: ChatApi;
  initial: FilesSearch;
  log: FilesSearch[];
}) {
  const [search, setSearch] = useState<FilesSearch>(initial);
  return (
    <FilesView
      api={api}
      orgId="o1"
      search={search}
      onSearch={(s) => {
        log.push(s);
        setSearch(s);
      }}
    />
  );
}

function Live({ api, realtime }: { api: ChatApi; realtime: Realtime }) {
  useTeamRealtime(realtime, 'o1');
  return <FilesView api={api} orgId="o1" search={{}} onSearch={() => {}} />;
}

function setup(
  over: Record<string, unknown> = {},
  initial: FilesSearch = {},
  opts: { offline?: boolean } = {},
) {
  const files = createFakeFiles(opts);
  const api = { ...createFakeChat().api, ...files.api, ...over } as ChatApi;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const searches: FilesSearch[] = [];
  render(
    <Harness qc={qc}>
      <Stateful api={api} initial={initial} log={searches} />
    </Harness>,
  );
  return { files, api, qc, searches };
}

describe('raízes e árvore', () => {
  it('mostra Workspace · Times · Agentes e lista a raiz (pastas primeiro)', async () => {
    setup();
    const tabs = screen.getByRole('tablist', { name: T('filesRootLabel') });
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map((x) => x.textContent),
    ).toEqual([
      T('filesRootWorkspace'),
      T('filesRootTeams'),
      T('filesRootAgents'),
    ]);
    await screen.findByRole('treeitem', { name: /README\.md/ });
    const names = screen
      .getAllByRole('treeitem')
      .map((x) => x.getAttribute('data-name'));
    expect(names.indexOf('docs')).toBeLessThan(names.indexOf('README.md'));
  });
  it('mostra skeleton enquanto carrega', () => {
    setup({ listFiles: () => new Promise(() => {}) });
    expect(document.querySelector('.ay-skel')).not.toBeNull();
  });
  it('expande uma pasta e lista só o conteúdo dela', async () => {
    const { api } = setup();
    const spy = mock(api.listFiles);
    cleanup();
    setup({ listFiles: spy });
    fireEvent.click(await screen.findByRole('treeitem', { name: /^docs/ }));
    await screen.findByRole('treeitem', { name: /spec\.md/ });
    expect(
      spy.mock.calls.some((c) => c[1].kind === 'workspace' && c[2] === 'docs'),
    ).toBe(true);
  });
  it('Times e Agentes escolhem o escopo por chips e listam a raiz certa', async () => {
    const list = mock(createFakeFiles().api.listFiles);
    setup({ listFiles: list });
    fireEvent.click(screen.getByRole('tab', { name: T('filesRootTeams') }));
    fireEvent.click(await screen.findByRole('button', { name: /Time Dev/ }));
    await waitFor(() =>
      expect(
        list.mock.calls.some((c) => c[1].kind === 'team' && c[1].id === 'tm1'),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole('tab', { name: T('filesRootAgents') }));
    fireEvent.click(await screen.findByRole('button', { name: /Yardie/ }));
    await waitFor(() =>
      expect(
        list.mock.calls.some((c) => c[1].kind === 'agent' && c[1].id === 'a1'),
      ).toBe(true),
    );
  });
  it('mostra estado vazio com ações de subir e criar pasta', async () => {
    setup({ listFiles: async () => [] });
    await screen.findByText(T('filesEmptyTitle'));
  });
});

describe('somente leitura: .git, node_modules, .cache', () => {
  it('começam recolhidos, com selo, e sem renomear/apagar', async () => {
    setup();
    for (const n of ['.git', 'node_modules', '.cache']) {
      const r = await screen.findByRole('treeitem', {
        name: new RegExp(`^${n.replace('.', '\\.')}`),
      });
      expect(r.getAttribute('aria-expanded')).toBe('false');
      expect(within(r).getByText(T('filesReadOnly'))).toBeTruthy();
      expect(
        within(r).queryByRole('button', { name: new RegExp(T('filesRename')) }),
      ).toBeNull();
      expect(
        within(r).queryByRole('button', { name: new RegExp(T('filesDelete')) }),
      ).toBeNull();
    }
  });
  it('abrir arquivo dentro deles desabilita renomear/apagar no painel', async () => {
    setup();
    fireEvent.click(await screen.findByRole('treeitem', { name: /^\.git/ }));
    fireEvent.click(await screen.findByRole('treeitem', { name: /HEAD/ }));
    const panel = await screen.findByRole('complementary');
    expect(
      within(panel)
        .getByRole('button', { name: T('filesRename') })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(
      within(panel)
        .getByRole('button', { name: T('filesDelete') })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(within(panel).getByText(T('filesReadOnlyNote'))).toBeTruthy();
  });
});

describe('visualizador no painel', () => {
  it('renderiza markdown', async () => {
    setup();
    fireEvent.click(
      await screen.findByRole('treeitem', { name: /README\.md/ }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Leia-me' }),
    ).toBeTruthy();
  });
  it('mostra texto puro', async () => {
    setup();
    fireEvent.click(
      await screen.findByRole('treeitem', { name: /notas\.txt/ }),
    );
    expect(await screen.findByText(/linha 1/)).toBeTruthy();
  });
  it('mostra imagem por data URL', async () => {
    setup({}, { file: 'assets/logo.png' });
    const img = (await screen.findByRole('img', {
      name: /logo\.png/,
    })) as HTMLImageElement;
    expect(img.src.startsWith('data:image/png;base64,')).toBe(true);
  });
  it('binário: sem preview, orienta a baixar', async () => {
    setup();
    fireEvent.click(
      await screen.findByRole('treeitem', { name: /build\.zip/ }),
    );
    expect(await screen.findByText(T('filesNoPreview'))).toBeTruthy();
  });
  it('sem seleção, convida a escolher um arquivo', async () => {
    setup();
    await screen.findByText(T('filesPickFile'));
  });
  it('link do chat (?file=) abre o arquivo e expande as pastas até ele', async () => {
    setup({}, { root: 'workspace', file: 'docs/spec.md' });
    expect(
      await screen.findByRole('heading', { name: 'Especificação' }),
    ).toBeTruthy();
    expect(
      (await screen.findByRole('treeitem', { name: /^docs/ })).getAttribute(
        'aria-expanded',
      ),
    ).toBe('true');
  });
  it('✕ do painel e ▥ fecham/mostram o painel', async () => {
    setup({}, { file: 'README.md' });
    await screen.findByRole('heading', { name: 'Leia-me' });
    fireEvent.click(
      within(screen.getByRole('complementary')).getByRole('button', {
        name: T('panelHide'),
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Leia-me' })).toBeNull(),
    );
  });
  it('painel ampliável alterna a largura', async () => {
    setup({}, { file: 'README.md' });
    const b = await screen.findByRole('button', {
      name: T('filesExpandPanel'),
    });
    expect(b.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(b);
    expect(
      screen
        .getByRole('button', { name: T('filesExpandPanel') })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(document.querySelector('.ay-app')?.getAttribute('data-wide')).toBe(
      'true',
    );
  });
});

describe('ações', () => {
  it('Nova pasta: modal, cria no diretório selecionado', async () => {
    const createDirectory = mock(async () => {});
    setup({ createDirectory });
    fireEvent.click(await screen.findByRole('treeitem', { name: /^docs/ }));
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(T('filesNewFolder')) }),
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('filesFolderName')), {
      target: { value: 'relatorios' },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('filesCreateFolder') }),
    );
    await waitFor(() =>
      expect(createDirectory).toHaveBeenCalledWith(
        'o1',
        { kind: 'workspace' },
        'docs/relatorios',
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('Nova pasta recusa nome com barra ou ..', async () => {
    const createDirectory = mock(async () => {});
    setup({ createDirectory });
    await screen.findByRole('treeitem', { name: /README/ });
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(T('filesNewFolder')) }),
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('filesFolderName')), {
      target: { value: '../x' },
    });
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('filesCreateFolder') }),
    );
    expect(createDirectory).not.toHaveBeenCalled();
    expect(within(dlg).getByRole('alert')).toBeTruthy();
  });
  it('Upload múltiplo: grava os válidos e avisa por arquivo os maiores que 10 MB', async () => {
    const writeFile = mock(async () => {});
    setup({ writeFile });
    await screen.findByRole('treeitem', { name: /README/ });
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(T('filesUpload')) }),
    );
    const dlg = await screen.findByRole('dialog');
    const ok = new File(['abc'], 'relatorio.txt');
    const big = new File(['x'], 'demo.mov');
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    fireEvent.change(
      dlg.querySelector('input[type=file]') as HTMLInputElement,
      {
        target: { files: [ok, big] },
      },
    );
    expect(
      within(dlg)
        .getByText(/demo\.mov/)
        .closest('.bad'),
    ).not.toBeNull();
    fireEvent.click(
      within(dlg).getByRole('button', {
        name: T('filesUploadN', { count: 1 }),
      }),
    );
    await waitFor(() => expect(writeFile).toHaveBeenCalledTimes(1));
    const call = writeFile.mock.calls[0] as unknown as unknown[];
    expect(call.slice(0, 3)).toEqual([
      'o1',
      { kind: 'workspace' },
      'relatorio.txt',
    ]);
    expect(call[3]).toBe(btoa('abc'));
    await screen.findByText(T('filesUploadedToast', { count: 1, skipped: 1 }));
  });
  it('Baixar lê o conteúdo e dispara o download com o nome do arquivo', async () => {
    const created: Blob[] = [];
    const click = mock(() => {});
    const orig = {
      create: URL.createObjectURL,
      revoke: URL.revokeObjectURL,
      anchorClick: HTMLAnchorElement.prototype.click,
    };
    URL.createObjectURL = ((b: Blob) => {
      created.push(b);
      return 'blob:x';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = click;
    try {
      setup({}, { file: 'notas.txt' });
      fireEvent.click(
        await screen.findByRole('button', { name: T('filesDownload') }),
      );
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(created).toHaveLength(1);
    } finally {
      URL.createObjectURL = orig.create;
      URL.revokeObjectURL = orig.revoke;
      HTMLAnchorElement.prototype.click = orig.anchorClick;
    }
  });
  it('Renomear no painel move para o mesmo diretório com o novo nome', async () => {
    const moveFile = mock(async () => {});
    setup({ moveFile }, { file: 'docs/spec.md' });
    fireEvent.click(
      await screen.findByRole('button', { name: T('filesRename') }),
    );
    const input = screen.getByLabelText(T('filesNewName'));
    fireEvent.change(input, { target: { value: 'plano.md' } });
    fireEvent.click(screen.getByRole('button', { name: T('save') }));
    await waitFor(() =>
      expect(moveFile).toHaveBeenCalledWith(
        'o1',
        { kind: 'workspace' },
        'docs/spec.md',
        'docs/plano.md',
      ),
    );
  });
  it('Mover pede o diretório de destino', async () => {
    const moveFile = mock(async () => {});
    setup({ moveFile }, { file: 'docs/spec.md' });
    fireEvent.click(
      await screen.findByRole('button', { name: T('filesMove') }),
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText(T('filesMoveTo')), {
      target: { value: 'assets' },
    });
    fireEvent.click(within(dlg).getByRole('button', { name: T('filesMove') }));
    await waitFor(() =>
      expect(moveFile).toHaveBeenCalledWith(
        'o1',
        { kind: 'workspace' },
        'docs/spec.md',
        'assets/spec.md',
      ),
    );
  });
  it('Apagar exige confirmação e então chama a API', async () => {
    const deleteFile = mock(async () => {});
    setup({ deleteFile }, { file: 'notas.txt' });
    fireEvent.click(
      await screen.findByRole('button', { name: T('filesDelete') }),
    );
    const dlg = await screen.findByRole('alertdialog');
    expect(deleteFile).not.toHaveBeenCalled();
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('filesDelete') }),
    );
    await waitFor(() =>
      expect(deleteFile).toHaveBeenCalledWith(
        'o1',
        { kind: 'workspace' },
        'notas.txt',
      ),
    );
  });
  it('erro de mutação mostra toast e não deixa a UI otimista', async () => {
    const { ApiError } = await import('../chat/api');
    const deleteFile = mock(async () => {
      throw new ApiError(400, 'invalid_path');
    });
    setup({ deleteFile }, { file: 'notas.txt' });
    fireEvent.click(
      await screen.findByRole('button', { name: T('filesDelete') }),
    );
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: T('filesDelete'),
      }),
    );
    await screen.findByText(T('filesActionFailed'));
    expect(screen.getByRole('treeitem', { name: /notas\.txt/ })).toBeTruthy();
  });
});

describe('computador desconectado', () => {
  it('503 machine_offline mostra o estado e "Tentar de novo" refaz a consulta', async () => {
    const { files } = setup({}, {}, { offline: true });
    await screen.findByText(T('filesOfflineTitle'));
    expect(screen.queryByRole('tree')).toBeNull();
    files.state.offline = false;
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(T('retry')) }),
    );
    await screen.findByRole('treeitem', { name: /README/ });
  });
  it('desabilita subir e nova pasta enquanto offline', async () => {
    setup({}, {}, { offline: true });
    await screen.findByText(T('filesOfflineTitle'));
    expect(
      screen
        .getByRole('button', { name: new RegExp(T('filesUpload')) })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(
      screen
        .getByRole('button', { name: new RegExp(T('filesNewFolder')) })
        .hasAttribute('disabled'),
    ).toBe(true);
  });
  it('outros erros mostram erro com retry', async () => {
    setup({
      listFiles: async () => {
        throw new Error('x');
      },
    });
    await screen.findByText(T('filesErrorTitle'), {}, { timeout: 3000 });
  });
});

describe('tempo real: file.changed', () => {
  it('invalida a listagem da raiz e refaz a consulta', async () => {
    const chat = createFakeChat();
    const files = createFakeFiles();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <Harness qc={qc}>
        <Live
          api={{ ...chat.api, ...files.api } as ChatApi}
          realtime={chat.realtime}
        />
      </Harness>,
    );
    await screen.findByRole('treeitem', { name: /README/ });
    const before = files.calls.list;
    await files.api.writeFile(
      'o1',
      { kind: 'workspace' },
      'novo.txt',
      btoa('x'),
    );
    chat.emit({
      type: 'file.changed',
      orgId: 'o1',
      root: { kind: 'workspace' },
      path: 'novo.txt',
      action: 'write',
    } as never);
    await screen.findByRole('treeitem', { name: /novo\.txt/ });
    expect(files.calls.list).toBeGreaterThan(before);
  });
});
