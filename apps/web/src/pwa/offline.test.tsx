import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { Harness, T } from '../testShell';
import { OfflineBanner } from './OfflineBanner';
import {
  createAppQueryClient,
  listenSwNavigation,
  loadSession,
  OFFLINE_USER_KEY,
} from './offline';

const { act, cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

const ana = { id: 'u1', name: 'Ana', email: 'ana@example.com' };
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}
function deps(
  over: { online?: boolean; storage?: ReturnType<typeof memoryStorage> } = {},
) {
  let cleared = 0;
  const storage = over.storage ?? memoryStorage();
  return {
    storage,
    cleared: () => cleared,
    d: {
      online: () => over.online ?? true,
      storage,
      clearApiCache: async () => {
        cleared++;
      },
    },
  };
}

describe('sessão e dados sem rede (spec passo-12/16)', () => {
  it('A5: sessão válida lembra só id, nome e e-mail', async () => {
    const x = deps();
    const got = await loadSession(
      async () => ({
        data: { user: { ...ana, token: 'segredo', image: null } },
        error: null,
      }),
      x.d,
    );
    expect(got).toEqual({ user: ana });
    expect(JSON.parse(x.storage.getItem(OFFLINE_USER_KEY) ?? '')).toEqual(ana);
    // cache sem dono conhecido (nada lembrado) também é apagado
    expect(x.cleared()).toBe(1);
  });
  it('A5: falha de rede usa o último usuário lembrado', async () => {
    const storage = memoryStorage({ [OFFLINE_USER_KEY]: JSON.stringify(ana) });
    const thrown = deps({ storage });
    expect(
      await loadSession(async () => {
        throw new TypeError('Failed to fetch');
      }, thrown.d),
    ).toEqual({ user: ana });
    const offline = deps({ storage, online: false });
    expect(
      await loadSession(
        async () => ({ data: null, error: { status: 502 } }),
        offline.d,
      ),
    ).toEqual({ user: ana });
    const noStatus = deps({ storage });
    expect(
      await loadSession(
        async () => ({ data: null, error: { status: 0 } }),
        noStatus.d,
      ),
    ).toEqual({ user: ana });
    expect(thrown.cleared() + offline.cleared() + noStatus.cleared()).toBe(0);
  });
  it('A5: falha de rede sem usuário lembrado vai para o login', async () => {
    expect(
      await loadSession(async () => {
        throw new TypeError('x');
      }, deps().d),
    ).toBeNull();
  });
  it('A5: sessão nula com rede (saiu ou expirou) apaga o cache e o lembrado', async () => {
    const x = deps({
      storage: memoryStorage({ [OFFLINE_USER_KEY]: JSON.stringify(ana) }),
    });
    expect(
      await loadSession(async () => ({ data: null, error: null }), x.d),
    ).toBeNull();
    expect(x.storage.getItem(OFFLINE_USER_KEY)).toBeNull();
    expect(x.cleared()).toBe(1);
    const http401 = deps({
      storage: memoryStorage({ [OFFLINE_USER_KEY]: JSON.stringify(ana) }),
    });
    expect(
      await loadSession(
        async () => ({ data: null, error: { status: 401 } }),
        http401.d,
      ),
    ).toBeNull();
    expect(http401.cleared()).toBe(1);
  });
  it('A5: outro usuário no mesmo aparelho apaga o cache do anterior', async () => {
    const x = deps({
      storage: memoryStorage({ [OFFLINE_USER_KEY]: JSON.stringify(ana) }),
    });
    const bia = { id: 'u2', name: 'Bia', email: 'bia@example.com' };
    expect(
      await loadSession(
        async () => ({ data: { user: bia }, error: null }),
        x.d,
      ),
    ).toEqual({ user: bia });
    expect(x.cleared()).toBe(1);
    expect(JSON.parse(x.storage.getItem(OFFLINE_USER_KEY) ?? '')).toEqual(bia);
  });
  it('A5: o QueryClient do app dispara a primeira busca mesmo offline (o SW responde do cache)', () => {
    expect(
      createAppQueryClient().getDefaultOptions().queries?.networkMode,
    ).toBe('offlineFirst');
  });
  it('A11: a página navega quando o SW pede, só para caminhos internos', () => {
    let handler: ((e: { data: unknown }) => void) | undefined;
    const target = {
      addEventListener: (_: string, fn: (e: { data: unknown }) => void) => {
        handler = fn;
      },
      removeEventListener: () => {
        handler = undefined;
      },
    };
    const went: string[] = [];
    const stop = listenSwNavigation(target, (url) => went.push(url));
    handler?.({ data: { type: 'ay-navigate', url: '/tasks?task=t1' } });
    handler?.({ data: { type: 'ay-navigate', url: 'https://evil.example' } });
    handler?.({ data: { type: 'ay-navigate', url: '//evil.example' } });
    handler?.({ data: { type: 'outro', url: '/x' } });
    expect(went).toEqual(['/tasks?task=t1']);
    stop();
    expect(handler).toBeUndefined();
  });
});

describe('faixa offline (spec passo-12/16)', () => {
  const setOnline = (v: boolean) =>
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => v,
    });
  afterEach(() => setOnline(true));
  it('A5: aparece sem conexão e some quando a rede volta', async () => {
    setOnline(true);
    render(
      <Harness shell={false}>
        <OfflineBanner />
      </Harness>,
    );
    expect(screen.queryByText(T('offlineDataBar'))).toBeNull();
    await act(async () => {
      setOnline(false);
      window.dispatchEvent(new Event('offline'));
    });
    const bar = screen.getByText(T('offlineDataBar'));
    expect(bar.getAttribute('role')).toBe('status');
    await act(async () => {
      setOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(T('offlineDataBar'))).toBeNull();
  });
});
