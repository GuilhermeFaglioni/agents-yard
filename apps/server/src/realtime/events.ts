import type { EngineEvent } from '@agents-yard/engine';

export type EventReference =
  | {
      type: 'message.created';
      orgId: string;
      channelId: string;
      messageId: string;
    }
  | { type: 'run.updated'; orgId: string; channelId: string; runId: string };
export interface EventBus {
  publish(reference: EventReference): Promise<void>;
  subscribe(
    listener: (reference: EventReference) => void | Promise<void>,
  ): Promise<() => Promise<void>>;
}
export function createMemoryEventBus(): EventBus {
  const listeners = new Set<(ref: EventReference) => void | Promise<void>>();
  return {
    async publish(reference) {
      for (const listener of listeners) await listener(reference);
    },
    async subscribe(listener) {
      listeners.add(listener);
      return async () => {
        listeners.delete(listener);
      };
    },
  };
}
type PgClientLike = {
  query(text: string, values?: unknown[]): Promise<unknown>;
  on(
    event: 'notification',
    listener: (message: { channel?: string; payload?: string }) => void,
  ): void;
  removeListener(
    event: 'notification',
    listener: (message: { channel?: string; payload?: string }) => void,
  ): void;
  release(): void;
};
type PgPoolLike = { connect(): Promise<PgClientLike> };
export function createPgEventBus(pool: PgPoolLike): EventBus {
  return {
    async publish(reference) {
      const client = await pool.connect();
      try {
        await client.query('select pg_notify($1, $2)', [
          'agents_yard_events',
          JSON.stringify(reference),
        ]);
      } finally {
        client.release();
      }
    },
    async subscribe(listener) {
      const client = await pool.connect();
      const onNotification = (message: {
        channel?: string;
        payload?: string;
      }) => {
        if (message.channel !== 'agents_yard_events' || !message.payload)
          return;
        try {
          const data = JSON.parse(message.payload) as EventReference;
          if (data.type === 'message.created' || data.type === 'run.updated')
            void listener(data);
        } catch {
          /* Ignore malformed notifications. */
        }
      };
      client.on('notification', onNotification);
      await client.query('LISTEN agents_yard_events');
      return async () => {
        client.removeListener('notification', onNotification);
        await client.query('UNLISTEN agents_yard_events');
        client.release();
      };
    },
  };
}
export function createEngineEvents(
  bus: EventBus,
  publishDelta: (
    event: Extract<EngineEvent, { type: 'run.delta' }>,
  ) => void | Promise<void>,
) {
  return {
    async publish(event: EngineEvent) {
      if (event.type === 'run.delta') return publishDelta(event);
      return bus.publish(event);
    },
  };
}
