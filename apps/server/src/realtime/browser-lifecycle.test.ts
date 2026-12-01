import { describe, expect, it } from 'bun:test';
import type { Db } from '@agents-yard/db';
import { createBrowserRealtime } from './browser';
import { createMemoryEventBus } from './events';

const fakeSocket = () => {
  const closes: number[] = [];
  return {
    closes,
    send() {},
    close(code?: number) {
      closes.push(code ?? 0);
    },
  };
};
const req = new Request('http://localhost/api/ws?orgId=o1');

describe('ciclo de vida do socket do navegador', () => {
  it('erro inesperado no open fecha o socket com 1011 e não o deixa pendente', async () => {
    const auth = {
      api: {
        getSession: async () => {
          throw new Error('sessão quebrou');
        },
      },
    };
    const rt = createBrowserRealtime({
      db: {} as Db,
      auth: auth as never,
      engine: {} as never,
    });
    const socket = fakeSocket();
    await rt.open(socket, req);
    expect(socket.closes).toEqual([1011]);
    await rt.closeAll();
    expect(socket.closes).toEqual([1011]);
  });

  it('closeAll fecha também os sockets que ainda estavam autenticando', async () => {
    let release: () => void = () => {};
    const auth = {
      api: {
        getSession: () =>
          new Promise<null>((resolve) => {
            release = () => resolve(null);
          }),
      },
    };
    const rt = createBrowserRealtime({
      db: {} as Db,
      auth: auth as never,
      engine: {} as never,
      eventBus: createMemoryEventBus(),
    });
    const socket = fakeSocket();
    const opening = rt.open(socket, req);
    await rt.closeAll();
    expect(socket.closes).toEqual([1001]);
    release();
    await opening;
    expect(socket.closes).toEqual([1001]);
  });

  it('channel.members invalida as autorizações em cache do relay de tela', async () => {
    const eventBus = createMemoryEventBus();
    const invalidated: string[] = [];
    const rt = createBrowserRealtime({
      db: {} as Db,
      auth: { api: { getSession: async () => null } } as never,
      engine: {} as never,
      eventBus,
      screen: {
        invalidateOrganization: async (orgId: string) => { invalidated.push(orgId); },
      } as never,
    });
    await rt.ready;
    await eventBus.publish({ type: 'channel.members', orgId: 'o1', channelId: 'c1' });
    expect(invalidated).toEqual(['o1']);
    await rt.closeAll();
  });
});
