import './testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from './chat/api';
import { createFakeChat } from './chat/fakes';
import type { Realtime } from './chat/realtime';
import type { ServerEvent } from './chat/types';
import { FilesView } from './files/FilesView';
import { createFakeFiles } from './files/fakeFiles';
import { useMigrationConflictNotice } from './files/migrationConflict';
import i18n from './i18n';
import { useTeamRealtime } from './team/useTeamRealtime';
import { Harness, T } from './testShell';
import { SegmentedControl } from './ui/SegmentedControl';

const { cleanup, fireEvent, render, waitFor, within, act } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const conflict = {
  type: 'agent.files_migration_conflict',
  agentId: 'a1',
  legacyPath: 'agents/a1',
  activePath: 'orgs/o1/agents/a1',
} as unknown as ServerEvent;

function Live({ realtime }: { realtime: Realtime }) {
  const notice = useMigrationConflictNotice();
  useTeamRealtime(realtime, 'o1', undefined, notice);
  return null;
}

describe('F1: conflito de migração de arquivos', () => {
  for (const lang of ['pt-BR', 'en-US']) {
    it(`avisa o dono em ${lang}`, async () => {
      await i18n.changeLanguage(lang);
      let emit: (e: ServerEvent) => void = () => {};
      const realtime: Realtime = {
        connect: (_o, h) => {
          emit = h.onEvent;
          return () => {};
        },
      };
      render(
        <Harness qc={new QueryClient()}>
          <Live realtime={realtime} />
        </Harness>,
      );
      act(() => emit(conflict));
      await screen.findByText(T('filesMigrationConflict', { agent: 'a1' }));
      expect(T('filesMigrationConflict', { agent: 'a1' })).not.toBe(
        'filesMigrationConflict',
      );
      await i18n.changeLanguage('pt-BR');
    });
  }
});

describe('F2: abas roláveis', () => {
  it('scrollable: nowrap, aba ativa vai para a vista (rola só o próprio controle)', () => {
    const scrollIntoView = mock(() => {});
    (
      Element.prototype as unknown as { scrollIntoView: unknown }
    ).scrollIntoView = scrollIntoView;
    // sem layout no teste: simula um controle de 100px com conteúdo de 300px
    const proto = HTMLElement.prototype;
    const defs: Record<string, number> = {
      scrollWidth: 300,
      clientWidth: 100,
      offsetWidth: 100,
    };
    for (const [k, v] of Object.entries(defs))
      Object.defineProperty(proto, k, { configurable: true, get: () => v });
    Object.defineProperty(proto, 'offsetLeft', {
      configurable: true,
      get() {
        return (this as HTMLElement).textContent === 'c' ? 200 : 0;
      },
    });
    const items = ['a', 'b', 'c'].map((id) => ({ id, label: id }));
    const { rerender } = render(
      <Harness qc={new QueryClient()}>
        <SegmentedControl
          scrollable
          items={items}
          value="a"
          onChange={() => {}}
          ariaLabel="x"
        />
      </Harness>,
    );
    const tl = screen.getByRole('tablist');
    expect(tl.classList.contains('sc')).toBe(true);
    expect(tl.style.getPropertyValue('--tw')).not.toBe('');
    rerender(
      <Harness qc={new QueryClient()}>
        <SegmentedControl
          scrollable
          items={items}
          value="c"
          onChange={() => {}}
          ariaLabel="x"
        />
      </Harness>,
    );
    // o scroll da folha do shell não pode ser tocado (scrollIntoView rolaria ancestrais)
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(tl.scrollLeft).toBe(200);
    for (const k of [...Object.keys(defs), 'offsetLeft'])
      delete (proto as unknown as Record<string, unknown>)[k];
  });
  it('sem scrollable mantém o comportamento atual', () => {
    render(
      <Harness qc={new QueryClient()}>
        <SegmentedControl
          items={[{ id: 'a', label: 'a' }]}
          value="a"
          onChange={() => {}}
          ariaLabel="y"
        />
      </Harness>,
    );
    expect(screen.getByRole('tablist').classList.contains('sc')).toBe(false);
  });
});

function setupFiles(over: Record<string, unknown>, file?: string) {
  const files = createFakeFiles();
  const api = { ...createFakeChat().api, ...files.api, ...over } as ChatApi;
  render(
    <Harness
      qc={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FilesView api={api} orgId="o1" search={{ file }} onSearch={() => {}} />
    </Harness>,
  );
}

describe('F3: upload com falha', () => {
  it('mostra só o toast de upload', async () => {
    const writeFile = mock(async () => {
      throw new Error('boom');
    });
    setupFiles({ writeFile });
    await screen.findByRole('treeitem', { name: /README/ });
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(T('filesUpload')) }),
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(
      dlg.querySelector('input[type=file]') as HTMLInputElement,
      { target: { files: [new File(['abc'], 'a.txt')] } },
    );
    fireEvent.click(
      within(dlg).getByRole('button', {
        name: T('filesUploadN', { count: 1 }),
      }),
    );
    await screen.findByText(T('filesUploadFailed', { name: 'a.txt' }));
    expect(screen.queryByText(T('filesActionFailed'))).toBeNull();
  });
});

describe('F4: locale do tamanho', () => {
  it('usa o idioma ativo no aviso de arquivo grande', async () => {
    await i18n.changeLanguage('pt-BR');
    const readFile = async () => ({
      contentBase64: btoa('abc'),
      size: Math.round(1.5 * 1024 * 1024),
    });
    setupFiles({ readFile }, 'README.md');
    await waitFor(() => expect(document.body.textContent).toContain('1,5 MB'));
  });
});
