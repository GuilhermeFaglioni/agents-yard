import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { createFakeChat } from '../chat/fakes';
import { account as texts } from '../i18n/account';
import { SettingsView } from '../pages/SettingsPage';
import { createAppRouter, type SessionInfo } from '../router';
import { Harness } from '../testShell';
import { type AccountApi, createAccountApi } from './api';

// Passo 15 · 05 · spec docs/specs/passo-15/05-primeiro-acesso.md

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const tx = texts['pt-BR'];
const fakeAccount = (over: Partial<AccountApi> = {}) => ({
  setupPending: mock(over.setupPending ?? (async () => true)),
  createAccount: mock<AccountApi['createAccount']>(
    over.createAccount ?? (async () => 'ok'),
  ),
  resetPassword: mock<AccountApi['resetPassword']>(
    over.resetPassword ?? (async () => 'ok'),
  ),
  changePassword: mock<AccountApi['changePassword']>(
    over.changePassword ?? (async () => 'ok'),
  ),
});
/** Abre o app de verdade (rotas incluídas) no endereço dado, sem sessão. */
async function open(url: string, account: AccountApi) {
  const chat = createFakeChat();
  let session: SessionInfo | null = null;
  const router = createAppRouter(
    {
      getSession: async () => session,
      signIn: async () => true,
      api: chat.api,
      realtime: chat.realtime,
      account,
    },
    createMemoryHistory({ initialEntries: [url] }),
  );
  await router.load();
  render(
    <Harness>
      <RouterProvider router={router} />
    </Harness>,
  );
  return {
    router,
    signedIn: () => {
      session = { user: { id: 'm1', name: 'Ana', email: 'ana@exemplo.com' } };
    },
  };
}
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fill = () => {
  type('Nome', 'Ana Souza');
  type('E-mail', 'ana@exemplo.com');
  type('Senha', 'umasenhaboa');
};
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

describe('redirecionamentos', () => {
  it.each(['/', '/login', '/settings'])(
    'A10: cadastro pendente leva %s para /setup',
    async (url) => {
      const { router } = await open(url, fakeAccount());
      expect(router.state.location.pathname).toBe('/setup');
    },
  );
  it('A10: sem cadastro pendente, /setup vai para /login', async () => {
    const { router } = await open(
      '/setup#code=abc',
      fakeAccount({ setupPending: async () => false }),
    );
    expect(router.state.location.pathname).toBe('/login');
  });
  it('A10: consulta que falha cai no login', async () => {
    const { router } = await open(
      '/',
      fakeAccount({
        setupPending: async () => {
          throw new Error('rede');
        },
      }),
    );
    expect(router.state.location.pathname).toBe('/login');
  });
});

