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

/** Resposta de erro do provedor; `detail` é o texto dele e pode citar a chave: remova antes de mostrar. */
export class InferenceHttpError extends Error {
  constructor(
    prefix: string,
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${prefix} http ${status}`);
  }
  static async from(prefix: string, res: Response) {
    const text = (await res.text().catch(() => '')).slice(0, 4000);
    let detail = '';
    try {
      const body = JSON.parse(text) as Record<string, unknown>;
      const error = body.error as { message?: unknown } | string | undefined;
      const found =
        typeof error === 'string'
          ? error
          : (error?.message ?? body.message ?? body.detail);
      if (typeof found === 'string') detail = found;
    } catch {}
    return new InferenceHttpError(prefix, res.status, detail);
  }
}
/** Respondeu 200, mas não no formato esperado (em geral, endereço errado). */
export class InvalidResponseError extends Error {}

export const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
export const scoreRange = (q: { min?: number; max?: number }) => {
  const min = q.min ?? 0;
  return { min, max: Math.max(min, q.max ?? min + 4) };
};
