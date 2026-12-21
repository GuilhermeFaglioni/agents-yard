import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { createFakeChat } from '../chat/fakes';
import { mcpServer } from '../i18n/mcpServer';
import { normalizeSettingsSearch, SettingsView } from '../pages/SettingsPage';
import { Harness, T } from '../testShell';
import type { McpToken, McpTokensApi } from './api';

// GUI-46 · spec docs/specs/mcp/02-tela-de-tokens.md

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const EXISTING: McpToken = {
  id: 't1',
  name: 'Notebook',
  prefix: 'ay_pat_abcd1234',
  scopes: ['read', 'tasks:create'],
  createdAt: '2026-12-18T10:00:00.000Z',
  lastUsedAt: null,
};

function fakeApi(initial: McpToken[] = [EXISTING]) {
  let tokens = [...initial];
  const api = {
    list: mock(async () => tokens),
    create: mock(
      async (_orgId: string, body: { name: string; scopes: string[] }) => {
        const token: McpToken = {
          id: 't2',
          name: body.name,
          prefix: 'ay_pat_zzzz9999',
          scopes: body.scopes,
          createdAt: '2026-12-18T11:00:00.000Z',
          lastUsedAt: null,
        };
        tokens = [token, ...tokens];
        return { token: 'ay_pat_zzzz9999segredo', accessToken: token };
      },
    ),
    revoke: mock(async (_orgId: string, id: string) => {
      tokens = tokens.filter((token) => token.id !== id);
    }),
  } satisfies McpTokensApi;
  return api;
}

function renderTab(api: McpTokensApi) {
  return render(
    <Harness>
      <SettingsView
        api={createFakeChat().api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        tab="mcp"
        mcpTokens={api}
      />
    </Harness>,
  );
}

describe('Configurações > Servidor MCP (GUI-46)', () => {
  it('A1: ?tab=mcp abre a aba com o endereço e os tokens', async () => {
    expect(normalizeSettingsSearch({ tab: 'mcp' })).toEqual({ tab: 'mcp' });
    renderTab(fakeApi());
    expect(screen.getByRole('tab', { name: T('mcpTab') })).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 1, name: T('mcpTab') }),
    ).toBeTruthy();
    expect(
      screen.getAllByText(`${window.location.origin}/mcp`).length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText('Notebook')).toBeTruthy();
    expect(screen.getByText(/ay_pat_abcd1234/)).toBeTruthy();
    expect(
      screen.getAllByText(T('mcpScope_tasks_create')).length,
    ).toBeGreaterThan(0);
    // A chave com ":" virava namespace no i18next e a etiqueta mostrava só "create".
    expect(T('mcpScope_tasks_create')).toBe('Criar tarefas');
    expect(screen.queryByText('create')).toBeNull();
  });

  it('A2: criar com os padrões envia read e tasks:create e mostra o token com o comando', async () => {
    const api = fakeApi([]);
    renderTab(api);
    fireEvent.change(await screen.findByLabelText(T('mcpTokenName')), {
      target: { value: 'Claude Code' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('mcpCreate') }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[1]).toEqual({
      name: 'Claude Code',
      scopes: ['read', 'tasks:create'],
    });
    expect(await screen.findByText(T('mcpTokenOnce'))).toBeTruthy();
    const command = screen.getByText(
      /claude mcp add --transport http agents-yard/,
    );
    expect(command.textContent).toContain('Bearer ay_pat_zzzz9999segredo');
    expect(command.textContent).toContain(`${window.location.origin}/mcp`);
  });

  it('A3: marcar Decidir aprovações envia approvals:decide', async () => {
    const api = fakeApi([]);
    renderTab(api);
    fireEvent.change(await screen.findByLabelText(T('mcpTokenName')), {
      target: { value: 'Com aprovações' },
    });
    const approvals = screen.getByRole('checkbox', {
      name: T('mcpScope_approvals_decide'),
    });
    expect((approvals as HTMLInputElement).checked).toBe(false);
    expect(
      (
        screen.getByRole('checkbox', {
          name: T('mcpScope_read'),
        }) as HTMLInputElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(approvals);
    fireEvent.click(screen.getByRole('button', { name: T('mcpCreate') }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[1]?.scopes).toEqual([
      'read',
      'tasks:create',
      'approvals:decide',
    ]);
  });

  it('A4: Revogar chama a API e a linha some', async () => {
    const api = fakeApi();
    renderTab(api);
    expect(await screen.findByText('Notebook')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: `${T('mcpRevoke')} Notebook` }),
    );
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith('o1', 't1'));
    await waitFor(() => expect(screen.queryByText('Notebook')).toBeNull());
  });

  it('A5: chaves de texto iguais em PT-BR e EN-US', () => {
    expect(Object.keys(mcpServer['en-US']).sort()).toEqual(
      Object.keys(mcpServer['pt-BR']).sort(),
    );
  });
});
