import { createRulesProvider } from './rules';
import type {
  InferenceAnswer,
  InferenceProvider,
  InferenceQuestion,
  InferenceRequest,
  InferenceResult,
} from './types';

export type InferenceLayerOptions = {
  primary?: InferenceProvider | undefined;
  fallback?: InferenceProvider;
  minConfidence?: number;
  minConfidenceById?: Record<string, number>;
  timeoutMs?: number | undefined;
  /** Falha do primário (a resposta vem das regras). */
  onError?: ((error: unknown) => void) | undefined;
};

export type LayerResult = InferenceResult & { fellBack: string[] };

function valid(
  q: InferenceQuestion,
  a: InferenceAnswer | undefined,
): a is InferenceAnswer {
  if (!a || !Number.isFinite(a.confidence)) return false;
  if (q.kind === 'choice')
    return typeof a.choice === 'string' && q.options.includes(a.choice);
  return typeof a.value === 'number' && Number.isFinite(a.value);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('inference timeout')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export function createInferenceLayer(opts: InferenceLayerOptions = {}) {
  const fallback = opts.fallback ?? createRulesProvider();
  const minConfidence = opts.minConfidence ?? 0.6;
  const timeoutMs = opts.timeoutMs ?? 4000;
  return {
    /** Id do provedor principal; `null` = só regras. */
    primaryId: opts.primary?.id ?? null,
    async infer(req: InferenceRequest): Promise<LayerResult> {
      const fb = await fallback.infer(req);
      const fbById = new Map(fb.answers.map((a) => [a.id, a]));
      const allFallback = (): LayerResult => ({
        provider: fallback.id,
        answers: req.questions.flatMap((q) => fbById.get(q.id) ?? []),
        fellBack: req.questions.map((q) => q.id),
      });
      if (!opts.primary) return { ...allFallback(), fellBack: [] };
      let primary: InferenceResult;
      try {
        primary = await withTimeout(
          opts.primary.infer({ ...req, timeoutMs: req.timeoutMs ?? timeoutMs }),
          req.timeoutMs ?? timeoutMs,
        );
      } catch (error) {
        opts.onError?.(error);
        return allFallback();
      }
      const byId = new Map(primary.answers.map((a) => [a.id, a]));
      const fellBack: string[] = [];
      const answers: InferenceAnswer[] = [];
      for (const q of req.questions) {
        const a = byId.get(q.id);
        const threshold = opts.minConfidenceById?.[q.id] ?? minConfidence;
        if (valid(q, a) && a.confidence >= threshold) {
          answers.push(a);
        } else {
          fellBack.push(q.id);
          const f = fbById.get(q.id);
          if (f) answers.push(f);
        }
      }
      const provider =
        fellBack.length === 0
          ? opts.primary.id
          : fellBack.length === req.questions.length
            ? fallback.id
            : `${opts.primary.id}+${fallback.id}`;
      return { provider, answers, fellBack };
    },
  };
}

export type InferenceLayer = ReturnType<typeof createInferenceLayer>;
