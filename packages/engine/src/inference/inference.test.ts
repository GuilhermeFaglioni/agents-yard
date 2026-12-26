import { describe, expect, test } from 'bun:test';
import { inferenceLayerFromEnv } from './config';
import { createJevProvider } from './jev';
import { createInferenceLayer } from './layer';
import { createLlmProvider } from './llm';
import { createRulesProvider } from './rules';
import type { InferenceProvider, InferenceRequest } from './types';

const req: InferenceRequest = {
  state: 'ctx',
  questions: [
    { id: 'next', kind: 'choice', prompt: 'quem?', options: ['a', 'b'] },
    { id: 'done', kind: 'binary', prompt: 'acabou?' },
    { id: 'sc', kind: 'score', prompt: 'nota', min: 0, max: 2 },
  ],
};

function fakeFetch(
  body: unknown,
  calls: { url: string; init: RequestInit }[] = [],
) {
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
  return f;
}

describe('rules', () => {
  test('defaults', async () => {
    const r = await createRulesProvider().infer(req);
    expect(r.provider).toBe('rules');
    expect(r.answers).toEqual([
      { id: 'next', choice: 'a', confidence: 1 },
      { id: 'done', value: 0, confidence: 1 },
      { id: 'sc', value: 0, confidence: 1 },
    ]);
  });
});

describe('jev', () => {
  test('escolha fora das opções enviadas é descartada', async () => {
    const p = createJevProvider({
      apiKey: 'k',
      fetch: fakeFetch(
        { answers: { next: { choice: 'texto do provedor', confidence: 1 } } },
        [],
      ),
    });
    const { answers } = await p.infer(req);
    expect(answers.find((a) => a.id === 'next')).toBeUndefined();
  });
  test('request shape and mapping', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const p = createJevProvider({
      apiKey: 'k',
      fetch: fakeFetch(
        {
          answers: {
            next: {
              type: 'choice',
              choice: 'b',
              confidence: 0.9,
              probabilities: { a: 0.1, b: 0.9 },
            },
            done: { type: 'noul', noul: 0.8 },
            sc: { type: 'score', score: 1.5, confidence: 0.7 },
          },
        },
        calls,
      ),
    });
    const r = await p.infer(req);
    expect(calls[0]!.url).toBe('https://api.typesafe.ai/v1/systemone');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer k');
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.model).toBe('jev-latest');
    expect(body.state).toBe('ctx');
    expect(body.questions.next).toEqual({
      type: 'choice',
      instructions: 'quem?',
      criteria: { a: 'a', b: 'b' },
    });
    expect(body.questions.done.type).toBe('noul');
    expect(body.questions.sc.criteria).toHaveLength(3);
    expect(r.provider).toBe('jev');
    expect(r.answers[0]).toEqual({
      id: 'next',
      choice: 'b',
      confidence: 0.9,
      probabilities: { a: 0.1, b: 0.9 },
    });
    expect(r.answers[1]!.value).toBe(0.8);
    expect(r.answers[1]!.confidence).toBeCloseTo(0.8);
    expect(r.answers[2]!.value).toBe(1.5);
  });
  test('http error throws', async () => {
    const f = (async () =>
      new Response('no', { status: 401 })) as unknown as typeof fetch;
    await expect(
      createJevProvider({ apiKey: 'k', fetch: f }).infer(req),
    ).rejects.toThrow();
  });
});

describe('llm', () => {
  test('parses JSON amid junk, drops invalid choice', async () => {
    const p = createLlmProvider({
      id: 'x',
      complete: async () =>
        'Claro! ```json\n{"answers":[{"id":"next","choice":"zzz","confidence":0.9},{"id":"done","value":1.7,"confidence":2}]}\n``` ok',
    });
    const r = await p.infer(req);
    expect(r.answers.map((a) => a.id)).toEqual(['done']);
    expect(r.answers[0]).toMatchObject({ value: 1, confidence: 1 });
  });
  test('valid choice kept', async () => {
    const p = createLlmProvider({
      id: 'x',
      complete: async () =>
        '{"answers":[{"id":"next","choice":"b","confidence":0.8}]}',
    });
    expect((await p.infer(req)).answers[0]).toMatchObject({
      choice: 'b',
      confidence: 0.8,
    });
  });
});

const fixed = (
  id: string,
  answers: InferenceProvider['infer'],
): InferenceProvider => ({
  id,
  infer: answers,
});

