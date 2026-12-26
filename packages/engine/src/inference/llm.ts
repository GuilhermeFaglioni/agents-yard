import {
  clamp,
  type InferenceAnswer,
  InferenceHttpError,
  type InferenceProvider,
  type InferenceQuestion,
  InvalidResponseError,
  scoreRange,
} from './types';

export type Complete = (
  prompt: string,
  opts: { timeoutMs?: number | undefined },
) => Promise<string>;

function describe(q: InferenceQuestion): string {
  if (q.kind === 'choice') {
    return `- id "${q.id}" (choice): ${q.prompt} Opções: ${q.options.map((o) => JSON.stringify(o)).join(', ')}. Responda com "choice" (uma opção exata) e "probabilities".`;
  }
  if (q.kind === 'binary') {
    return `- id "${q.id}" (binary): ${q.prompt} Responda com "value" = probabilidade de sim, de 0 a 1.`;
  }
  const { min, max } = scoreRange(q);
  return `- id "${q.id}" (score): ${q.prompt} Responda com "value" entre ${min} e ${max}.`;
}

export function buildPrompt(
  state: string,
  questions: InferenceQuestion[],
): string {
  return [
    'Você responde perguntas estruturadas sobre o contexto abaixo. Responda SOMENTE com um objeto JSON, sem texto extra, neste formato:',
    '{"answers":[{"id":"...","choice":"...","value":0.0,"probabilities":{"opção":0.0},"confidence":0.0}]}',
    'Use "choice" para perguntas choice e "value" para binary/score. "confidence" é de 0 a 1 e é obrigatório.',
    '',
    'Contexto:',
    state,
    '',
    'Perguntas:',
    ...questions.map(describe),
  ].join('\n');
}

function firstJsonObject(text: string): unknown {
  for (
    let start = text.indexOf('{');
    start !== -1;
    start = text.indexOf('{', start + 1)
  ) {
    let depth = 0;
    let inStr = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i]!;
      if (inStr) {
        if (c === '\\') i++;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  return null;
}

export function createLlmProvider(opts: {
  id: string;
  complete: Complete;
}): InferenceProvider {
  return {
    id: opts.id,
    async infer(req) {
      const text = await opts.complete(buildPrompt(req.state, req.questions), {
        timeoutMs: req.timeoutMs,
      });
      const parsed = firstJsonObject(text) as { answers?: unknown } | null;
      const raw = Array.isArray(parsed?.answers)
        ? (parsed.answers as Record<string, unknown>[])
        : [];
      const answers: InferenceAnswer[] = [];
      for (const q of req.questions) {
        const a = raw.find((r) => r && r.id === q.id);
        if (!a) continue;
        const confidence = clamp(Number(a.confidence), 0, 1);
        if (!Number.isFinite(confidence)) continue;
        const probabilities =
          a.probabilities && typeof a.probabilities === 'object'
            ? (a.probabilities as Record<string, number>)
            : undefined;
        if (q.kind === 'choice') {
          if (typeof a.choice !== 'string' || !q.options.includes(a.choice))
            continue;
          answers.push({
            id: q.id,
            choice: a.choice,
            ...(probabilities ? { probabilities } : {}),
            confidence,
          });
          continue;
        }
        const v = Number(a.value);
        if (a.value === undefined || a.value === null || !Number.isFinite(v))
          continue;
        const range = q.kind === 'binary' ? { min: 0, max: 1 } : scoreRange(q);
        answers.push({
          id: q.id,
          value: clamp(v, range.min, range.max),
          confidence,
        });
      }
      return { provider: opts.id, answers };
    },
  };
}

async function postJson(
  doFetch: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs?: number,
): Promise<Record<string, any>> {
  const res = await doFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  if (!res.ok) throw await InferenceHttpError.from('llm', res);
  return res.json();
}

export function createAnthropicComplete(opts: {
  apiKey: string;
  /** Endereço compatível (sem `/v1`): usa `Authorization: Bearer`, como o Claude Code faz. */
  baseUrl?: string | undefined;
  model?: string | undefined;
  fetch?: typeof fetch | undefined;
}): Complete {
  return async (prompt, { timeoutMs }) => {
    const json = await postJson(
      opts.fetch ?? fetch,
      `${opts.baseUrl ?? 'https://api.anthropic.com'}/v1/messages`,
      {
        'anthropic-version': '2023-06-01',
        ...(!opts.baseUrl
          ? { 'x-api-key': opts.apiKey }
          : opts.apiKey
            ? { Authorization: `Bearer ${opts.apiKey}` }
            : {}),
      },
      {
        model: opts.model ?? 'claude-haiku-5-5',
        max_tokens: 1024,
        messages: [{ role: 'user', content: prompt }],
      },
      timeoutMs,
    );
    if (!Array.isArray(json.content)) throw new InvalidResponseError();
    return json.content
      .map((b: { text?: string }) => b.text ?? '')
      .join('');
  };
}

export function createOpenAiCompatibleComplete(opts: {
  apiKey?: string | undefined;
  baseUrl: string;
  model?: string | undefined;
  fetch?: typeof fetch | undefined;
}): Complete {
  return async (prompt, { timeoutMs }) => {
    const json = await postJson(
      opts.fetch ?? fetch,
      `${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`,
      opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {},
      {
        model: opts.model,
        temperature: 0,
        messages: [{ role: 'user', content: prompt }],
      },
      timeoutMs,
    );
    if (!Array.isArray(json.choices)) throw new InvalidResponseError();
    return json.choices[0]?.message?.content ?? '';
  };
}
