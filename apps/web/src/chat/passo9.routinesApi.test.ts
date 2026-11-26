import { afterEach, describe, expect, it } from 'bun:test';
import { fetchApi } from './api';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

type Call = { url: string; method: string; body: BodyInit | null | undefined };
function record(reply: unknown, status = 200) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body });
    return new Response(status === 204 ? null : JSON.stringify(reply), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return calls;
}
const json = (c?: Call) => JSON.parse(String(c?.body));
const routine = { id: 'rt1' };

describe('passo 9 · rotas de rotinas (R14)', () => {
  it('lista e lê rotinas', async () => {
    let calls = record({ routines: [routine] });
    expect(await fetchApi.routines('o1')).toEqual([routine as never]);
    expect(calls[0]?.url).toBe('/api/orgs/o1/routines');
    calls = record({ routine });
    expect(await fetchApi.routine('o1', 'rt1')).toEqual(routine as never);
    expect(calls[0]?.url).toBe('/api/orgs/o1/routines/rt1');
  });
  it('cria devolvendo o segredo do webhook uma única vez', async () => {
    const calls = record({ routine, webhookSecret: 's3' }, 201);
    const out = await fetchApi.createRoutine('o1', {
      name: 'x',
    } as never);
    expect(out).toEqual({ routine: routine as never, webhookSecret: 's3' });
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/routines',
      method: 'POST',
    });
    expect(json(calls[0])).toEqual({ name: 'x' });
  });
  it('edita, apaga, pausa, retoma', async () => {
    let calls = record({ routine });
    await fetchApi.updateRoutine('o1', 'rt1', { name: 'y' });
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/routines/rt1',
      method: 'PATCH',
    });
    calls = record({ routine });
    await fetchApi.deleteRoutine('o1', 'rt1');
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/routines/rt1',
      method: 'DELETE',
    });
    calls = record({ routine });
    expect(await fetchApi.pauseRoutine('o1', 'rt1')).toEqual(routine as never);
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/routines/rt1/pause',
      method: 'POST',
    });
    calls = record({ routine });
    await fetchApi.resumeRoutine('o1', 'rt1');
    expect(calls[0]?.url).toBe('/api/orgs/o1/routines/rt1/resume');
  });
  it('rodar agora, histórico e entregas', async () => {
    let calls = record({ run: { id: 'r1' } }, 202);
    expect(await fetchApi.runRoutine('o1', 'rt1')).toEqual({
      id: 'r1',
    } as never);
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/routines/rt1/run',
      method: 'POST',
    });
    calls = record({ runs: [{ id: 'r1' }] });
    expect(await fetchApi.routineRuns('o1', 'rt1')).toEqual([
      { id: 'r1' } as never,
    ]);
    expect(calls[0]?.url).toBe('/api/orgs/o1/routines/rt1/runs');
    calls = record({ deliveries: [{ id: 'd1' }] });
    expect(await fetchApi.routineDeliveries('o1', 'rt1')).toEqual([
      { id: 'd1' } as never,
    ]);
    expect(calls[0]?.url).toBe('/api/orgs/o1/routines/rt1/deliveries');
  });
  it('gira o segredo e devolve só o texto novo', async () => {
    const calls = record({ webhookSecret: 'novo' });
    expect(await fetchApi.rotateWebhookSecret('o1', 'rt1')).toBe('novo');
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/routines/rt1/webhook-secret/rotate',
      method: 'POST',
    });
  });
  it('tarefa aceita prazo e lembrete na criação e na edição', async () => {
    let calls = record({ task: { id: 't1' } }, 201);
    await fetchApi.createTask('o1', {
      title: 'x',
      criteria: ['a'],
      assignee: { kind: 'agent', id: 'a1' },
      dueAt: '2026-11-30T21:00:00.000Z',
      reminderOffsetMinutes: 120,
    });
    expect(json(calls[0])).toMatchObject({
      dueAt: '2026-11-30T21:00:00.000Z',
      reminderOffsetMinutes: 120,
    });
    calls = record({ task: { id: 't1' } });
    await fetchApi.updateTask('o1', 't1', { dueAt: null });
    expect(json(calls[0])).toEqual({ dueAt: null });
  });
});
