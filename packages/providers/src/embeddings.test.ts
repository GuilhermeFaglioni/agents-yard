import { describe, expect, it } from 'bun:test';
import {
  createHashEmbedder,
  createOpenAICompatibleEmbedder,
  EMBEDDING_DIMENSIONS,
  embedderFromEnv,
} from './embeddings';

const norm = (vector: number[]) =>
  Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
const cosine = (a: number[], b: number[]) =>
  a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);

describe('embedder local', () => {
  it('A2: devolve 256 números com norma 1 e é determinístico', async () => {
    const embedder = createHashEmbedder();
    expect(embedder.dimensions).toBe(EMBEDDING_DIMENSIONS);
    expect(embedder.local).toBe(true);
    expect(embedder.id).toBe('hash-ngram-v1:256');
    const [first, again] = await embedder.embed([
      'O deploy do servidor falhou',
      'O deploy do servidor falhou',
    ]);
    expect(first).toHaveLength(256);
    expect(norm(first ?? [])).toBeCloseTo(1, 6);
    expect(again).toEqual(first);
  });

  it('A2: acento e caixa não mudam o vetor; texto só com emoji não vira zero', async () => {
    const embedder = createHashEmbedder();
    const [accent, plain, emoji] = await embedder.embed([
      'Ação de Migração',
      'acao de migracao',
      '👍🎉',
    ]);
    expect(accent).toEqual(plain);
    expect(norm(emoji ?? [])).toBeCloseTo(1, 6);
  });

  it('A2: textos parecidos ficam mais perto que textos sem relação', async () => {
    const embedder = createHashEmbedder();
    const [query, related, unrelated] = await embedder.embed([
      'falha no deploy do servidor',
      'O deploy do servidor de produção falhou ontem',
      'Receita de bolo de cenoura com cobertura',
    ]);
    expect(cosine(query ?? [], related ?? [])).toBeGreaterThan(
      cosine(query ?? [], unrelated ?? []) + 0.2,
    );
  });
});

describe('embedder compatível com OpenAI', () => {
  it('A3: sem EMBEDDINGS_URL usa o embedder local', () => {
    expect(embedderFromEnv({}).id).toBe('hash-ngram-v1:256');
    expect(
      embedderFromEnv({ EMBEDDINGS_MODEL: 'nomic-embed-text' }).local,
    ).toBe(true);
  });

  it('A3: chama POST {url}/embeddings com model, input, dimensions e chave; trunca e renormaliza', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const long = [3, 4, ...Array(510).fill(0)];
      return new Response(
        JSON.stringify({ data: [{ index: 0, embedding: long }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;
    const embedder = embedderFromEnv(
      {
        EMBEDDINGS_URL: 'http://localhost:11434/v1/',
        EMBEDDINGS_MODEL: 'nomic-embed-text',
        EMBEDDINGS_API_KEY: 'segredo',
      },
      fetchFake,
    );
    expect(embedder.id).toBe('openai:nomic-embed-text:256');
    expect(embedder.local).toBe(false);
    const [vector] = await embedder.embed(['olá']);
    expect(calls[0]?.url).toBe('http://localhost:11434/v1/embeddings');
    expect(calls[0]?.init.method).toBe('POST');
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe(
      'Bearer segredo',
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      model: 'nomic-embed-text',
      input: ['olá'],
      dimensions: 256,
    });
    expect(vector).toHaveLength(256);
    expect(vector?.[0]).toBeCloseTo(0.6, 6);
    expect(vector?.[1]).toBeCloseTo(0.8, 6);
  });

  it('A3: vetor menor que 256 ou resposta de erro falham', async () => {
    const short = createOpenAICompatibleEmbedder({
      url: 'http://ollama:11434/v1',
      model: 'mini',
      fetch: (async () =>
        new Response(
          JSON.stringify({ data: [{ index: 0, embedding: [1, 2, 3] }] }),
        )) as unknown as typeof fetch,
    });
    await expect(short.embed(['a'])).rejects.toThrow('embedding_dimensions');
    const down = createOpenAICompatibleEmbedder({
      url: 'http://ollama:11434/v1',
      model: 'mini',
      fetch: (async () =>
        new Response('boom', { status: 500 })) as unknown as typeof fetch,
    });
    await expect(down.embed(['a'])).rejects.toThrow('embedding_http_500');
  });
});
