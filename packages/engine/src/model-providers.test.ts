import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createInferenceLayer } from './inference';
import {
  createModelProvider,
  deleteModelProvider,
  listModelProviders,
  loadModelSettings,
  pinnedRequest,
  resolveInferenceLayer,
  testModelProvider,
  updateModelProvider,
  updateModelSettings,
} from './model-providers';
import { createEngineFixture } from './test-utils';
import type { BrainTurn } from './types';

// Passo 15 · 02 (docs/specs/passo-15/02-provedores-de-ia.md)
type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
const KEY = 'sk-segredo-de-teste-123';
let previous: string | undefined;
let f: Fixture;
let turns: BrainTurn[];
beforeEach(async () => {
  previous = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
  turns = [];
  f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push(structuredClone(turn));
      yield { type: 'session', sessionId: `s${turns.length}` };
      yield { type: 'done', text: 'Oi.', sessionId: `s${turns.length}` };
    },
  }));
});
afterEach(async () => {
  await f.close();
  if (previous === undefined) delete process.env.SECRETS_KEY;
  else process.env.SECRETS_KEY = previous;
});
const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: { code?: string }) => error.code ?? String(error),
  );
const anthropic = (name = 'Claude API', model?: string) =>
  createModelProvider(f.db, f.orgId, {
    name,
    kind: 'anthropic',
    key: KEY,
    ...(model ? { model } : {}),
  });
const deepseek = (name = 'DeepSeek') =>
  createModelProvider(f.db, f.orgId, {
    name,
    kind: 'anthropic_compatible',
    key: KEY,
    baseUrl: 'https://api.deepseek.com/anthropic/',
    model: 'deepseek-flash[1m]',
  });

describe('destino', () => {
  it('A8: a conexão vai para o endereço conferido e o certificado continua valendo para o nome', () => {
    const init = { method: 'POST', headers: { 'x-api-key': 'k' } };
    const https = pinnedRequest('https://x.test:8443/v1/a', '203.1.1.1', init);
    expect(https.url).toBe('https://203.1.1.1:8443/v1/a');
    expect(https.init.tls).toEqual({ serverName: 'x.test' });
    expect(https.init.method).toBe('POST');
    const headers = new Headers(https.init.headers);
    expect(headers.get('host')).toBe('x.test:8443');
    expect(headers.get('x-api-key')).toBe('k');
    expect(pinnedRequest('https://x.test/a', '2606:4700::1').url).toBe(
      'https://[2606:4700::1]/a',
    );
  });
});

