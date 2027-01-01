// O router carrega o canvas, e o React Flow guarda o `document` na carga: sem DOM, o Delete deixa de funcionar
// nos testes seguintes do mesmo processo.
import '../testDom';
import { describe, expect, it } from 'bun:test';
import { createMemoryHistory } from '@tanstack/react-router';
import { createAppRouter } from '../router';

const noop = {} as never;

describe('rotas protegidas', () => {
  it('A7: rota autenticada sem sessão redireciona para /login', async () => {
    const router = createAppRouter(
      {
        getSession: async () => null,
        signIn: async () => false,
        api: noop,
        realtime: noop,
      },
      createMemoryHistory({ initialEntries: ['/channels/c1'] }),
    );
    await router.load();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('A7: raiz sem sessão também vai para /login', async () => {
    const router = createAppRouter(
      {
        getSession: async () => null,
        signIn: async () => false,
        api: noop,
        realtime: noop,
      },
      createMemoryHistory({ initialEntries: ['/'] }),
    );
    await router.load();
    expect(router.state.location.pathname).toBe('/login');
  });
});
