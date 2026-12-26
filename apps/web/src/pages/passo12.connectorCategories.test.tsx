import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { CONNECTOR_CATEGORIES } from '../chat/types';
import { passo12connectors } from '../i18n/passo12connectors';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

// Passo 12 · 18 (GUI-39): catálogo de conectores por categoria.
const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

const view = (api: ChatApi, owner = true) =>
  render(
    <Harness>
      <SettingsView
        api={api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        isOwner={owner}
        tab="connectors"
      />
    </Harness>,
  );
const cards = async () => await screen.findAllByTestId('preset-card');
const keys = async () => (await cards()).map((c) => c.getAttribute('data-key'));
const cardOf = async (key: string) =>
  (await cards()).find(
    (c) => c.getAttribute('data-key') === key,
  ) as HTMLElement;
const categories = () =>
  screen.getByRole('group', { name: T('connCategoryLabel') });
const categoryButton = (id: string) =>
  within(categories()).getByRole('button', {
    name: new RegExp(
      `^${T(id === 'all' ? 'connCategoryAll' : `connCat_${id}`)}`,
    ),
  });

describe('navegação por categoria', () => {
  it('A9: filtros com contagem; uma categoria mostra só os dela', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    await cards();
    expect(categoryButton('all').getAttribute('aria-pressed')).toBe('true');
    const health = categoryButton('health');
    expect(health.textContent).toContain('2');
    fireEvent.click(health);
    expect(health.getAttribute('aria-pressed')).toBe('true');
    expect((await keys()).sort()).toEqual(['hevy-mcp', 'strava-mcp']);
  });

  it('A9: "Todas" agrupa por categoria na ordem fixa', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    await cards();
    const lists = screen.getAllByRole('list', {
      name: (n) => CONNECTOR_CATEGORIES.some((c) => n === T(`connCat_${c}`)),
    });
    const order = lists.map((l) => l.getAttribute('aria-label'));
    const expected = CONNECTOR_CATEGORIES.map((c) => T(`connCat_${c}`)).filter(
      (label) => order.includes(label),
    );
    expect(order).toEqual(expected);
    expect(order.length).toBeGreaterThanOrEqual(5);
    expect(
      within(lists[0] as HTMLElement)
        .getAllByTestId('preset-card')
        .map((c) => c.getAttribute('data-key')),
    ).toContain('linear-mcp');
  });

  it('A9: a busca respeita a categoria escolhida', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    await cards();
    fireEvent.click(categoryButton('calendar'));
    fireEvent.change(screen.getByLabelText(T('connSearch')), {
      target: { value: 'strava' },
    });
    expect(screen.queryAllByTestId('preset-card')).toHaveLength(0);
    expect(screen.getByText(T('connNoResultsTitle'))).toBeTruthy();
    fireEvent.click(categoryButton('all'));
    expect(await keys()).toEqual(['strava-mcp']);
  });
});

describe('cartões e instalação', () => {
  it('A10: selos de comunidade e de configuração só quando cabem', async () => {
    view(createFakeChat({ presetSeeds: true }).api);
    const hevy = await cardOf('hevy-mcp');
    expect(within(hevy).getByText(T('connSourceCommunity'))).toBeTruthy();
    expect(within(hevy).getByText(T('connNeedsSetup'))).toBeTruthy();
    const cal = await cardOf('calcom-mcp');
    expect(within(cal).queryByText(T('connNeedsSetup'))).toBeNull();
    expect(within(cal).queryByText(T('connSourceCommunity'))).toBeNull();
    expect(within(cal).getByText(T('connActConnect'))).toBeTruthy();
  });

  it('A10: preset com app OAuth próprio abre o formulário e envia o client ID', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    const install = mock(base.installConnector);
    const connect = mock(async () => ({
      authorizationUrl: 'https://accounts.example.com/authorize',
    }));
    const api = {
      ...base,
      installConnector: install,
      connectMcpServer: connect,
    } as unknown as ChatApi;
    const open = mock(() => null);
    const realOpen = window.open;
    window.open = open as unknown as typeof window.open;
    try {
      view(api);
      const google = await cardOf('google-calendar-mcp');
      fireEvent.click(within(google).getByText(T('connActAdd')));
      const dialog = await screen.findByRole('dialog');
      expect(
        within(dialog).getByText(
          'Crie um cliente OAuth no Google Cloud e informe o client ID e o secret.',
        ),
      ).toBeTruthy();
      fireEvent.click(within(dialog).getByText(T('connWizNext')));
      expect(install).not.toHaveBeenCalled();
      fireEvent.change(within(dialog).getByLabelText(T('connOauthClientId')), {
        target: { value: 'meu-cliente' },
      });
      fireEvent.change(
        within(dialog).getByLabelText(T('connOauthClientSecret')),
        { target: { value: 'segredo' } },
      );
      fireEvent.click(within(dialog).getByText(T('connWizNext')));
      fireEvent.click(
        await within(dialog).findByRole('button', { name: T('connActAdd') }),
      );
      await waitFor(() => expect(install).toHaveBeenCalled());
      expect(install.mock.calls[0]?.[2]).toMatchObject({
        oauthClient: { clientId: 'meu-cliente', clientSecret: 'segredo' },
      });
    } finally {
      window.open = realOpen;
    }
  });
});

describe('liga e desliga por agente', () => {
  it('A11: o dono liga e desliga o conector em cada agente', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    const setMcp = mock(base.setAgentMcpServers);
    const api = { ...base, setAgentMcpServers: setMcp } as ChatApi;
    const agents = await api.agents('o1');
    const first = agents[0];
    if (!first) throw new Error('fake sem agentes');
    view(api);
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    const toggle = await within(panel).findByRole('switch', {
      name: T('connAgentToggle', { agent: first.name }),
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() => expect(setMcp).toHaveBeenCalled());
    expect(setMcp.mock.calls[0]?.[2]).toEqual([...first.mcpServerIds, 'm5']);
    await waitFor(async () =>
      expect(
        (
          await within(panel).findByRole('switch', {
            name: T('connAgentToggle', { agent: first.name }),
          })
        ).getAttribute('aria-checked'),
      ).toBe('true'),
    );
    fireEvent.click(
      within(panel).getByRole('switch', {
        name: T('connAgentToggle', { agent: first.name }),
      }),
    );
    await waitFor(() => expect(setMcp).toHaveBeenCalledTimes(2));
    expect(setMcp.mock.calls[1]?.[2]).not.toContain('m5');
  });

  it('A11: quem não é dono só vê a lista', async () => {
    const { api } = createFakeChat({ presetSeeds: true });
    await api.setAgentMcpServers('o1', 'a1', ['m5']);
    view(api, false);
    fireEvent.click(await cardOf('linear-mcp'));
    const panel = await screen.findByTestId('edit-panel');
    expect(await within(panel).findByTestId('preset-agent')).toBeTruthy();
    const agentSwitches = within(panel)
      .queryAllByRole('switch')
      .filter((el) => el.closest('[data-agent-links]'));
    expect(agentSwitches).toHaveLength(0);
  });
});

it('A12: textos novos nas duas línguas', () => {
  const pt = Object.keys(passo12connectors['pt-BR']).sort();
  const en = Object.keys(passo12connectors['en-US']).sort();
  expect(pt).toEqual(en);
  for (const c of CONNECTOR_CATEGORIES) expect(pt).toContain(`connCat_${c}`);
  for (const lang of ['pt-BR', 'en-US'] as const)
    for (const value of Object.values(passo12connectors[lang]))
      expect(value.trim()).toBeTruthy();
});