describe('cadastro', () => {
  it('A1: assinatura ChatGPT não pede chave nem endereço e lista computadores', async () => {
    const subscription = await createModelProvider(f.db, f.orgId, {
      name: 'Assinatura ChatGPT',
      kind: 'chatgpt_subscription' as never,
      model: 'gpt-5.2',
    });
    expect(subscription).toMatchObject({
      kind: 'chatgpt_subscription',
      hasKey: false,
      model: 'gpt-5.2',
      serves: { agents: true, decisions: false },
      logins: [
        {
          machineId: expect.any(String),
          machineName: 'local',
          online: false,
          codex: false,
          status: 'disconnected',
          email: null,
          plan: null,
          message: null,
        },
      ],
    });
    expect(
      await code(
        createModelProvider(f.db, f.orgId, {
          name: 'Invalid key',
          kind: 'chatgpt_subscription' as never,
          key: KEY,
        }),
      ),
    ).toBe('invalid_body');
    expect(
      await code(
        createModelProvider(f.db, f.orgId, {
          name: 'Invalid address',
          kind: 'chatgpt_subscription' as never,
          baseUrl: 'https://example.test',
        }),
      ),
    ).toBe('invalid_body');
  });

  it('A2: guarda a chave cifrada e nunca a devolve', async () => {
    const created = await anthropic();
    expect(created).toMatchObject({
      name: 'Claude API',
      kind: 'anthropic',
      hasKey: true,
      serves: { agents: true, decisions: true },
      agentCount: 0,
    });
    const listed = await listModelProviders(f.db, f.orgId);
    expect(JSON.stringify([created, listed])).not.toContain(KEY);
    const [row] = await f.db.select().from(schema.modelProviders);
    expect(row?.keyCiphertext).toStartWith('v1.');
    expect(row?.keyCiphertext).not.toContain(KEY);
    expect(await listModelProviders(f.db, f.otherOrgId)).toEqual([]);
    expect(
      await code(
        updateModelProvider(f.db, f.otherOrgId, created.id, { name: 'X' }),
      ),
    ).toBe('not_found');
  });

  it('A3: trocas simultâneas não juntam a chave nova ao endereço trocado', async () => {
    const { id } = await createModelProvider(f.db, f.orgId, {
      name: 'Local',
      kind: 'openai_compatible',
      baseUrl: 'https://a.test/v1',
      model: 'm',
    });
    expect(
      await Promise.all([
        code(
          updateModelProvider(f.db, f.orgId, id, {
            key: KEY,
            baseUrl: 'https://a.test/v1',
          }),
        ),
        code(
          updateModelProvider(f.db, f.orgId, id, {
            baseUrl: 'https://b.test/v1',
          }),
        ),
      ]),
    ).toEqual(['ok', 'key_required']);
    // Sem o endereço, a chave cairia no que outra edição tivesse gravado.
    expect(
      await code(updateModelProvider(f.db, f.orgId, id, { key: KEY })),
    ).toBe('invalid_url');
  });

  it('A3: valida cada tipo, o endereço e a troca de endereço', async () => {
    const create = (input: Record<string, unknown>) =>
      code(
        createModelProvider(f.db, f.orgId, {
          name: newId(),
          ...input,
        } as Parameters<typeof createModelProvider>[2]),
      );
    const compat = { kind: 'anthropic_compatible', model: 'm', key: KEY };
    expect(await create({ kind: 'anthropic' })).toBe('key_required');
    expect(await create({ kind: 'jev' })).toBe('key_required');
    expect(await create({ kind: 'claude_subscription' })).toBe('key_required');
    expect(await create({ ...compat })).toBe('invalid_url');
    expect(
      await create({ ...compat, model: '', baseUrl: 'https://x.test' }),
    ).toBe('model_required');
    for (const baseUrl of [
      'http://api.publico.com',
      'https://user:senha@x.test',
      'ftp://x.test',
      'https://x.test/?a=1',
      'lixo',
    ])
      expect(await create({ ...compat, baseUrl })).toBe('invalid_url');
    expect(
      await create({ kind: 'anthropic', key: KEY, baseUrl: 'https://x.test' }),
    ).toBe('invalid_body');
    expect(
      await create({
        kind: 'openai_compatible',
        model: 'qwen',
        baseUrl: 'http://localhost:11434/v1',
      }),
    ).toBe('ok');

    const ds = await deepseek();
    expect(ds.baseUrl).toBe('https://api.deepseek.com/anthropic');
    const [before] = await f.db
      .select()
      .from(schema.modelProviders)
      .where(eq(schema.modelProviders.id, ds.id));
    expect(
      await code(
        updateModelProvider(f.db, f.orgId, ds.id, {
          baseUrl: 'https://outro.test',
        }),
      ),
    ).toBe('key_required');
    const renamed = await updateModelProvider(f.db, f.orgId, ds.id, {
      name: 'DS',
      baseUrl: 'https://api.deepseek.com/anthropic',
    });
    expect(renamed).toMatchObject({ name: 'DS', hasKey: true });
    const [after] = await f.db
      .select()
      .from(schema.modelProviders)
      .where(eq(schema.modelProviders.id, ds.id));
    expect(after?.keyCiphertext).toBe(before!.keyCiphertext);
    await anthropic('Repetido');
    expect(await code(anthropic('Repetido'))).toBe('name_taken');
  });

  it('A4: apagar devolve agentes, padrão e decisão ao estado sem provedor', async () => {
    const p = await anthropic();
    await updateModelSettings(f.db, f.orgId, {
      agentProviderId: p.id,
      decision: { mode: 'provider', providerId: p.id },
    });
    await f.engine.updateAgent(f.orgId, f.yardieId, {
      modelProviderMode: 'provider',
      modelProviderId: p.id,
    });
    expect((await listModelProviders(f.db, f.orgId))[0]?.agentCount).toBe(2);
    await f.db.update(schema.agents).set({ model: 'deepseek-pro' });
    await deleteModelProvider(f.db, f.orgId, p.id);
    expect(await loadModelSettings(f.db, f.orgId)).toMatchObject({
      agentProviderId: null,
      decision: { mode: 'env', providerId: null },
    });
    expect(await f.engine.loadAgent(f.orgId, f.yardieId)).toMatchObject({
      modelProviderMode: 'default',
      modelProviderId: null,
      // nome que só o provedor excluído conhece
      model: null,
    });
  });

  it('A6: agente só usa provedor da própria org que serve para agentes', async () => {
    const jev = await createModelProvider(f.db, f.orgId, {
      name: 'Jev',
      kind: 'jev',
      key: KEY,
    });
    const outside = await createModelProvider(f.db, f.otherOrgId, {
      name: 'API',
      kind: 'anthropic',
      key: KEY,
    });
    for (const modelProviderId of [jev.id, outside.id, 'nada', null])
      expect(
        await code(
          f.engine.updateAgent(f.orgId, f.yardieId, {
            modelProviderMode: 'provider',
            modelProviderId,
          }),
        ),
      ).toBe('invalid_provider');
    expect(
      await code(
        updateModelSettings(f.db, f.orgId, { agentProviderId: jev.id }),
      ),
    ).toBe('invalid_provider');
    const own = await anthropic();
    const agent = await f.engine.createAgent(f.orgId, {
      handle: 'novo',
      name: 'Novo',
      instructions: '',
      modelProviderMode: 'provider',
      modelProviderId: own.id,
    });
    expect(agent).toMatchObject({
      modelProviderMode: 'provider',
      modelProviderId: own.id,
    });
    expect(
      await f.engine.updateAgent(f.orgId, agent.id, {
        modelProviderMode: 'machine',
      }),
    ).toMatchObject({ modelProviderMode: 'machine', modelProviderId: null });
  });
});

