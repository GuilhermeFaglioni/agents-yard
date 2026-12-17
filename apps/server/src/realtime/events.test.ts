import { describe, expect, it } from 'bun:test';
import {
  createEngineEvents,
  createMemoryEventBus,
  createPgEventBus,
  publishStepActivity,
  withTaskAgentActivity,
} from './events';

it('publishes activity references after run state changes', async () => {
  const bus = createMemoryEventBus();
  const received: unknown[] = [];
  await bus.subscribe((reference) => {
    received.push(reference);
  });
  const events = createEngineEvents(
    bus,
    () => {},
    () => {},
    async () => 'agent-1',
  );

  await events.publish({
    type: 'run.updated',
    orgId: 'org-1',
    channelId: null,
    runId: 'run-1',
    taskId: 'task-1',
  });

  expect(received).toEqual([
    {
      type: 'run.updated',
      orgId: 'org-1',
      channelId: null,
      runId: 'run-1',
      taskId: 'task-1',
    },
    { type: 'agent.activity', orgId: 'org-1', agentId: 'agent-1' },
  ]);
});

it('A7: GUI-24 publica agent.activity em tool_call e tool_result, e não em outros passos', async () => {
  const bus = createMemoryEventBus();
  const received: unknown[] = [];
  await bus.subscribe((reference) => {
    received.push(reference);
  });
  const steps: unknown[] = [];
  const events = createEngineEvents(
    bus,
    () => {},
    (event) => {
      steps.push(event.step.kind);
    },
    async () => 'agent-1',
    async (runId) =>
      runId === 'run-1' ? { orgId: 'org-1', agentId: 'agent-1' } : undefined,
  );
  const step = (kind: string) =>
    ({
      type: 'run.step',
      step: {
        runId: 'run-1',
        channelId: 'c1',
        taskId: null,
        seq: 1,
        kind,
        toolUseId: 'u1',
        name: 'Bash',
        agent: null,
        task: null,
        summary: '',
        ok: null,
        createdAt: new Date(0).toISOString(),
      },
    }) as never;

  await events.publish(step('tool_call'));
  await events.publish(step('tool_result'));
  await events.publish(step('message_sent'));

  expect(steps).toEqual(['tool_call', 'tool_result', 'message_sent']);
  expect(received).toEqual([
    { type: 'agent.activity', orgId: 'org-1', agentId: 'agent-1' },
    { type: 'agent.activity', orgId: 'org-1', agentId: 'agent-1' },
  ]);
});

it('A7: GUI-24 publishStepActivity serve o caminho do gateway', async () => {
  const bus = createMemoryEventBus();
  const received: unknown[] = [];
  await bus.subscribe((reference) => {
    received.push(reference);
  });
  const resolve = async () => ({ orgId: 'org-1', agentId: 'agent-1' });
  await publishStepActivity(
    bus,
    { runId: 'run-1', kind: 'tool_call' },
    resolve,
  );
  await publishStepActivity(bus, { runId: 'run-1', kind: 'final' }, resolve);
  expect(received).toEqual([
    { type: 'agent.activity', orgId: 'org-1', agentId: 'agent-1' },
  ]);
});

type Listener = (...args: never[]) => void;
function fakeClient({ failUnlisten = false } = {}) {
  const handlers = new Map<string, Listener>();
  const queries: { text: string; values?: unknown[] }[] = [];
  let releases = 0;
  return {
    queries,
    get releases() {
      return releases;
    },
    on(event: string, handler: Listener) {
      handlers.set(event, handler);
    },
    removeListener(event: string) {
      handlers.delete(event);
    },
    emit(event: string, ...args: never[]) {
      handlers.get(event)?.(...args);
    },
    async query(text: string, values?: unknown[]) {
      queries.push(values ? { text, values } : { text });
      if (failUnlisten && text.startsWith('UNLISTEN'))
        throw new Error('unlisten failed');
    },
    release() {
      releases += 1;
    },
  };
}

