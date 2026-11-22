import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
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

const view = (api: ChatApi, tab: 'mcps' | 'clis') =>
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
        tab={tab}
      />
    </Harness>,
  );
const openRow = async (name: string) =>
  fireEvent.click(
    (await screen.findAllByTestId('connection-row')).find((r) =>
      within(r).queryByText(name),
    ) as HTMLElement,
  );

describe('conector personalizado confiável sem agentes (web)', () => {
  it('CLI: painel mostra a faixa e vincula agentes', async () => {
    const base = createFakeChat().api;
    await base.createCliTool('o1', {
      name: 'Fly',
      command: 'fly',
      description: '',
      trusted: true,
    });
    view(base, 'clis');
    await openRow('Fly');
    const panel = await screen.findByTestId('edit-panel');
    expect(
      await within(panel).findByText(T('connTrustedUnlinked')),
    ).toBeTruthy();
    fireEvent.click(
      within(panel).getByRole('button', { name: T('connLinkAgents') }),
    );
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('checkbox', { name: /Yardie/ }));
    fireEvent.click(within(dlg).getByRole('button', { name: T('connLink') }));
    await waitFor(() =>
      expect(screen.queryAllByTestId('trusted-unlinked')).toHaveLength(0),
    );
    expect(
      (await base.cliTools('o1')).find((c) => c.name === 'Fly')?.linkedAgentIds,
    ).toEqual(['a1']);
  });

  it('MCP: painel mostra a faixa de confiável sem agentes', async () => {
    const base = createFakeChat().api;
    await base.createMcpServer('o1', {
      name: 'Meu MCP',
      transport: 'http',
      auth: 'none',
      trusted: true,
      url: 'https://mcp.example.com/mcp',
    });
    view(base, 'mcps');
    await openRow('Meu MCP');
    const panel = await screen.findByTestId('edit-panel');
    expect(
      await within(panel).findByText(T('connTrustedUnlinked')),
    ).toBeTruthy();
    expect(
      within(panel).getByRole('button', { name: T('connLinkAgents') }),
    ).toBeTruthy();
  });
});