describe('primeiro acesso', () => {
  it('A9: usa o código do link, limpa o endereço e entra no app', async () => {
    const account = fakeAccount();
    const { router, signedIn } = await open('/setup#code=segredo-123', account);
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    expect(router.history.location.href).not.toContain('segredo');
    expect(screen.queryByLabelText(tx.setupCode)).toBeNull();
    fill();
    signedIn();
    press(tx.setupSubmit);
    await waitFor(() =>
      expect(router.state.location.pathname).toStartWith('/channels/'),
    );
    expect(account.createAccount.mock.calls[0]?.[0]).toMatchObject({
      code: 'segredo-123',
      name: 'Ana Souza',
      email: 'ana@exemplo.com',
      password: 'umasenhaboa',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });
  it('A9: sem o link, pede o código', async () => {
    const account = fakeAccount();
    await open('/setup', account);
    type(tx.setupCode, ' colado ');
    fill();
    press(tx.setupSubmit);
    await waitFor(() =>
      expect(account.createAccount.mock.calls[0]?.[0].code).toBe('colado'),
    );
  });
  it('A9: código recusado mostra o campo para corrigir', async () => {
    await open(
      '/setup#code=velho',
      fakeAccount({ createAccount: async () => 'invalid_code' }),
    );
    fill();
    press(tx.setupSubmit);
    expect((await screen.findByRole('alert')).textContent).toContain(
      tx.setupError_invalid_code,
    );
    expect(screen.getByLabelText(tx.setupCode)).toBeTruthy();
  });
  it('A9: outros erros têm texto próprio e deixam tentar de novo', async () => {
    let answer: Awaited<ReturnType<AccountApi['createAccount']>> = 'invalid';
    await open(
      '/setup#code=x',
      fakeAccount({ createAccount: async () => answer }),
    );
    fill();
    for (const code of [
      'invalid',
      'already_done',
      'runner_token_missing',
      'error',
    ] as const) {
      answer = code;
      press(tx.setupSubmit);
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toContain(
          tx[`setupError_${code}`],
        ),
      );
    }
  });
  it('A9: mostrar a senha troca o tipo do campo', async () => {
    await open('/setup#code=x', fakeAccount());
    const field = screen.getByLabelText('Senha');
    expect(field.getAttribute('type')).toBe('password');
    press(tx.passwordShow);
    expect(field.getAttribute('type')).toBe('text');
    press(tx.passwordHide);
    expect(field.getAttribute('type')).toBe('password');
  });
});

describe('senha nova', () => {
  const notPending = { setupPending: async () => false };
  it('A11: o login explica como recuperar', async () => {
    await open('/login', fakeAccount(notPending));
    expect(screen.getByText(tx.forgotTitle)).toBeTruthy();
    expect(document.body.textContent).toContain('agents-yard nova-senha');
  });
  it('A11: redefine com o código do link e volta ao login com aviso', async () => {
    const account = fakeAccount(notPending);
    const { router } = await open('/reset-password#code=tok', account);
    await waitFor(() => expect(router.state.location.hash).toBe(''));
    type(tx.passwordNew, 'outrasenha1');
    press(tx.resetSubmit);
    expect(await screen.findByText(tx.resetDone)).toBeTruthy();
    expect(account.resetPassword).toHaveBeenCalledWith('tok', 'outrasenha1');
    press(tx.backToLogin);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
  it('A11: link vencido, usado ou sem código explica como gerar outro', async () => {
    await open(
      '/reset-password#code=velho',
      fakeAccount({ ...notPending, resetPassword: async () => 'expired' }),
    );
    type(tx.passwordNew, 'outrasenha1');
    press(tx.resetSubmit);
    expect(await screen.findByText(tx.resetExpired)).toBeTruthy();
    cleanup();
    await open('/reset-password', fakeAccount(notPending));
    expect(screen.getByText(tx.resetExpired)).toBeTruthy();
  });
});

describe('trocar senha', () => {
  const openSettings = (account: AccountApi) =>
    render(
      <Harness>
        <SettingsView
          api={createFakeChat().api}
          orgId="o1"
          orgName="Yard"
          user={{ name: 'Ana', email: 'ana@exemplo.com' }}
          theme="system"
          onTheme={() => {}}
          tab="account"
          account={account}
        />
      </Harness>,
    );
  it('A12: senha atual errada avisa; sucesso fecha e limpa os campos', async () => {
    let answer: Awaited<ReturnType<AccountApi['changePassword']>> = 'wrong';
    const account = fakeAccount({
      changePassword: async () => answer,
    });
    openSettings(account);
    press(tx.passwordChange);
    type(tx.passwordCurrent, 'errada12');
    type(tx.passwordNew, 'outrasenha1');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: tx.passwordChange }));
    expect((await dialog.findByRole('alert')).textContent).toBe(
      tx.passwordWrong,
    );
    answer = 'ok';
    type(tx.passwordCurrent, 'certa123');
    fireEvent.click(dialog.getByRole('button', { name: tx.passwordChange }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog') === null).toBe(true),
    );
    expect(await screen.findByText(tx.passwordChanged)).toBeTruthy();
    press(tx.passwordChange);
    expect(
      (screen.getByLabelText(tx.passwordCurrent) as HTMLInputElement).value,
    ).toBe('');
  });
  it('A12: senha curta não é enviada', async () => {
    const account = fakeAccount();
    openSettings(account);
    press(tx.passwordChange);
    type(tx.passwordCurrent, 'certa123');
    type(tx.passwordNew, 'curta');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: tx.passwordChange }));
    expect((await dialog.findByRole('alert')).textContent).toBe(
      tx.passwordInvalid,
    );
    expect(account.changePassword).not.toHaveBeenCalled();
  });
});

describe('chamadas ao servidor', () => {
  const api = (status: number, body: unknown) => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const account = createAccountApi(async (url, init) => {
      calls.push([url, init]);
      return Response.json(body, { status });
    });
    return { account, calls };
  };
  it('A9: traduz os códigos de erro do cadastro', async () => {
    const input = { code: 'c', name: 'A', email: 'a@b.co', password: 'x' };
    for (const code of [
      'invalid_code',
      'already_done',
      'invalid',
      'runner_token_missing',
    ] as const)
      expect(
        await api(409, { error: { code } }).account.createAccount(input),
      ).toBe(code);
    expect(
      await api(500, { error: { code: 'x' } }).account.createAccount(input),
    ).toBe('error');
    expect(await api(201, { ok: true }).account.createAccount(input)).toBe(
      'ok',
    );
  });
  it('A11: token inválido do Better Auth vira "expired"', async () => {
    const { account, calls } = api(400, { code: 'INVALID_TOKEN' });
    expect(await account.resetPassword('t', 'novasenha')).toBe('expired');
    expect(calls[0]?.[0]).toBe('/api/auth/reset-password');
  });
  it('A12: trocar a senha encerra as outras sessões', async () => {
    const { account, calls } = api(400, { code: 'INVALID_PASSWORD' });
    expect(await account.changePassword('a', 'b')).toBe('wrong');
    expect(JSON.parse(String(calls[0]?.[1]?.body))).toEqual({
      currentPassword: 'a',
      newPassword: 'b',
      revokeOtherSessions: true,
    });
  });
  it('R6: só `pending: true` conta como pendente', async () => {
    expect(await api(200, { pending: true }).account.setupPending()).toBe(true);
    expect(await api(404, {}).account.setupPending()).toBe(false);
  });
});
