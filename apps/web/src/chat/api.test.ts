import { afterEach, expect, it } from 'bun:test';
import { fetchApi } from './api';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

it('adapts the MemberRef response to the chat members view model', async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        members: [
          { kind: 'member', id: 'm1', name: 'Ana' },
          {
            kind: 'agent',
            id: 'a1',
            handle: 'reviewer',
            name: 'Reviewer',
            role: 'agent',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;

  expect(await fetchApi.members('org-1', 'channel-1')).toEqual({
    members: [{ id: 'm1', name: 'Ana' }],
    agents: [{ id: 'a1', handle: 'reviewer', name: 'Reviewer', avatar: null }],
  });
});

type Call = { url: string; method: string; body: unknown };
function recordFetch(reply: unknown, status = 200) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(status === 204 ? null : JSON.stringify(reply), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return calls;
}

it('lista tarefas com responsável, subtarefas e pendências na query', async () => {
  const calls = recordFetch({ tasks: [] });
  await fetchApi.tasks('o1', {
    mine: true,
    assignee: { kind: 'team', id: 't9' },
    includeSubtasks: true,
  });
  const q = new URL(calls[0]?.url ?? '', 'http://x').searchParams;
  expect(q.get('mine')).toBe('1');
  expect(q.get('assigneeKind')).toBe('team');
  expect(q.get('assigneeId')).toBe('t9');
  expect(q.get('includeSubtasks')).toBe('1');
});

it('cria tarefa com responsável polimórfico e subtarefas', async () => {
  const calls = recordFetch({ task: { id: 't1' } });
  await fetchApi.createTask('o1', {
    title: 'X',
    criteria: ['ok'],
    assignee: { kind: 'member', id: 'm1' },
    subtasks: [{ title: 'Y', assignee: { kind: 'agent', id: 'a1' } }],
  });
  expect(calls[0]).toMatchObject({
    url: '/api/orgs/o1/tasks',
    method: 'POST',
    body: { assignee: { kind: 'member', id: 'm1' } },
  });
});

it('conclui e envia para revisão com evidência', async () => {
  const calls = recordFetch({ task: { id: 't1' } });
  const input = {
    summary: 'feito',
    evidence: [{ criterionId: 'c1', text: 'ok' }],
  };
  await fetchApi.completeTask('o1', 't1', input);
  await fetchApi.reviewTask('o1', 't1', input);
  expect(calls.map((c) => c.url)).toEqual([
    '/api/orgs/o1/tasks/t1/complete',
    '/api/orgs/o1/tasks/t1/review',
  ]);
  expect(calls[0]?.body).toEqual(input);
});

it('times: lista, cria, edita, membros e exclusão', async () => {
  const team = { id: 't1', name: 'Dev' };
  const calls = recordFetch({ teams: [team], team });
  expect(await fetchApi.teams('o1')).toEqual([team] as never);
  await fetchApi.createTeam('o1', { name: 'Dev', leaderAgentId: 'a1' });
  await fetchApi.updateTeam('o1', 't1', { leaderAgentId: 'a2' });
  await fetchApi.addTeamMember('o1', 't1', 'a2');
  await fetchApi.removeTeamMember('o1', 't1', 'a2');
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
    'GET /api/orgs/o1/teams',
    'POST /api/orgs/o1/teams',
    'PATCH /api/orgs/o1/teams/t1',
    'POST /api/orgs/o1/teams/t1/members/a2',
    'DELETE /api/orgs/o1/teams/t1/members/a2',
  ]);
  recordFetch(null, 204);
  await fetchApi.deleteTeam('o1', 't1');
});
