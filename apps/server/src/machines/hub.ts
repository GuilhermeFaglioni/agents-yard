import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import type { BrainEvent, BrainTurn } from '@agents-yard/engine';
import type { AgentsYardRunnerProtocolV2, Result } from '@agents-yard/protocol';
import { eq } from 'drizzle-orm';

export interface RunnerSocket {
  send(data: string): unknown;
  close(code?: number, reason?: string): unknown;
  data: Record<string, unknown>;
}

export type MachineHub = ReturnType<typeof createMachineHub>;
type Timers = {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};
type Pending = {
  socket: RunnerSocket;
  queue: BrainEvent[];
  wake: (() => void) | null;
  done: boolean;
};
const MAX_FRAME_BYTES = 1024 * 1024;

export function createMachineHub({
  db,
  clock = () => new Date(),
  timers = globalThis,
}: {
  db: Db;
  clock?: () => Date;
  timers?: Timers;
}) {
  const sockets = new Map<string, RunnerSocket>();
  const pending = new Map<string, Pending>();
  const helloTimers = new Map<RunnerSocket, unknown>();
  const heartbeatTimers = new Map<RunnerSocket, unknown>();
  const machineForSocket = new Map<RunnerSocket, string>();
  const touch = (machineId: string) =>
    db
      .update(schema.machines)
      .set({ lastSeenAt: clock() })
      .where(eq(schema.machines.id, machineId));
  const failSocketTurns = (socket: RunnerSocket) => {
    for (const [id, turn] of pending)
      if (turn.socket === socket) {
        turn.queue.push({
          type: 'error',
          code: 'crashed',
          message: 'Runner disconnected',
          retryable: true,
        });
        turn.done = true;
        turn.wake?.();
        pending.delete(id);
      }
  };
  const disarmHeartbeat = (socket: RunnerSocket) => {
    const timer = heartbeatTimers.get(socket);
    if (timer !== undefined) timers.clearTimeout(timer);
    heartbeatTimers.delete(socket);
  };
  const armHeartbeat = (socket: RunnerSocket) => {
    disarmHeartbeat(socket);
    heartbeatTimers.set(
      socket,
      timers.setTimeout(() => {
        socket.close(1001, 'Heartbeat timeout');
        const machineId = machineForSocket.get(socket);
        if (machineId && sockets.get(machineId) === socket) {
          sockets.delete(machineId);
          void db
            .update(schema.machines)
            .set({ online: false })
            .where(eq(schema.machines.id, machineId));
        }
        failSocketTurns(socket);
      }, 60_000),
    );
  };
  const closeWith = (socket: RunnerSocket, code: number) => {
    socket.close(code);
  };
  const send = (socket: RunnerSocket, frame: unknown) =>
    socket.send(JSON.stringify(frame));
  const emitError = (
    code: 'machine_offline' | 'crashed' | 'canceled',
    message: string,
  ): BrainEvent => ({
    type: 'error',
    code,
    message,
    retryable: code !== 'canceled',
  });

  function open(socket: RunnerSocket) {
    socket.data = socket.data ?? {};
    helloTimers.set(
      socket,
      timers.setTimeout(() => {
        if (!machineForSocket.has(socket)) closeWith(socket, 1008);
      }, 10_000),
    );
  }

  async function message(socket: RunnerSocket, data: unknown) {
    const raw =
      typeof data === 'string'
        ? data
        : data instanceof ArrayBuffer
          ? new TextDecoder().decode(data)
          : data instanceof Uint8Array
            ? new TextDecoder().decode(data)
            : String(data);
    if (new TextEncoder().encode(raw).byteLength > MAX_FRAME_BYTES) {
      closeWith(socket, 1009);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      closeWith(socket, 1008);
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      closeWith(socket, 1008);
      return;
    }
    const frame = parsed as Record<string, unknown>;
    const currentMachine = machineForSocket.get(socket);
    if (!currentMachine) {
      if (
        frame.type !== 'hello' ||
        typeof frame.protocolVersion !== 'number' ||
        !Number.isInteger(frame.protocolVersion) ||
        frame.protocolVersion < 2 ||
        typeof frame.token !== 'string'
      ) {
        closeWith(socket, 1008);
        return;
      }
      const tokenHash = createHash('sha256').update(frame.token).digest('hex');
      const [machine] = await db
        .select()
        .from(schema.machines)
        .where(eq(schema.machines.tokenHash, tokenHash))
        .limit(1);
      if (!machine) {
        closeWith(socket, 1008);
        return;
      }
      const old = sockets.get(machine.id);
      if (old && old !== socket) {
        old.close(1000, 'Replaced by a new runner connection');
        disarmHeartbeat(old);
        failSocketTurns(old);
      }
      sockets.set(machine.id, socket);
      machineForSocket.set(socket, machine.id);
      const helloTimer = helloTimers.get(socket);
      if (helloTimer !== undefined) timers.clearTimeout(helloTimer);
      helloTimers.delete(socket);
      await db
        .update(schema.machines)
        .set({
          online: true,
          protocolVersion: frame.protocolVersion,
          lastSeenAt: clock(),
        })
        .where(eq(schema.machines.id, machine.id));
      send(socket, {
        type: 'welcome',
        protocolVersion: 2,
        machineId: machine.id,
      });
      armHeartbeat(socket);
      return;
    }
    const machineId = currentMachine;
    if (sockets.get(machineId) !== socket) return;
    await touch(machineId);
    armHeartbeat(socket);
    if (frame.type === 'ping') {
      send(socket, { type: 'pong', ts: frame.ts });
      return;
    }
    if (frame.type === 'event' && typeof frame.id === 'string') {
      const turn = pending.get(frame.id);
      if (turn?.socket === socket && !turn.done) {
        turn.queue.push(frame.event as BrainEvent);
        turn.wake?.();
      }
    }
    if (frame.type === 'result' && typeof frame.id === 'string') {
      const turn = pending.get(frame.id);
      if (!turn || turn.socket !== socket) return;
      const result = frame as Result;
      turn.queue.push(
        result.ok
          ? { type: 'done', text: result.text, sessionId: result.sessionId }
          : { type: 'error', ...result.error },
      );
      turn.done = true;
      turn.wake?.();
      pending.delete(frame.id);
    }
  }

  async function close(socket: RunnerSocket) {
    const helloTimer = helloTimers.get(socket);
    if (helloTimer !== undefined) timers.clearTimeout(helloTimer);
    helloTimers.delete(socket);
    disarmHeartbeat(socket);
    const machineId = machineForSocket.get(socket);
    if (!machineId) return;
    machineForSocket.delete(socket);
    if (sockets.get(machineId) !== socket) return;
    sockets.delete(machineId);
    failSocketTurns(socket);
    await db
      .update(schema.machines)
      .set({ online: false })
      .where(eq(schema.machines.id, machineId));
  }

  async function* request(
    machineId: string,
    turn: BrainTurn,
    signal: AbortSignal,
  ): AsyncIterable<BrainEvent> {
    const socket = sockets.get(machineId);
    if (!socket) {
      yield emitError('machine_offline', 'Runner machine is offline');
      return;
    }
    const id = randomUUID();
    const state: Pending = { socket, queue: [], wake: null, done: false };
    pending.set(id, state);
    const abort = () => {
      if (state.done) return;
      send(socket, { type: 'cancel', id });
      state.queue.push(emitError('canceled', 'Turn canceled'));
      state.done = true;
      pending.delete(id);
      state.wake?.();
    };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    if (!state.done)
      send(socket, { type: 'request', id, op: 'brain.turn', turn });
    try {
      while (!state.done || state.queue.length) {
        if (state.queue.length) {
          const event = state.queue.shift();
          if (event) yield event;
          continue;
        }
        await new Promise<void>((resolve) => {
          state.wake = resolve;
        });
        state.wake = null;
      }
    } finally {
      signal.removeEventListener('abort', abort);
      pending.delete(id);
    }
  }

  return { open, message, close, request };
}

export type RunnerFrame = AgentsYardRunnerProtocolV2;
