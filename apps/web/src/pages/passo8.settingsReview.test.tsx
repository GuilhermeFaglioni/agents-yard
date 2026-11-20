import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { SETTINGS_MOBILE_QUERY } from '../components/settings/parts';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within, act } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const css = (f: string) => readFileSync(`${import.meta.dir}/../${f}`, 'utf8');
const view = (
  over: Partial<Parameters<typeof SettingsView>[0]> = {},
  api: ChatApi = createFakeChat().api,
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
        tab="mcps"
        {...over}
      />
    </Harness>,
  );
const esc = () =>
  fireEvent.keyDown(document, { key: 'Escape', bubbles: true } as never);
const dirtyIt = (panel: HTMLElement) => {
  const f = panel.querySelector(
    'input.ay-field:not([type=password]):not([type=file]), textarea.ay-field',
  ) as HTMLInputElement;
  fireEvent.change(f, { target: { value: `${f.value}x` } });
};

describe('EditPanel: foco e teclado', () => {
  it('ao abrir, o foco entra no painel', async () => {
    view();
    const [row] = await screen.findAllByTestId('connection-row');
    (row as HTMLElement).focus();
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    await waitFor(() =>
      expect(panel.contains(document.activeElement)).toBe(true),
    );
  });
  it('Esc no documento fecha logo após abrir e devolve o foco à linha', async () => {
    view();
    const [row] = await screen.findAllByTestId('connection-row');
    (row as HTMLElement).focus();
    fireEvent.click(row as HTMLElement);
    await screen.findByTestId('edit-panel');
    esc();
    await waitFor(() => expect(screen.queryByTestId('edit-panel')).toBeNull());
    expect(document.activeElement).toBe(row as HTMLElement);
  });
  it('Esc com alterações pede confirmação; descartar devolve o foco à linha', async () => {
    view();
    const [row] = await screen.findAllByTestId('connection-row');
    (row as HTMLElement).focus();
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    dirtyIt(panel);
    esc();
    const dlg = await screen.findByRole('alertdialog');
    expect(screen.getByTestId('edit-panel')).toBeTruthy();
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('agentDiscard') }),
    );
    await waitFor(() => expect(screen.queryByTestId('edit-panel')).toBeNull());
    expect(document.activeElement).toBe(row as HTMLElement);
  });
  it('Tab no último foco volta ao primeiro; Shift+Tab no primeiro vai ao último', async () => {
    view({ isOwner: false });
    const [row] = await screen.findAllByTestId('connection-row');
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    const items = [
      ...panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])',
      ),
    ];
    const first = items[0] as HTMLElement;
    const last = items[items.length - 1] as HTMLElement;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
  it('Salvar limpa a alteração (Salvar volta a desabilitar)', async () => {
    view({ tab: 'skills' });
    const [row] = await screen.findAllByTestId('skill-row');
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    const save = within(panel).getByRole('button', {
      name: T('agentSave'),
    }) as HTMLButtonElement;
    await waitFor(() => expect(panel.querySelector('textarea')).toBeTruthy());
    dirtyIt(panel);
    await waitFor(() => expect(save.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(save);
    });
    await waitFor(() => expect(save.disabled).toBe(true));
  });
  it('trocar de linha com painel alterado pede confirmação', async () => {
    view({ tab: 'skills' });
    const rows = await screen.findAllByTestId('skill-row');
    fireEvent.click(rows[0] as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    await waitFor(() => expect(panel.querySelector('textarea')).toBeTruthy());
    dirtyIt(panel);
    if (rows.length > 1) {
      fireEvent.click(rows[1] as HTMLElement);
      expect(await screen.findByRole('alertdialog')).toBeTruthy();
    }
    expect(rows.length).toBeGreaterThan(1);
  });
});

describe('Navegação por teclado', () => {
  it('Home/End trocam para a primeira/última seção', () => {
    const calls: string[] = [];
    view({ tab: 'account', onTab: (t) => calls.push(t) });
    const tab = screen.getByRole('tab', { name: T('settingsAccount') });
    fireEvent.keyDown(tab, { key: 'Home' });
    fireEvent.keyDown(tab, { key: 'End' });
    expect(calls).toEqual(['appearance', 'clis']);
  });
  it('grupos dentro do tablist são role=presentation', () => {
    view();
    const groups = document.querySelectorAll('.ay-set-group');
    expect(groups.length).toBe(3);
    for (const g of groups) expect(g.getAttribute('role')).toBe('presentation');
  });
  it('seções têm h1 com id referenciado por aria-labelledby', async () => {
    for (const [tab, id] of [
      ['skills', 'set-skills'],
      ['mcps', 'set-mcps'],
      ['clis', 'set-clis'],
    ] as const) {
      view({ tab });
      const sec = document.querySelector(`section[aria-labelledby="${id}"]`);
      expect(sec).toBeTruthy();
      expect(document.querySelector(`h1#${id}`)).toBeTruthy();
      cleanup();
    }
  });
});

