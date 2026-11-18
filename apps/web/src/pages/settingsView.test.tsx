import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { SettingsView } from './SettingsPage';

const { cleanup, fireEvent, render, within } = await import(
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
  it('cabeçalho + três seções', async () => {
    view();
    expect(
      screen.getByRole('heading', { level: 2, name: T('settings') }),
    ).toBeTruthy();
    for (const k of [
      'settingsAppearance',
      'settingsAccount',
      'settingsWorkspace',
    ])
      expect(screen.getByRole('heading', { name: T(k) })).toBeTruthy();
  });
  it('Conta mostra nome e e-mail; Workspace mostra org e membros', async () => {
    view();
    expect(screen.getByText('ana@x.com')).toBeTruthy();
    expect(screen.getByText('Agents Yard')).toBeTruthy();
    expect(await screen.findByRole('listitem')).toBeTruthy();
    expect(within(screen.getByRole('list')).getByText('Ana')).toBeTruthy();
  });
  it('tema alterna pelo controle', () => {
    const onTheme = mock((_: string) => {});
    view({ onTheme });
    fireEvent.click(screen.getByRole('tab', { name: T('themeLight') }));
    expect(onTheme).toHaveBeenCalledWith('light');
  });
  it('falha ao carregar membros mostra erro', async () => {
    const api = createFakeChat().api;
    api.orgMembers = async () => {
      throw new Error('x');
    };
    view({ api });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
