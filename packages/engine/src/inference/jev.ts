import {
  clamp,
  type InferenceAnswer,
  InferenceHttpError,
  type InferenceProvider,
  type InferenceQuestion,
  scoreRange,
} from './types';

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

function toJevQuestion(q: InferenceQuestion) {
  if (q.kind === 'choice') {
    return {
      type: 'choice',
      instructions: q.prompt,
      criteria: Object.fromEntries(q.options.map((o) => [o, o])),
    };
  }
  if (q.kind === 'binary') return { type: 'noul', instructions: q.prompt };
  const { min, max } = scoreRange(q);
  const levels = Math.min(10, max - min + 1);
  return {
    type: 'score',
    instructions: q.prompt,
    criteria: Array.from({ length: levels }, (_, i) => String(min + i)),
  };
}

function fromJev(q: InferenceQuestion, raw: unknown): InferenceAnswer | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  const probabilities =
    a.probabilities && typeof a.probabilities === 'object'
      ? (a.probabilities as Record<string, number>)
      : undefined;
  if (q.kind === 'choice') {
    if (typeof a.choice !== 'string' || !q.options.includes(a.choice))
      return null;
    return {
      id: q.id,
      choice: a.choice,
      ...(probabilities ? { probabilities } : {}),
      confidence: clamp(num(a.confidence) ?? 0, 0, 1),
    };
  }
  if (q.kind === 'binary') {
    const p = num(a.noul);
    if (p === undefined) return null;
    const value = clamp(p, 0, 1);
    return { id: q.id, value, confidence: Math.max(value, 1 - value) };
  }
  const s = num(a.score);
  if (s === undefined) return null;
  return {
    id: q.id,
    value: scoreRange(q).min + s,
    ...(probabilities ? { probabilities } : {}),
    confidence: clamp(num(a.confidence) ?? 0, 0, 1),
  };
}

export function createJevProvider(opts: {
  apiKey: string;
  fetch?: typeof fetch | undefined;
  baseUrl?: string;
  model?: string | undefined;
}): InferenceProvider {
  const doFetch = opts.fetch ?? fetch;
  const baseUrl = (opts.baseUrl ?? 'https://api.typesafe.ai').replace(
    /\/+$/,
    '',
  );
  return {
    id: 'jev',
    async infer(req) {
      const res = await doFetch(`${baseUrl}/v1/systemone`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: opts.model ?? 'jev-latest',
          state: req.state,
          questions: Object.fromEntries(
            req.questions.map((q) => [q.id, toJevQuestion(q)]),
          ),
        }),
        ...(req.timeoutMs
          ? { signal: AbortSignal.timeout(req.timeoutMs) }
          : {}),
      });
      if (!res.ok) throw await InferenceHttpError.from('jev', res);
      const json = (await res.json()) as { answers?: Record<string, unknown> };
      const answers: InferenceAnswer[] = [];
      for (const q of req.questions) {
        const a = fromJev(q, json.answers?.[q.id]);
        if (a) answers.push(a);
      }
      return { provider: 'jev', answers };
    },
  };
}
