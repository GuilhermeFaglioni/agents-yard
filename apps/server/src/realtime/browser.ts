import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import type { EngineEvent } from '@agents-yard/engine';
import { and, eq } from 'drizzle-orm';
import type { createAuth } from '../auth';
import { createMemoryEventBus, type EventBus } from './events';

type Auth = ReturnType<typeof createAuth>;
type BrowserEngine = {
  loadMessage(id: string): Promise<unknown>;
  loadRun(id: string): Promise<unknown>;
};
type Socket = {
  send(data: string): void;
  close(code?: number, reason?: string): void;
};
type Connection = { socket: Socket; userId: string; orgId: string };
export function createBrowserRealtime({
  db,
  auth,
  engine,
  eventBus = createMemoryEventBus(),
}: {
  db: Db;
  auth: Auth;
  engine: BrowserEngine;
  eventBus?: EventBus;
}) {
  const sockets = new Set<Connection>();
  const ready = eventBus.subscribe(async (reference) => {
    for (const connection of sockets) {
      if (connection.orgId !== reference.orgId) continue;
      const [member] = await db
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(
          and(
            eq(schema.members.orgId, reference.orgId),
            eq(schema.members.userId, connection.userId),
          ),
        );
      if (!member) continue;
      const [channelMember] = await db
        .select({ id: schema.channelMembers.id })
        .from(schema.channelMembers)
        .innerJoin(
          schema.channels,
          eq(schema.channelMembers.channelId, schema.channels.id),
        )
        .where(
          and(
            eq(schema.channels.id, reference.channelId),
            eq(schema.channels.orgId, reference.orgId),
            eq(schema.channelMembers.memberId, member.id),
          ),
        );
      if (!channelMember) continue;
      const event =
        reference.type === 'message.created'
          ? {
              type: reference.type,
              message: await engine.loadMessage(reference.messageId),
            }
          : {
              type: reference.type,
              run: await engine.loadRun(reference.runId),
            };
      connection.socket.send(JSON.stringify(event));
    }
  });
  return {
    eventBus,
    ready,
    async open(socket: Socket, request: Request) {
      const orgId = new URL(request.url).searchParams.get('orgId');
      const session = await auth.api.getSession({ headers: request.headers });
      if (!orgId || !session) {
        socket.close(1008, 'unauthorized');
        return;
      }
      const [member] = await db
        .select({ id: schema.members.id })
        .from(schema.members)
        .where(
          and(
            eq(schema.members.orgId, orgId),
            eq(schema.members.userId, session.user.id),
          ),
        );
      if (!member) {
        socket.close(1008, 'unauthorized');
        return;
      }
      sockets.add({ socket, userId: session.user.id, orgId });
    },
    message(_socket: Socket, _message: string | ArrayBuffer) {},
    close(socket: Socket) {
      for (const connection of sockets)
        if (connection.socket === socket) sockets.delete(connection);
    },
    async publishDelta(event: Extract<EngineEvent, { type: 'run.delta' }>) {
      for (const connection of sockets) {
        if (connection.orgId !== event.orgId) continue;
        const [member] = await db
          .select({ id: schema.members.id })
          .from(schema.members)
          .where(
            and(
              eq(schema.members.orgId, event.orgId),
              eq(schema.members.userId, connection.userId),
            ),
          );
        if (!member) continue;
        const [channelMember] = await db
          .select({ id: schema.channelMembers.id })
          .from(schema.channelMembers)
          .innerJoin(
            schema.channels,
            eq(schema.channelMembers.channelId, schema.channels.id),
          )
          .where(
            and(
              eq(schema.channels.id, event.channelId),
              eq(schema.channels.orgId, event.orgId),
              eq(schema.channelMembers.memberId, member.id),
            ),
          );
        if (channelMember)
          connection.socket.send(
            JSON.stringify({
              type: 'run.delta',
              runId: event.runId,
              channelId: event.channelId,
              text: event.text,
            }),
          );
      }
    },
    async closeAll() {
      await (await ready)();
      sockets.clear();
    },
  };
}