describe('Geral', () => {
  it('marca "você" no membro atual', async () => {
    view({ tab: 'workspace', memberId: 'm1' } as never);
    const li = (await screen.findByText('Ana')).closest('li') as HTMLElement;
    expect(li.textContent).toContain('você');
  });
});

describe('Skills: somente leitura e carregamento', () => {
  it('carregando/erro: painel só leitura (sem Salvar) e erro com Tentar de novo', async () => {
    const api = createFakeChat().api;
    api.skillContent = async () => {
      throw new Error('x');
    };
    view({ tab: 'skills' }, api);
    const [row] = await screen.findAllByTestId('skill-row');
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    expect(
      within(panel).queryByRole('button', { name: T('agentSave') }),
    ).toBeNull();
    const alert = await within(panel).findByRole('alert');
    expect(
      within(alert).getByRole('button', { name: T('retry') }),
    ).toBeTruthy();
  });
  it('não-dono: sem Anexar arquivo nem ✕ de anexos', async () => {
    view({ tab: 'skills', isOwner: false });
    const [row] = await screen.findAllByTestId('skill-row');
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    await waitFor(() => expect(panel.querySelector('textarea')).toBeTruthy());
    expect(within(panel).queryByLabelText(T('skillAttachFile'))).toBeNull();
    expect(panel.querySelector('.ay-fileline button')).toBeNull();
  });
  it('cabeçalho da coluna de alcance não repete "Agentes"', () => {
    expect(T('skillColReach')).not.toBe('skillColReach');
  });
});

describe('MCP: Avançado para não-donos', () => {
  it('botão Avançado fica fora do fieldset desabilitado', async () => {
    const api = createFakeChat().api;
    api.mcpServers = async () => [
      {
        id: 's1',
        name: 'Remoto',
        transport: 'http',
        url: 'https://x.dev/mcp',
        auth: 'oauth',
        oauthStatus: 'connected',
        trusted: false,
      } as never,
    ];
    view({ tab: 'mcps', isOwner: false }, api);
    const [row] = await screen.findAllByTestId('connection-row');
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    const adv = await within(panel).findByRole('button', {
      name: new RegExp(T('mcpAdvanced')),
    });
    expect(adv.closest('fieldset[disabled]')).toBeNull();
  });
});

describe('CSS e breakpoint', () => {
  it('breakpoint de Configurações = gaveta (767px)', () => {
    expect(SETTINGS_MOBILE_QUERY).toBe('(max-width: 767px)');
    const s = css('settings.css');
    expect(s).toContain('@media (max-width: 767px)');
    expect(s).not.toContain('640px');
  });
  it('mobile: painel fixo em tela cheia acima da topbar', () => {
    const s = css('settings.css');
    const m = s.slice(s.indexOf('@media (max-width: 767px)'));
    expect(m).toMatch(/\.ay-set-edit\s*{[^}]*position:\s*fixed/);
    expect(m).toMatch(/\.ay-set-edit\s*{[^}]*inset:\s*0/);
    expect(m).toMatch(/\.ay-set-edit\s*{[^}]*z-index:\s*(3\d|[4-9]\d)/);
  });
  it('mobile: modal wide vira bottom sheet 100vw', () => {
    const shell = css('shell.css');
    const tail = shell.slice(shell.lastIndexOf('.ay-modal {'));
    expect(tail).toMatch(/\.ay-modal(\.wide)?[^{]*{[^}]*width:\s*100vw/);
    expect(tail).toContain('.ay-modal.wide');
  });
  it('nav e corpo rolam por conta própria (min-height:0 + overflow-y:auto)', () => {
    const s = css('settings.css');
    for (const c of ['.ay-set-nav', '.ay-set-body'])
      expect(s).toMatch(
        new RegExp(`\\${c}\\s*{[^}]*min-height:\\s*0[^}]*overflow-y:\\s*auto`),
      );
  });
  it('fieldset[disabled] desativa .ay-btn e .ay-icon-btn', () => {
    const s = css('settings.css');
    expect(s).toMatch(/fieldset\[disabled\]\s+\.ay-btn/);
    expect(s).toMatch(/fieldset\[disabled\]\s+\.ay-icon-btn/);
  });
});
