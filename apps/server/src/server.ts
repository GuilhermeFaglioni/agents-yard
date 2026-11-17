import { serveStatic } from 'hono/bun';
import { Hono } from 'hono';
import type { MachineHub } from './machines/hub';

type Socket = Parameters<MachineHub['open']>[0] & { data: { kind: 'runner' | 'browser'; request?: Request } };
type Realtime = {
  open(socket: { send(data: string): void; close(code?: number, reason?: string): void }, request: Request): void | Promise<void>;
  message(socket: never, message: string | ArrayBuffer): void | Promise<void>;
  close(socket: never): void | Promise<void>;
  closeAll?: () => Promise<void>;
};
type App = { fetch(request: Request): Response | Promise<Response> };

export function createServer({
  app,
  hub,
  realtime,
  production = false,
  webRoot = './apps/web/dist',
  readFile = (path: string) => Bun.file(path).text(),
}: {
  app: App;
  hub: Pick<MachineHub, 'open' | 'message' | 'close'>;
  realtime: Realtime;
  production?: boolean;
  webRoot?: string;
  readFile?: (path: string) => Promise<string>;
}) {
  const webApp = new Hono();
  if (production) {
    webApp.use('/*', serveStatic({ root: webRoot }));
    webApp.get('*', async (c) => {
      if (c.req.path.split('/').at(-1)?.includes('.')) return c.notFound();
      return c.html(await readFile(`${webRoot}/index.html`));
    });
  }
  const websocket = {
    open(socket: Socket) {
      if (socket.data.kind === 'runner') hub.open(socket);
      else void realtime.open(socket, socket.data.request as Request);
    },
    message(socket: Socket, message: string | ArrayBuffer) {
      if (socket.data.kind === 'runner') void hub.message(socket, message);
      else void realtime.message(socket as never, message);
    },
    close(socket: Socket) {
      if (socket.data.kind === 'runner') void hub.close(socket);
      else void realtime.close(socket as never);
    },
  };
  return {
    websocket,
    async fetch(request: Request, server: { upgrade(request: Request, options: { data: Socket['data'] }): boolean }) {
      const path = new URL(request.url).pathname;
      if (path === '/api/runner' || path === '/api/ws') {
        const upgraded = server.upgrade(request, {
          data: { kind: path === '/api/runner' ? 'runner' : 'browser', request },
        });
        return upgraded ? undefined : new Response('WebSocket upgrade required', { status: 426 });
      }
      const response = await app.fetch(request);
      if (production && response.status === 404 && !path.startsWith('/api/'))
        return webApp.fetch(request);
      return response;
    },
  };
}
