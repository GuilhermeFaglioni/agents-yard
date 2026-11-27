import { afterEach, describe, expect, it } from 'bun:test';
import { ApiError, fetchApi } from './api';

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

describe('passo 9 · rotas da web de agente (R10–R14)', () => {
  it('regras: listar, criar, editar e apagar', async () => {
    const rule = { id: 'r1', text: 'x' };
    let calls = record({ rules: [rule] });
    expect(await fetchApi.agentRules('o1', 'a3')).toEqual([rule as never]);
    expect(calls[0]?.url).toBe('/api/orgs/o1/agents/a3/rules');
    calls = record({ rule }, 201);
    await fetchApi.createRule('o1', 'a3', 'x');
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/agents/a3/rules',
      method: 'POST',
    });
    expect(json(calls[0])).toEqual({ text: 'x' });
    calls = record({ rule });
    await fetchApi.updateRule('o1', 'a3', 'r1', 'y');
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/agents/a3/rules/r1',
      method: 'PATCH',
    });
    expect(json(calls[0])).toEqual({ text: 'y' });
    calls = record(null, 204);
    await fetchApi.deleteRule('o1', 'a3', 'r1');
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/agents/a3/rules/r1',
      method: 'DELETE',
    });
  });

  it('negação leva rememberRule; sem regra o corpo continua só com a decisão', async () => {
    let calls = record({ approval: { id: 'ap1' } });
    await fetchApi.decideApproval('o1', 'ap1', 'deny', {
      rememberRule: 'Nunca faça X.',
    });
    expect(json(calls[0])).toEqual({
      decision: 'deny',
      rememberRule: 'Nunca faça X.',
    });
    calls = record({ approval: { id: 'ap1' } });
    await fetchApi.decideApproval('o1', 'ap1', 'approve');
    expect(json(calls[0])).toEqual({ decision: 'approve' });
  });

  it('vínculo de skill por agente substitui a lista (PUT /agents)', async () => {
    const calls = record({ id: 's2' });
    await fetchApi.setSkillAgents('o1', 's2', ['a3', 'a5']);
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/skills/s2/agents',
      method: 'PUT',
    });
    expect(json(calls[0])).toEqual({ agentIds: ['a3', 'a5'] });
  });

  it('importa ZIP e pasta como multipart com agentIds e caminhos', async () => {
    let calls = record({ id: 's9' }, 201);
    const zip = new File(['zip'], 'revisao.zip');
    await fetchApi.importSkillZip('o1', zip, ['a3']);
    expect(calls[0]).toMatchObject({
      url: '/api/orgs/o1/skills/import-zip',
      method: 'POST',
    });
    let form = calls[0]?.body as FormData;
    expect((form.get('file') as File).name).toBe('revisao.zip');
    expect(form.get('agentIds')).toBe('["a3"]');
    calls = record({ id: 's9' }, 201);
    const a = new File(['# a'], 'SKILL.md');
    const b = new File(['b'], 'guide.md');
    await fetchApi.importSkillDirectory(
      'o1',
      [
        { path: 'SKILL.md', file: a },
        { path: 'ref/guide.md', file: b },
      ],
      [],
    );
    expect(calls[0]?.url).toBe('/api/orgs/o1/skills/import-directory');
    form = calls[0]?.body as FormData;
    expect(form.getAll('files')).toHaveLength(2);
    expect(form.get('paths')).toBe('["SKILL.md","ref/guide.md"]');
    expect(form.get('agentIds')).toBe('[]');
  });

  it('o erro da API guarda código e a mensagem de validação', async () => {
    record(
      {
        error: {
          code: 'invalid_body',
          message: 'Skill ZIP contains a symlink',
        },
      },
      400,
    );
    const err = await fetchApi
      .importSkillZip('o1', new File(['z'], 'a.zip'), [])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('invalid_body');
    expect((err as ApiError).detail).toBe('Skill ZIP contains a symlink');
  });
});