describe('Postgres event bus', () => {
  it('forwards file and migration conflict references from NOTIFY', async () => {
    const client = fakeClient();
    const bus = createPgEventBus({
      async connect() {
        return client;
      },
    });
    const received: unknown[] = [];
    const unsubscribe = await bus.subscribe((reference) => {
      received.push(reference);
    });
    const refs = [
      {
        type: 'file.changed',
        orgId: 'org-1',
        root: { kind: 'workspace' },
        path: 'a',
        action: 'write',
      },
      {
        type: 'agent.files_migration_conflict',
        orgId: 'org-1',
        agentId: 'agent-1',
        legacyPath: 'old',
        activePath: 'new',
      },
    ];
    for (const reference of refs)
      client.emit('notification', {
        channel: 'agents_yard_events',
        payload: JSON.stringify(reference),
      } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toEqual(refs);
    await unsubscribe();
  });
  it('accepts task references from NOTIFY for server-side hydration', async () => {
    const listenerClient = fakeClient();
    const bus = createPgEventBus({
      async connect() {
        return listenerClient;
      },
    });
    const received: unknown[] = [];
    const unsubscribe = await bus.subscribe((reference) => {
      received.push(reference);
    });
    const reference = {
      type: 'task.updated',
      orgId: 'org-1',
      channelId: 'channel-1',
      taskId: 'task-1',
    };
    listenerClient.emit('notification', {
      channel: 'agents_yard_events',
      payload: JSON.stringify(reference),
    } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toEqual([reference]);
    await unsubscribe();
  });

  it('GUI-29 A3: aceita agent.goal.updated vindo do NOTIFY para chegar aos navegadores', async () => {
    const listenerClient = fakeClient();
    const bus = createPgEventBus({
      async connect() {
        return listenerClient;
      },
    });
    const received: unknown[] = [];
    const unsubscribe = await bus.subscribe((reference) => {
      received.push(reference);
    });
    const reference = {
      type: 'agent.goal.updated',
      orgId: 'org-1',
      agentId: 'agent-1',
      goalId: 'goal-1',
    };
    listenerClient.emit('notification', {
      channel: 'agents_yard_events',
      payload: JSON.stringify(reference),
    } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toEqual([reference]);
    await unsubscribe();
  });

  it('passo 9 05: aceita agent.rule.updated vindo do NOTIFY para chegar aos navegadores', async () => {
    const listenerClient = fakeClient();
    const bus = createPgEventBus({
      async connect() {
        return listenerClient;
      },
    });
    const received: unknown[] = [];
    const unsubscribe = await bus.subscribe((reference) => {
      received.push(reference);
    });
    const reference = {
      type: 'agent.rule.updated',
      orgId: 'org-1',
      agentId: 'agent-1',
      ruleId: 'rule-1',
    };
    listenerClient.emit('notification', {
      channel: 'agents_yard_events',
      payload: JSON.stringify(reference),
    } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toEqual([reference]);
    await unsubscribe();
  });

  it('publishes references, listens, reconnects after a connection error, and releases on unsubscribe failure', async () => {
    const clients = [
      fakeClient(),
      fakeClient(),
      fakeClient({ failUnlisten: true }),
    ];
    let connects = 0;
    const pool = {
      async connect() {
        const client = clients[connects];
        connects += 1;
        if (!client) throw new Error('No fake client remains');
        return client;
      },
    };
    const bus = createPgEventBus(pool, {
      backoff: () => 0,
      sleep: async () => {},
    });
    const received: unknown[] = [];
    const unsubscribe = await bus.subscribe((reference) => {
      received.push(reference);
    });
    await bus.publish({
      type: 'message.created',
      orgId: 'org-1',
      channelId: 'channel-1',
      messageId: 'message-1',
    });
    expect(clients[0]?.queries[0]).toEqual({
      text: 'LISTEN agents_yard_events',
    });
    expect(clients[1]?.queries[0]).toEqual({
      text: 'select pg_notify($1, $2)',
      values: [
        'agents_yard_events',
        JSON.stringify({
          type: 'message.created',
          orgId: 'org-1',
          channelId: 'channel-1',
          messageId: 'message-1',
        }),
      ],
    });
    expect(clients[1]?.releases).toBe(1);
    clients[0]?.emit('error', new Error('connection dropped') as never);
    for (
      let i = 0;
      i < 10 &&
      !clients[2]?.queries.some(({ text }) => text.startsWith('LISTEN'));
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 0));
    expect(clients[2]?.queries[0]?.text).toBe('LISTEN agents_yard_events');
    clients[2]?.emit('notification', {
      channel: 'agents_yard_events',
      payload: JSON.stringify({
        type: 'run.updated',
        orgId: 'org-1',
        channelId: 'channel-1',
        runId: 'run-1',
      }),
    } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(1);
    clients[2]?.emit('notification', {
      channel: 'agents_yard_events',
      payload: JSON.stringify({
        type: 'channel.members',
        orgId: 'org-1',
        channelId: 'channel-1',
      }),
    } as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(2);
    expect(received[1]).toEqual({
      type: 'channel.members',
      orgId: 'org-1',
      channelId: 'channel-1',
    });
    await expect(unsubscribe()).rejects.toThrow('unlisten failed');
    expect(
      clients[2]?.queries.some(({ text }) => text.startsWith('UNLISTEN')),
    ).toBe(true);
    expect(clients[2]?.releases).toBe(1);
    expect(clients[0]?.releases).toBe(1);
  });

  it('avisa onReconnect após voltar de uma queda e não deixa rejeição do listener escapar', async () => {
    const clients = [fakeClient(), fakeClient()];
    let connects = 0;
    const pool = {
      async connect() {
        const client = clients[connects++];
        if (!client) throw new Error('No fake client remains');
        return client;
      },
    };
    const delays: number[] = [];
    const bus = createPgEventBus(pool, {
      backoff: (attempt) => {
        delays.push(attempt);
        return 0;
      },
      sleep: async () => {},
    });
    let reconnects = 0;
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      await bus.subscribe(
        async () => {
          throw new Error('hidratação falhou');
        },
        { onReconnect: () => reconnects++ },
      );
      clients[0]?.emit('end' as never);
      for (let i = 0; i < 10 && reconnects === 0; i++)
        await new Promise((resolve) => setTimeout(resolve, 0));
      expect(reconnects).toBe(1);
      expect(delays).toEqual([0]);
      clients[1]?.emit('notification', {
        channel: 'agents_yard_events',
        payload: JSON.stringify({
          type: 'run.updated',
          orgId: 'o',
          channelId: 'c',
          runId: 'r',
        }),
      } as never);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('queda durante o LISTEN inicial rejeita o subscribe sem disparar reconexão em paralelo', async () => {
    let connects = 0;
    const first = fakeClient();
    first.query = async (text: string) => {
      first.emit('error', new Error('caiu no LISTEN') as never);
      throw new Error(`falhou: ${text}`);
    };
    const pool = {
      async connect() {
        connects++;
        return first;
      },
    };
    const bus = createPgEventBus(pool, {
      backoff: () => 0,
      sleep: async () => {},
    });
    await expect(bus.subscribe(() => {})).rejects.toThrow('falhou');
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(connects).toBe(1);
    expect(first.releases).toBe(1);
  });
});

describe('A16: agent.activity quando a tarefa atribuída muda', () => {
  it('A16: publica agent.activity do agente atribuído depois de task.updated', async () => {
    const inner = createMemoryEventBus();
    const received: unknown[] = [];
    await inner.subscribe((reference) => {
      received.push(reference);
    });
    const lookups: string[] = [];
    const bus = withTaskAgentActivity(inner, async (orgId, taskId) => {
      lookups.push(`${orgId}/${taskId}`);
      return taskId === 'task-1' ? 'agent-1' : undefined;
    });

    await bus.publish({
      type: 'task.updated',
      orgId: 'org-1',
      channelId: null,
      taskId: 'task-1',
    });
    await bus.publish({
      type: 'task.updated',
      orgId: 'org-1',
      channelId: 'channel-1',
      taskId: 'task-sem-agente',
    });
    await bus.publish({
      type: 'task.event',
      orgId: 'org-1',
      channelId: null,
      taskId: 'task-1',
      eventId: 'event-1',
    });

    expect(received).toEqual([
      {
        type: 'task.updated',
        orgId: 'org-1',
        channelId: null,
        taskId: 'task-1',
      },
      { type: 'agent.activity', orgId: 'org-1', agentId: 'agent-1' },
      {
        type: 'task.updated',
        orgId: 'org-1',
        channelId: 'channel-1',
        taskId: 'task-sem-agente',
      },
      {
        type: 'task.event',
        orgId: 'org-1',
        channelId: null,
        taskId: 'task-1',
        eventId: 'event-1',
      },
    ]);
    expect(lookups).toEqual(['org-1/task-1', 'org-1/task-sem-agente']);
  });

  it('A16: subscribe continua sendo o do barramento de dentro', async () => {
    const inner = createMemoryEventBus();
    const bus = withTaskAgentActivity(inner, async () => 'agent-1');
    const received: unknown[] = [];
    await bus.subscribe((reference) => {
      received.push(reference);
    });
    await inner.publish({
      type: 'agent.activity',
      orgId: 'org-1',
      agentId: 'agent-1',
    });
    expect(received).toEqual([
      { type: 'agent.activity', orgId: 'org-1', agentId: 'agent-1' },
    ]);
  });
});