describe('teste de conexão', () => {
  const reply = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string | URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        typeof body === 'string' ? body : JSON.stringify(body),
        { status },
      );
    }) as unknown as typeof fetch;
    return { calls, fetch: fake };
  };

  it('A5: usa a chave salva, o endereço e o modelo do cadastro', async () => {
    const ds = await deepseek();
    const net = reply(200, { content: [{ type: 'text', text: 'ok' }] });
    expect(
      await testModelProvider(f.db, f.orgId, { id: ds.id }, net),
    ).toMatchObject({ ok: true });
    expect(net.calls[0]?.url).toBe(
      'https://api.deepseek.com/anthropic/v1/messages',
    );
    expect(net.calls[0]?.init.redirect).toBe('error');
    expect(
      new Headers(net.calls[0]?.init.headers as HeadersInit).get(
        'authorization',
      ),
    ).toBe(`Bearer ${KEY}`);
    // `[1m]` é uma marca do Claude Code, não faz parte do nome do modelo na API.
    expect(JSON.parse(String(net.calls[0]?.init.body)).model).toBe(
      'deepseek-flash',
    );
  });

  it('A5: mostra o motivo da recusa sem a chave', async () => {
    const net = reply(401, {
      error: { message: `invalid x-api-key ${KEY}` },
    });
    const result = await testModelProvider(
      f.db,
      f.orgId,
      { kind: 'anthropic', key: KEY },
      net,
    );
    expect(result).toEqual({
      ok: false,
      reason: 'http',
      status: 401,
      detail: 'invalid x-api-key [redacted]',
    });
    const wrong = reply(200, '<html>nada</html>');
    expect(
      await testModelProvider(
        f.db,
        f.orgId,
        {
          kind: 'openai_compatible',
          baseUrl: 'https://x.test/v1',
          model: 'm',
        },
        wrong,
      ),
    ).toMatchObject({ ok: false, reason: 'invalid_response' });
  });

  it('A5: endereço privado é recusado e a chave salva não vai para outro endereço', async () => {
    const ds = await deepseek();
    const net = reply(200, {});
    expect(
      await code(
        testModelProvider(
          f.db,
          f.orgId,
          { id: ds.id, baseUrl: 'https://outro.test' },
          net,
        ),
      ),
    ).toBe('key_required');
    const env = process.env.NODE_ENV;
    try {
      (process.env as Record<string, string>).NODE_ENV = 'production';
      expect(
        await testModelProvider(
          f.db,
          f.orgId,
          {
            kind: 'openai_compatible',
            baseUrl: 'http://127.0.0.1:11434/v1',
            model: 'm',
          },
          net,
        ),
      ).toMatchObject({ ok: false, reason: 'private_address' });
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = env;
    }
    expect(net.calls).toEqual([]);
  });

  it('A5: teste da decisão devolve a escolha e a confiança', async () => {
    const jev = await createModelProvider(f.db, f.orgId, {
      name: 'Jev',
      kind: 'jev',
      key: KEY,
    });
    const net = reply(200, {
      answers: { next_speaker: { choice: 'bruno', confidence: 0.91 } },
    });
    expect(
      await testModelProvider(
        f.db,
        f.orgId,
        { id: jev.id, decision: true },
        net,
      ),
    ).toMatchObject({ ok: true, answer: 'bruno', confidence: 0.91 });
  });
});