describe('layer', () => {
  test('no primary -> rules', async () => {
    const r = await createInferenceLayer({}).infer(req);
    expect(r.provider).toBe('rules');
    expect(r.fellBack).toEqual([]);
  });
  test('throw -> fallback all', async () => {
    const l = createInferenceLayer({
      primary: fixed('jev', async () => {
        throw new Error('x');
      }),
    });
    const r = await l.infer(req);
    expect(r.provider).toBe('rules');
    expect(r.fellBack).toEqual(['next', 'done', 'sc']);
  });
  test('timeout -> fallback', async () => {
    const l = createInferenceLayer({
      timeoutMs: 20,
      primary: fixed('jev', () => new Promise(() => {})),
    });
    expect((await l.infer(req)).provider).toBe('rules');
  });
  test('low confidence global and per-id, label', async () => {
    const primary = fixed('jev', async () => ({
      provider: 'jev',
      answers: [
        { id: 'next', choice: 'b', confidence: 0.5 },
        { id: 'done', value: 1, confidence: 0.7 },
        { id: 'sc', value: 2, confidence: 0.9 },
      ],
    }));
    const r = await createInferenceLayer({
      primary,
      minConfidenceById: { sc: 0.95 },
    }).infer(req);
    expect(r.fellBack).toEqual(['next', 'sc']);
    expect(r.provider).toBe('jev+rules');
    expect(r.answers[0]!.choice).toBe('a');
    expect(r.answers[1]!.value).toBe(1);
  });
  test('invalid choice and missing answers fall back; all ok -> jev', async () => {
    const bad = fixed('jev', async () => ({
      provider: 'jev',
      answers: [{ id: 'next', choice: 'q', confidence: 1 }],
    }));
    const r = await createInferenceLayer({ primary: bad }).infer(req);
    expect(r.fellBack).toEqual(['next', 'done', 'sc']);
    const ok = fixed('jev', async () => ({
      provider: 'jev',
      answers: [
        { id: 'next', choice: 'b', confidence: 1 },
        { id: 'done', value: 1, confidence: 1 },
        { id: 'sc', value: 1, confidence: 1 },
      ],
    }));
    expect(
      (await createInferenceLayer({ primary: ok }).infer(req)).provider,
    ).toBe('jev');
  });
});

describe('env', () => {
  const body = {
    answers: { next: { type: 'choice', choice: 'b', confidence: 0.9 } },
  };
  test('jev with key uses jev; without key rules', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const l = inferenceLayerFromEnv(
      { INFERENCE_PROVIDER: 'jev', TYPESAFE_API_KEY: 'k' },
      fakeFetch(body, calls),
    );
    const r = await l.infer({ state: 's', questions: [req.questions[0]!] });
    expect(r.provider).toBe('jev');
    expect(calls).toHaveLength(1);
    const none = inferenceLayerFromEnv({ INFERENCE_PROVIDER: 'jev' });
    expect((await none.infer(req)).provider).toBe('rules');
  });
  test('unset -> rules; anthropic needs key; openai_compatible needs base url', async () => {
    expect((await inferenceLayerFromEnv({}).infer(req)).provider).toBe('rules');
    expect(
      (
        await inferenceLayerFromEnv({ INFERENCE_PROVIDER: 'anthropic' }).infer(
          req,
        )
      ).provider,
    ).toBe('rules');
    expect(
      (
        await inferenceLayerFromEnv({
          INFERENCE_PROVIDER: 'openai_compatible',
        }).infer(req)
      ).provider,
    ).toBe('rules');
  });
  test('anthropic via fake fetch', async () => {
    const f = fakeFetch({
      content: [
        {
          type: 'text',
          text: '{"answers":[{"id":"next","choice":"b","confidence":0.9}]}',
        },
      ],
    });
    const l = inferenceLayerFromEnv(
      { INFERENCE_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' },
      f,
    );
    const r = await l.infer({ state: 's', questions: [req.questions[0]!] });
    expect(r.provider).toBe('anthropic');
  });
  test('openai-compatible via fake fetch', async () => {
    const f = fakeFetch({
      choices: [
        {
          message: {
            content:
              '{"answers":[{"id":"next","choice":"b","confidence":0.9}]}',
          },
        },
      ],
    });
    const l = inferenceLayerFromEnv(
      {
        INFERENCE_PROVIDER: 'openai_compatible',
        INFERENCE_BASE_URL: 'http://x/v1',
      },
      f,
    );
    const r = await l.infer({ state: 's', questions: [req.questions[0]!] });
    expect(r.provider).toBe('openai_compatible');
  });
});
