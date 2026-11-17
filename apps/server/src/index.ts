import { db, schema } from '@agents-yard/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import '@agents-yard/engine';
import '@agents-yard/providers';
import '@agents-yard/protocol';
import { env } from './env';

const auth = betterAuth({
  database: drizzleAdapter(db, { provider: 'pg', schema }),
  emailAndPassword: { enabled: true },
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  trustedOrigins: [env.BETTER_AUTH_URL, 'http://localhost:5173'],
});

const app = new Hono();
app.get('/api/health', (c) => c.json({ status: 'ok' }));
app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
if (env.NODE_ENV === 'production') {
  app.use('/*', serveStatic({ root: './apps/web/dist' }));
  app.get('*', async (c) => {
    if (c.req.path.split('/').at(-1)?.includes('.')) return c.notFound();
    return c.html(await Bun.file('./apps/web/dist/index.html').text());
  });
} else {
  app.get('/', (c) => c.text('Agents Yard API'));
}

type SocketData = {
  kind: 'runner' | 'echo';
  authenticated: boolean;
  timer: Timer | undefined;
};
const server = Bun.serve<SocketData>({
  port: env.PORT,
  fetch: async (request, bunServer) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/ws' || path === '/api/runner') {
      const upgraded = bunServer.upgrade(request, {
        data: {
          kind: path === '/api/runner' ? 'runner' : 'echo',
          authenticated: false,
          timer: undefined as Timer | undefined,
        },
      });
      return upgraded
        ? undefined
        : new Response('WebSocket upgrade required', { status: 426 });
    }
    return app.fetch(request);
  },
  websocket: {
    open(socket) {
      if (socket.data.kind === 'runner')
        socket.data.timer = setTimeout(
          () => socket.close(1008, 'hello timeout'),
          10_000,
        );
    },
    message(socket, message) {
      if (socket.data.kind === 'echo') {
        socket.send(typeof message === 'string' ? message : message);
        return;
      }
      if (socket.data.authenticated) {
        try {
          const frame = JSON.parse(String(message)) as {
            type?: string;
            version?: number;
          };
          if (frame.type === 'ping')
            socket.send(
              JSON.stringify({ type: 'pong', version: frame.version }),
            );
        } catch {
          socket.close(1003, 'invalid frame');
        }
        return;
      }
      try {
        const hello = JSON.parse(String(message)) as {
          type?: string;
          token?: string;
          protocolVersion?: number;
          os?: string;
          arch?: string;
        };
        if (
          hello.type !== 'hello' ||
          hello.token !== env.RUNNER_TOKEN ||
          hello.protocolVersion !== 1
        ) {
          socket.close(1008, 'invalid hello');
          return;
        }
        clearTimeout(socket.data.timer);
        socket.data.authenticated = true;
        socket.send(JSON.stringify({ type: 'welcome', version: 1 }));
      } catch {
        socket.close(1003, 'invalid hello');
      }
    },
  },
});

console.log(`Agents Yard server listening on :${server.port}`);

type Timer = ReturnType<typeof setTimeout>;