describe('turno do agente', () => {
  const run = async (body = '@yardie oi') => {
    const { runs } = await f.engine.postMessage({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      body,
      clientId: newId(),
    });
    const runId = runs[0]!.id;
    await f.engine.executeRun(runId);
    const [row] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    return row!;
  };

  it('A7: precedência entre agente, padrão da org e login do computador', async () => {
    await run();
    expect(turns[0]?.provider).toBeUndefined();

    const ds = await deepseek();
    await updateModelSettings(f.db, f.orgId, { agentProviderId: ds.id });
    await f.engine.updateAgent(f.orgId, f.yardieId, {
      model: 'claude-opus-5-5',
    });
    await run();
    expect(turns[1]?.provider).toEqual({
      kind: 'anthropic_compatible',
      baseUrl: 'https://api.deepseek.com/anthropic',
      key: KEY,
      model: 'deepseek-flash[1m]',
    });
    expect(turns[1]?.agent.model).toBe('deepseek-flash[1m]');

    const api = await anthropic();
    await f.engine.updateAgent(f.orgId, f.yardieId, {
      modelProviderMode: 'provider',
      modelProviderId: api.id,
    });
    await run();
    expect(turns[2]?.provider).toEqual({ kind: 'anthropic', key: KEY });
    expect(turns[2]?.agent.model).toBe('claude-opus-5-5');

    await f.engine.updateAgent(f.orgId, f.yardieId, {
      modelProviderMode: 'machine',
    });
    await run();
    expect(turns[3]?.provider).toBeUndefined();
  });

  it('A7: trocar de provedor começa sessão nova; sem troca, retoma', async () => {
    await run();
    await run();
    expect(turns[1]?.resumeSessionId).toBe('s1');
    const api = await anthropic();
    await updateModelSettings(f.db, f.orgId, { agentProviderId: api.id });
    await run();
    expect(turns[2]?.resumeSessionId).toBeNull();
    await run();
    expect(turns[3]?.resumeSessionId).toBe('s3');
  });

  it('A8: chave ilegível falha com provider_rejected sem chamar o cérebro', async () => {
    const api = await anthropic();
    await updateModelSettings(f.db, f.orgId, { agentProviderId: api.id });
    process.env.SECRETS_KEY = Buffer.alloc(32, 9).toString('base64');
    const row = await run();
    expect(row).toMatchObject({
      status: 'failed',
      errorCode: 'provider_rejected',
    });
    expect(turns).toEqual([]);
  });

  it('A10: assinatura sem login no computador falha antes de chamar o cérebro', async () => {
    await f.engine.updateAgent(f.orgId, f.yardieId, {
      model: 'claude-opus-5-5',
    });
    const subscription = await createModelProvider(f.db, f.orgId, {
      name: 'Assinatura ChatGPT',
      kind: 'chatgpt_subscription' as never,
      model: 'gpt-5.2',
    });
    await updateModelSettings(f.db, f.orgId, {
      agentProviderId: subscription.id,
    });
    const failed = await run();
    expect(failed).toMatchObject({
      status: 'failed',
      errorCode: 'provider_rejected',
    });
    expect(turns).toEqual([]);

    const [agent] = await f.db
      .select({ machineId: schema.agents.machineId })
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    if (!agent?.machineId) throw new Error('A10: agent has no machine');
    await f.db.insert(schema.modelProviderLogins).values({
      providerId: subscription.id,
      machineId: agent.machineId,
      orgId: f.orgId,
      status: 'connected',
    });
    await run();
    expect(turns[0]?.provider).toEqual({
      id: subscription.id,
      kind: 'chatgpt_subscription',
      model: 'gpt-5.2',
    });
    expect(turns[0]?.agent.model).toBe('gpt-5.2');
  });
});

