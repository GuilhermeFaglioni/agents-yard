import { describe, expect, it } from 'bun:test';
import { createServer } from './server';

describe('createServer routing', () => {
  it('routes runner, browser websocket and HTTP app through public handlers', async () => {
    const calls: string[] = [];
    let upgradedRequest: Request | undefined;
    const server = createServer({
      app: { fetch: async () => new Response('http') },
      hub: {
        open() {
          calls.push('runner.open');
        },
        message() {
          calls.push('runner.message');
        },
        close() {
          calls.push('runner.close');
        },
      },
      realtime: {
        open(_socket: unknown, request: Request) {
          upgradedRequest = request;
          calls.push('browser.open');
        },
        message() {
          calls.push('browser.message');
        },
        close() {
          calls.push('browser.close');
        },
      },
      production: false,
    });
    const upgrades: string[] = [];
    const bunServer = {
      upgrade(request: Request, options: { data: { kind: string } }) {
        upgrades.push(options.data.kind);
        if (options.data.kind === 'browser') upgradedRequest = request;
        return true;
      },
    };
    const runnerRequest = new Request('http://localhost/api/runner');
    const browserRequest = new Request('http://localhost/api/ws?orgId=o1', {
      headers: { cookie: 'session=abc' },
    });
    expect(
      await server.fetch(runnerRequest, bunServer as never),
    ).toBeUndefined();
    expect(
      await server.fetch(browserRequest, bunServer as never),
    ).toBeUndefined();
    expect(
      (await server.fetch(new Request('http://localhost/'), bunServer as never))
        ?.status,
    ).toBe(200);
    expect(upgrades).toEqual(['runner', 'browser']);
    expect(upgradedRequest?.headers.get('cookie')).toBe('session=abc');
    expect(server.websocket).toBeDefined();
  });

  it('returns 426 when upgrade is rejected', async () => {
    const server = createServer({
      app: { fetch: async () => new Response('http') },
      hub: {} as never,
      realtime: {} as never,
      production: false,
    });
    const response = await server.fetch(
      new Request('http://localhost/api/ws'),
      {
        upgrade: () => false,
      } as never,
    );
    expect(response?.status).toBe(426);
  });
});

describe('createServer production fallback', () => {
  it('returns 404 JSON for unknown /hooks paths instead of the SPA', async () => {
    const server = createServer({
      app: { fetch: async () => new Response('not found', { status: 404 }) },
      hub: { open() {}, message() {}, close() {} },
      realtime: { open() {}, message() {}, close() {} },
      production: true,
      webRoot: '/nonexistent',
      readFile: async () => '<html>spa</html>',
    });
    const bunServer = { upgrade: () => true };
    const hooks = await server.fetch(
      new Request('http://localhost/hooks/abc'),
      bunServer as never,
    );
    expect(hooks?.status).toBe(404);
    expect(hooks?.headers.get('content-type')).toContain('application/json');
    const spa = await server.fetch(
      new Request('http://localhost/settings'),
      bunServer as never,
    );
    expect(await spa?.text()).toContain('spa');
  });
});
