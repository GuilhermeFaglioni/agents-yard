import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { ApiError } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const view = (api: ChatApi) =>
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
        tab="connectors"
      />
    </Harness>,
  );
const cardOf = async (key: string) =>
  (await screen.findAllByTestId('preset-card')).find(
    (c) => c.getAttribute('data-key') === key,
  ) as HTMLElement;
const openAdd = async (key: string) => {
  fireEvent.click(within(await cardOf(key)).getByText(T('connActAdd')));
  return screen.findByRole('dialog');
};

/** Avança do passo Instalar até Opções preenchendo o GH_TOKEN obrigatório. */
const toOptions = (dlg: HTMLElement) => {
  fireEvent.click(within(dlg).getByRole('button', { name: T('connWizNext') }));
  fireEvent.change(within(dlg).getByLabelText(/GH_TOKEN/), {
    target: { value: 'ghp_x' },
  });
  fireEvent.click(within(dlg).getByRole('button', { name: T('connWizNext') }));
};
const submitOnly = async (dlg: HTMLElement) => {
  fireEvent.click(await within(dlg).findByRole('button', { name: /gh/ }));
};
const submitGh = async (dlg: HTMLElement) => {
  toOptions(dlg);
  await submitOnly(dlg);
};

describe('CLI confiável: vínculo com agentes (web)', () => {
  it('modal de instalação lista agentes em checkboxes, nenhum marcado, e envia agentIds', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    const install = mock(base.installConnector);
    view({ ...base, installConnector: install } as ChatApi);
    const dlg = await openAdd('gh');
    toOptions(dlg);
    const group = within(dlg).getByRole('group', {
      name: new RegExp(T('connAgentsPickTitle')),
    });
    const yardie = within(group).getByRole('checkbox', {
      name: /Yardie/,
    }) as HTMLInputElement;
    expect(yardie.checked).toBe(false);
    fireEvent.click(yardie);
    expect(yardie.checked).toBe(true);
    await submitOnly(dlg);
    await waitFor(() => expect(install).toHaveBeenCalled());
    const input = install.mock.calls[0]?.[2] as { agentIds?: string[] };
    expect(input.agentIds).toEqual(['a1']);
  });

  it('sem seleção não envia agentIds; confiável sem agente mostra dica', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    const install = mock(base.installConnector);
    view({ ...base, installConnector: install } as ChatApi);
    const dlg = await openAdd('gh');
    toOptions(dlg);
    fireEvent.click(within(dlg).getByRole('switch'));
    expect(within(dlg).getByText(T('connAgentsTrustedHint'))).toBeTruthy();
    await submitOnly(dlg);
    await waitFor(() => expect(install).toHaveBeenCalled());
    const input = install.mock.calls[0]?.[2] as { agentIds?: string[] };
    expect(input.agentIds ?? []).toEqual([]);
  });

  it('erro 400 invalid_agent_ids mostra mensagem específica e mantém o modal', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    view({
      ...base,
      installConnector: async () => {
        throw new ApiError(400, 'invalid_agent_ids');
      },
    } as ChatApi);
    const dlg = await openAdd('gh');
    await submitGh(dlg);
    expect(await screen.findByText(T('connInstallAgentsInvalid'))).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeTruthy();
  });

  it('confiável sem agentes vinculados: aviso no cartão e no painel, com ação de vincular', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    await base.installConnector('o1', 'gh', { trusted: true });
    view(base);
    const card = await cardOf('gh');
    await waitFor(() =>
      expect(within(card).getByText(T('connNoAgentsTag'))).toBeTruthy(),
    );
    fireEvent.click(card);
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).getByText(T('connTrustedUnlinked'))).toBeTruthy();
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
      (await base.cliTools('o1')).find((c) => c.presetKey === 'gh')
        ?.linkedAgentIds,
    ).toEqual(['a1']);
  });

  it('instalado com agente vinculado: sem aviso e contagem de agentes', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    await base.installConnector('o1', 'gh', {
      trusted: true,
      agentIds: ['a1'],
    });
    view(base);
    const card = await cardOf('gh');
    fireEvent.click(card);
    const panel = await screen.findByTestId('edit-panel');
    expect(within(panel).queryByText(T('connTrustedUnlinked'))).toBeNull();
    expect(within(panel).getByText(/Yardie/)).toBeTruthy();
    expect(within(card).queryByText(T('connNoAgentsTag'))).toBeNull();
  });

  it('fake rejeita agentIds inexistentes com 400 invalid_agent_ids', async () => {
    const base = createFakeChat({ presetSeeds: true }).api;
    await expect(
      base.installConnector('o1', 'gh', { agentIds: ['nope'] }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_agent_ids' });
  });
});