describe('camada de decisão', () => {
  const ask = {
    state: 's',
    questions: [
      {
        id: 'q',
        kind: 'choice' as const,
        prompt: 'quem?',
        options: ['a', 'b'],
      },
    ],
  };
  const envLayer = createInferenceLayer({
    primary: {
      id: 'do-ambiente',
      infer: async () => ({
        provider: 'do-ambiente',
        answers: [{ id: 'q', choice: 'b', confidence: 1 }],
      }),
    },
  });

  it('A11: env mantém o de antes e rules ignora o ambiente', async () => {
    const env = await resolveInferenceLayer(f.db, f.orgId, envLayer);
    expect((await env!.infer(ask)).provider).toBe('do-ambiente');
    await updateModelSettings(f.db, f.orgId, { decision: { mode: 'rules' } });
    expect(
      await resolveInferenceLayer(f.db, f.orgId, envLayer),
    ).toBeUndefined();
  });

  it('A11: usa o provedor da org; confiança baixa e falha caem nas regras', async () => {
    const jev = await createModelProvider(f.db, f.orgId, {
      name: 'Jev',
      kind: 'jev',
      key: KEY,
    });
    await updateModelSettings(f.db, f.orgId, {
      decision: {
        mode: 'provider',
        providerId: jev.id,
        model: 'jev-x',
        minConfidence: 0.8,
        timeoutMs: 1000,
      },
    });
    let confidence = 0.9;
    let status = 200;
    let model = '';
    const net = {
      fetch: (async (_url: string, init: RequestInit) => {
        model = JSON.parse(String(init.body)).model;
        return new Response(
          JSON.stringify({ answers: { q: { choice: 'b', confidence } } }),
          { status },
        );
      }) as unknown as typeof fetch,
    };
    const infer = async () =>
      (await resolveInferenceLayer(f.db, f.orgId, envLayer, net))!.infer(ask);
    expect(await infer()).toMatchObject({ provider: 'jev', fellBack: [] });
    expect(model).toBe('jev-x');
    confidence = 0.7;
    expect((await infer()).fellBack).toEqual(['q']);
    confidence = 0.9;
    status = 500;
    expect((await infer()).provider).toBe('rules');
    process.env.SECRETS_KEY = Buffer.alloc(32, 9).toString('base64');
    expect(
      await resolveInferenceLayer(f.db, f.orgId, envLayer, net),
    ).toBeUndefined();
  });
});
