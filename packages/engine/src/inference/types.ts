export type InferenceQuestion =
  | { id: string; kind: 'choice'; prompt: string; options: string[] }
  | { id: string; kind: 'binary'; prompt: string }
  | { id: string; kind: 'score'; prompt: string; min?: number; max?: number };

export type InferenceRequest = {
  /** Contexto textual comum a todas as perguntas. */
  state: string;
  questions: InferenceQuestion[];
  timeoutMs?: number | undefined;
};

export type InferenceAnswer = {
  id: string;
  choice?: string;
  /** binary: probabilidade (0..1) de "sim"; score: nota. */
  value?: number;
  probabilities?: Record<string, number>;
  /** 0..1 */
  confidence: number;
};

export type InferenceResult = { provider: string; answers: InferenceAnswer[] };

export interface InferenceProvider {
  readonly id: string;
  infer(req: InferenceRequest): Promise<InferenceResult>;
}

export const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
export const scoreRange = (q: { min?: number; max?: number }) => {
  const min = q.min ?? 0;
  return { min, max: Math.max(min, q.max ?? min + 4) };
};
