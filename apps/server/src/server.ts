import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';

type Socket = {
  send(data: string): unknown;
  close(code?: number, reason?: string): unknown;
  data: Record<string, unknown> & {
    kind: 'runner' | 'browser';
    request?: Request;
  };
};
type Hub = {
  open(socket: Socket): unknown;
  message(socket: Socket, message: unknown): unknown;
  close(socket: Socket): unknown;
};
type Realtime = {
  open(
    socket: {
      send(data: string): void;
      close(code?: number, reason?: string): void;
    },
    request: Request,
  ): void | Promise<void>;
  message(
    socket: Socket,
    message: string | ArrayBuffer | Uint8Array,
  ): void | Promise<void>;
  close(socket: Socket): void | Promise<void>;
  closeAll?: () => Promise<void>;
};
type App = {
  fetch(
    request: Request,
    env?: { requestIP?: string },
  ): Response | Promise<Response>;
};

export function createServer({
  app,
  hub,
  realtime,
  production = false,
  webRoot = './apps/web/dist',
  readFile = (path: string) => Bun.file(path).text(),
}: {
  app: App;
  hub: Hub;
  realtime: Realtime;
  production?: boolean;
  webRoot?: string;
  readFile?: (path: string) => Promise<string>;
}) {
  const webApp = new Hono();
  if (production) {
    // Sem Cache-Control a Cloudflare guarda o sw.js por horas e a publicação nova não chega ao navegador.
    // Só /assets tem hash no nome; o resto (sw.js, index.html, manifesto) revalida sempre.
    webApp.use('/*', async (c, next) => {
      await next();
      const longo = c.req.path.startsWith('/assets/') && c.res.status === 200;
      c.header(
        'cache-control',
        longo ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    });
    webApp.use('/*', serveStatic({ root: webRoot }));
    webApp.get('*', async (c) => {
      if (c.req.path.split('/').at(-1)?.includes('.')) return c.notFound();
      return c.html(await readFile(`${webRoot}/index.html`));
    });
  }
  const websocket = {
    // Um turno com anexos chega a 20 MB; com o teto padrão (16 MB), o quadro seguinte ao mesmo runner seria descartado.
    backpressureLimit: 64 * 1024 * 1024,
    async open(socket: Socket) {
      if (socket.data.kind === 'runner') await hub.open(socket);
      else await realtime.open(socket, socket.data.request as Request);
    },
    async message(socket: Socket, message: string | ArrayBuffer | Uint8Array) {
      if (socket.data.kind === 'runner') await hub.message(socket, message);
      else await realtime.message(socket, message);
    },
    async close(socket: Socket) {
      if (socket.data.kind === 'runner') await hub.close(socket);
      else await realtime.close(socket);
    },
  };
  return {
    websocket,
    async fetch(
      request: Request,
      server: {
        upgrade(request: Request, options: { data: Socket['data'] }): boolean;
        requestIP?(request: Request): { address: string } | null;
      },
    ) {
      const path = new URL(request.url).pathname;
      if (path === '/api/runner' || path === '/api/ws') {
        const upgraded = server.upgrade(request, {
          data: {
            kind: path === '/api/runner' ? 'runner' : 'browser',
            request,
          },
        });
        return upgraded
          ? undefined
          : new Response('WebSocket upgrade required', { status: 426 });
      }
      const address = server.requestIP?.(request)?.address;
      const response = await app.fetch(
        request,
        address ? { requestIP: address } : {},
      );
      if (
        response.status === 404 &&
        (path === '/hooks' || path.startsWith('/hooks/'))
      )
        return Response.json(
          { error: { code: 'not_found', message: 'Webhook not found' } },
          { status: 404 },
        );
      if (production && response.status === 404 && !path.startsWith('/api/'))
        return webApp.fetch(request);
      return response;
    },
  };
}
