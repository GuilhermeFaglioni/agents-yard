/**
 * Embeddings da busca semântica (docs/specs/passo-12/15-busca-semantica.md).
 * Padrão: hashing local de palavras e trigramas, sem rede. Opcional: endpoint compatível com OpenAI.
 */

/** Dimensão fixa dos vetores (coluna `vector(256)` da migração 0046). */
export const EMBEDDING_DIMENSIONS = 256;

export interface Embedder {
  /** Identifica modelo e dimensão; a busca só compara vetores do mesmo id. */
  readonly id: string;
  readonly dimensions: number;
  /** `true` quando roda no processo, sem rede (barato o bastante para sincronizar antes de cada busca). */
  readonly local: boolean;
  embed(texts: string[]): Promise<number[][]>;
}

const STOPWORDS = new Set(
  // PT-BR
  (
    'de da do das dos em no na nos nas um uma uns umas os as ou que com para por pelo pela pelos pelas ' +
    'se ao aos mais mas como foi ser esta este estes estas isso isto essa esse nao sim ja muito tem sua seu ' +
    'suas seus meu minha eu ele ela eles elas voce voces aqui ali la entao quando onde ' +
    // EN-US
    'the an and or of to in on at for with is are was were be been it its this that these those by from ' +
    'as but not do does did has have had you he she we they my your our their there here then when where'
  ).split(' '),
);

/** Minúsculas, sem acento e só letras/dígitos separados por espaço. */
export function normalizeForEmbedding(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function fnv1a(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function l2normalize(vector: number[]): number[] {
  const length = Math.sqrt(
    vector.reduce((sum, value) => sum + value * value, 0),
  );
  if (length === 0) throw new Error('embedding_zero_vector');
  return vector.map((value) => value / length);
}

function hashEmbed(text: string, dimensions: number): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  const add = (feature: string, weight: number) => {
    const hash = fnv1a(feature);
    const sign = hash & 0x80000000 ? -1 : 1;
    vector[hash % dimensions] =
      (vector[hash % dimensions] ?? 0) + sign * weight;
  };
  const tokens = normalizeForEmbedding(text)
    .split(' ')
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  for (const token of tokens) {
    add(`w:${token}`, 1);
    const padded = `#${token}#`;
    const trigrams: string[] = [];
    for (let i = 0; i + 3 <= padded.length; i++)
      trigrams.push(padded.slice(i, i + 3));
    const weight = 1 / Math.sqrt(trigrams.length);
    for (const trigram of trigrams) add(`t:${trigram}`, weight);
  }
  // Texto sem palavras (só emoji ou pontuação) usa o próprio texto, para o vetor nunca ser zero.
  if (tokens.length === 0) add(`raw:${text.trim() || text}`, 1);
  if (vector.every((value) => value === 0)) add('raw:empty', 1);
  return l2normalize(vector);
}

/** Embedder local, determinístico e lexical-difuso (palavras + trigramas, sem acento). */
export function createHashEmbedder(
  dimensions = EMBEDDING_DIMENSIONS,
): Embedder {
  return {
    id: `hash-ngram-v1:${dimensions}`,
    dimensions,
    local: true,
    async embed(texts) {
      return texts.map((text) => hashEmbed(text, dimensions));
    },
  };
}

/** Embedder por HTTP no formato `POST /embeddings` da OpenAI (Ollama, vLLM, provedor pago). */
export function createOpenAICompatibleEmbedder(options: {
  url: string;
  model: string;
  apiKey?: string | undefined;
  dimensions?: number;
  batchSize?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
}): Embedder {
  const dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
  const endpoint = `${options.url.replace(/\/+$/, '')}/embeddings`;
  const doFetch = options.fetch ?? fetch;
  const batchSize = options.batchSize ?? 64;
  async function embedBatch(input: string[]): Promise<number[][]> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
    const response = await doFetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: options.model, input, dimensions }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
    });
    if (!response.ok) throw new Error(`embedding_http_${response.status}`);
    const payload = (await response.json()) as {
      data?: { index?: number; embedding?: unknown }[];
    };
    const rows = [...(payload.data ?? [])].sort(
      (a, b) => (a.index ?? 0) - (b.index ?? 0),
    );
    if (rows.length !== input.length)
      throw new Error('embedding_count_mismatch');
    return rows.map(({ embedding }) => {
      if (
        !Array.isArray(embedding) ||
        !embedding.every(
          (value) => typeof value === 'number' && Number.isFinite(value),
        )
      )
        throw new Error('embedding_invalid');
      if (embedding.length < dimensions)
        throw new Error('embedding_dimensions');
      // Modelos Matryoshka aceitam truncar e renormalizar.
      return l2normalize((embedding as number[]).slice(0, dimensions));
    });
  }
  return {
    id: `openai:${options.model}:${dimensions}`,
    dimensions,
    local: false,
    async embed(texts) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += batchSize)
        out.push(...(await embedBatch(texts.slice(i, i + batchSize))));
      return out;
    },
  };
}

/** Escolhe o embedder pelo ambiente: HTTP só com `EMBEDDINGS_URL` e `EMBEDDINGS_MODEL`. */
export function embedderFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
): Embedder {
  const url = env.EMBEDDINGS_URL?.trim();
  const model = env.EMBEDDINGS_MODEL?.trim();
  if (!url || !model) return createHashEmbedder();
  return createOpenAICompatibleEmbedder({
    url,
    model,
    apiKey: env.EMBEDDINGS_API_KEY?.trim() || undefined,
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
}
