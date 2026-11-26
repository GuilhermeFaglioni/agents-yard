import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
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

const view = (over: Partial<Parameters<typeof SettingsView>[0]> = {}) =>
  render(
    <Harness>
      <SettingsView
        api={createFakeChat().api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        {...over}
      />
    </Harness>,
  );

describe('Configurações gerais', () => {
  it('cabeçalho + uma seção por aba', async () => {
    view();
    expect(
      screen.getByRole('heading', { level: 2, name: T('settings') }),
    ).toBeTruthy();
    for (const k of [
      'settingsAppearance',
      'settingsAccount',
      'settingsGeneral',
    ]) {
      fireEvent.click(screen.getByRole('tab', { name: T(k) }));
      expect(
        screen.getByRole('heading', { level: 1, name: T(k) }),
      ).toBeTruthy();
    }
  });
  it('Conta mostra nome e e-mail; Workspace mostra org e membros', async () => {
    view({ tab: 'account' });
    expect(screen.getAllByText('ana@x.com').length).toBeGreaterThan(0);
    cleanup();
    view({ tab: 'workspace' });
    expect(screen.getByText('Agents Yard')).toBeTruthy();
    expect(await screen.findByRole('listitem')).toBeTruthy();
    expect(within(screen.getByRole('list')).getByText('Ana')).toBeTruthy();
  });
  it('tema alterna pelo controle', () => {
    const onTheme = mock((_: string) => {});
    view({ onTheme });
    fireEvent.click(screen.getByRole('radio', { name: T('themeLight') }));
    expect(onTheme).toHaveBeenCalledWith('light');
  });
  it('falha ao carregar membros mostra erro', async () => {
    const api = createFakeChat().api;
    api.orgMembers = async () => {
      throw new Error('x');
    };
    view({ api, tab: 'workspace' });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
  describe('Fuso horário', () => {
    const withTz = (tz = 'UTC') => {
      const api = createFakeChat().api;
      const update = mock(async (_o: string, patch: { timezone: string }) => patch);
      api.orgSettings = async () => ({ timezone: tz });
      api.updateOrgSettings = update;
      return { api, update };
    };
    it('dono vê o fuso atual, troca e salva; a dica avisa que rotinas existentes não mudam', async () => {
      const { api, update } = withTz();
      view({ api, tab: 'workspace', isOwner: true });
      const select = (await screen.findByLabelText(T('settingsTimezone'))) as HTMLSelectElement;
      await waitFor(() => expect(select.value).toBe('UTC'));
      expect(screen.getByText(T('settingsTimezoneHint'))).toBeTruthy();
      fireEvent.change(select, { target: { value: 'America/Sao_Paulo' } });
      await waitFor(() => expect(update).toHaveBeenCalledWith('o1', { timezone: 'America/Sao_Paulo' }));
    });
    it('membro só lê (select desabilitado)', async () => {
      const { api } = withTz('America/Sao_Paulo');
      view({ api, tab: 'workspace', isOwner: false });
      const select = (await screen.findByLabelText(T('settingsTimezone'))) as HTMLSelectElement;
      await waitFor(() => expect(select.value).toBe('America/Sao_Paulo'));
      expect(select.disabled).toBe(true);
    });
    it('falha ao salvar mostra erro mapeado e volta ao valor salvo', async () => {
      const { api } = withTz();
      api.updateOrgSettings = async () => {
        throw new ApiError(400, 'invalid_body');
      };
      view({ api, tab: 'workspace', isOwner: true });
      const select = (await screen.findByLabelText(T('settingsTimezone'))) as HTMLSelectElement;
      await waitFor(() => expect(select.value).toBe('UTC'));
      fireEvent.change(select, { target: { value: 'Europe/Lisbon' } });
      expect((await screen.findByRole('alert')).textContent).toContain(T('settingsTimezoneErrInvalid'));
      await waitFor(() => expect(select.value).toBe('UTC'));
    });
  });
});
