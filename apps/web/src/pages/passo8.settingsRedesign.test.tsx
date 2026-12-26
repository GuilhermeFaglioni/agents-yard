import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
const realMatch = window.matchMedia;
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  window.matchMedia = realMatch;
});

const mobile = (on: boolean) => {
  window.matchMedia = ((q: string) => ({
    matches: on && q.includes('767px'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};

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
        tab="appearance"
        {...over}
      />
    </Harness>,
  );

describe('navegação lateral agrupada', () => {
  it('tablist vertical com 8 abas em 3 grupos (Modelos de IA no Workspace, passo-15/02; Notificações no Pessoal, passo-12/16; Servidor MCP em Conexões, GUI-46) e sem controle segmentado', () => {
    const { container } = view();
    const list = screen.getByRole('tablist');
    expect(list.getAttribute('aria-orientation')).toBe('vertical');
    expect(within(list).getAllByRole('tab')).toHaveLength(8);
    for (const g of [
      'settingsGroupPersonal',
      'settingsGroupWorkspace',
      'settingsGroupConnections',
    ])
      expect(within(list).getByText(T(g))).toBeTruthy();
    expect(
      within(list).getByRole('tab', { name: T('settingsGeneral') }),
    ).toBeTruthy();
    expect(container.querySelector('.ay-seg')).toBeNull();
  });
  it('aba ativa tem aria-selected e setas ↑↓ trocam a seção', () => {
    const onTab = mock((_: string) => {});
    view({ onTab });
    const ap = screen.getByRole('tab', { name: T('settingsAppearance') });
    expect(ap.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(ap, { key: 'ArrowDown' });
    expect(onTab).toHaveBeenLastCalledWith('account');
    fireEvent.keyDown(ap, { key: 'ArrowUp' });
    expect(onTab).toHaveBeenLastCalledWith('mcp');
  });
  it('cabeçalho de seção: h1 com o nome e a descrição', () => {
    view({ tab: 'account' });
    expect(
      screen.getByRole('heading', { level: 1, name: T('settingsAccount') }),
    ).toBeTruthy();
    expect(screen.getByText(T('settingsAccountIntro'))).toBeTruthy();
  });
  it('coluna de conteúdo centrada com largura de leitura', () => {
    const { container } = view();
    expect(container.querySelector('.ay-set-body .ay-set-cc')).toBeTruthy();
    const css = readFileSync(`${import.meta.dir}/../settings.css`, 'utf8');
    expect(css).toMatch(/\.ay-set-cc\s*{[^}]*max-width:\s*760px/);
    expect(css).toMatch(/\.ay-set-body\s*{[^}]*clamp\(20px,\s*4vw,\s*48px\)/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe('Aparência, Conta e Geral', () => {
  it('Aparência: cartões de pré-visualização em radiogroup', () => {
    const onTheme = mock((_: string) => {});
    view({ onTheme });
    const group = screen.getByRole('radiogroup', { name: T('settingsTheme') });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(3); // GUI-35: Sistema, Claro e Escuro;
    expect(
      within(group)
        .getByRole('radio', { name: T('themeDark') })
        .getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(
      within(group).getByRole('radio', { name: T('themeLight') }),
    );
    expect(onTheme).toHaveBeenCalledWith('light');
  });
  it('Geral: org, papel e membros somente leitura', async () => {
    view({ tab: 'workspace' });
    expect(screen.getByText('Agents Yard')).toBeTruthy();
    expect(screen.getByText(T('settingsRoleOwner'))).toBeTruthy();
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /remover|remove/i }),
    ).toBeNull();
    cleanup();
    view({ tab: 'workspace', isOwner: false });
    expect(screen.getByText(T('settingsRoleMember'))).toBeTruthy();
  });
  it('Geral: erro de membros tem Tentar de novo que recarrega', async () => {
    const api = createFakeChat().api;
    let n = 0;
    api.orgMembers = async () => {
      if (++n === 1) throw new Error('x');
      return [{ id: 'm1', name: 'Ana' }];
    };
    view({ tab: 'workspace' }, api);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(T('settingsMembersFailed'));
    fireEvent.click(within(alert).getByRole('button', { name: T('retry') }));
    expect(await screen.findByText('Ana')).toBeTruthy();
  });
});

describe.each([
  ['skills', 'skill-row', 'skillNew'],
  ['connectors', 'connection-row', 'connCustomNew'],
] as const)('tabela %s + painel de edição', (tab, rowId, newKey) => {
  it('tabela com cabeçalho de colunas e linhas focáveis', async () => {
    view({ tab });
    const rows = await screen.findAllByTestId(rowId);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.getAttribute('tabindex')).toBe('0');
    expect(document.querySelector('.ay-set-thead')).toBeTruthy();
    expect(screen.getByText(T(newKey))).toBeTruthy();
  });
  it('Enter abre o painel; Salvar/Descartar só ativos com alteração; fechar pede confirmação', async () => {
    view({ tab });
    const [row] = await screen.findAllByTestId(rowId);
    fireEvent.keyDown(row as HTMLElement, { key: 'Enter' });
    const panel = await screen.findByTestId('edit-panel');
    const save = within(panel).getByRole('button', {
      name: T('agentSave'),
    }) as HTMLButtonElement;
    const discard = within(panel).getByRole('button', {
      name: T('agentDiscard'),
    }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(true));
    expect(discard.disabled).toBe(true);
    // zona de perigo fica depois do formulário, no fim do corpo
    expect(panel.querySelector('.ay-danger-zone')).toBeTruthy();
    const field = panel.querySelector(
      'input.ay-field:not([type=password]):not([type=file]), textarea.ay-field',
    ) as HTMLInputElement;
    fireEvent.change(field, { target: { value: `${field.value}x` } });
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(discard.disabled).toBe(false);
    const x = () =>
      within(panel).getByRole('button', { name: T('settingsPanelClose') });
    fireEvent.click(x());
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('cancel') }));
    fireEvent.click(discard);
    await waitFor(() => expect(save.disabled).toBe(true));
    fireEvent.click(x());
    await waitFor(() => expect(screen.queryByTestId('edit-panel')).toBeNull());
  });
  it('não-dono: sem botão primário e painel somente leitura', async () => {
    view({ tab, isOwner: false });
    const [row] = await screen.findAllByTestId(rowId);
    expect(screen.queryByText(T(newKey))).toBeNull();
    fireEvent.click(row as HTMLElement);
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('settingsReadOnly'))).toBeTruthy();
    expect(panel.querySelector('fieldset[disabled]')).toBeTruthy();
    expect(
      within(panel).queryByRole('button', { name: T('agentSave') }),
    ).toBeNull();
    expect(
      within(panel).getByRole('button', { name: T('close') }),
    ).toBeTruthy();
  });
});

describe('estados da seção', () => {
  const empty = (api: ChatApi) => {
    api.mcpServers = async () => [];
    api.cliTools = async () => [];
    api.skills = async () => [];
  };
  it.each([
    ['connectors', 'connCustomNew'],
    ['skills', 'skillsCreateFirst'],
  ] as const)('%s vazio: botão no cartão de vazio', async (tab, key) => {
    const api = createFakeChat().api;
    empty(api);
    view({ tab }, api);
    const box = await screen.findByTestId(
      tab === 'skills' ? 'skills-empty' : 'connections-empty',
    );
    expect(within(box).getByRole('button')).toBeTruthy();
    // skills: só o cartão; conectores: cartão + cabeçalho do bloco (wireframe 09)
    expect(screen.getAllByText(T(key)).length).toBe(tab === 'skills' ? 1 : 2);
  });
  it('erro: role=alert com Tentar de novo e sem ação primária', async () => {
    const api = createFakeChat().api;
    let n = 0;
    api.mcpServers = async () => {
      if (++n === 1) throw new Error('x');
      return [];
    };
    view({ tab: 'mcps' }, api);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(T('connCustomLoadFailed'));
    expect(screen.queryByText(T('connCustomNew'))).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: T('retry') }));
    expect(await screen.findByTestId('connections-empty')).toBeTruthy();
  });
  it('carregando: skeleton com aria-busy e sem ação primária', () => {
    const api = createFakeChat().api;
    api.mcpServers = () => new Promise(() => {});
    view({ tab: 'connectors' }, api);
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.queryByText(T('connCustomNew'))).toBeNull();
  });
});

describe('mobile (≤ 767px)', () => {
  it('sem seção escolhida mostra a lista de seções; tocar abre a seção com voltar', async () => {
    mobile(true);
    const onTab = mock((_: string) => {});
    view({ tab: undefined, onTab });
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: T('settingsAccount') }));
    expect(onTab).toHaveBeenCalledWith('account');
    expect(
      screen.getByRole('heading', { level: 1, name: T('settingsAccount') }),
    ).toBeTruthy();
    expect(screen.queryByRole('tablist')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T('settingsBack') }));
    expect(screen.getByRole('tablist')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
  it('?tab= direto abre já na seção', () => {
    mobile(true);
    view({ tab: 'workspace' });
    expect(
      screen.getByRole('heading', { level: 1, name: T('settingsGeneral') }),
    ).toBeTruthy();
  });
});
