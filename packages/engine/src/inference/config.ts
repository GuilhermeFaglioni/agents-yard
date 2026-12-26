import { createJevProvider } from './jev';
import { createInferenceLayer, type InferenceLayer } from './layer';
import {
  createAnthropicComplete,
  createLlmProvider,
  createOpenAiCompatibleComplete,
} from './llm';
import type { InferenceProvider } from './types';

const nonEmpty = (v: string | undefined) =>
  v && v.trim() ? v.trim() : undefined;
const positive = (v: string | undefined) => {
  const n = Number(nonEmpty(v));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export function inferenceLayerFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
): InferenceLayer {
  const model = nonEmpty(env.INFERENCE_MODEL);
  let primary: InferenceProvider | undefined;
  switch (nonEmpty(env.INFERENCE_PROVIDER)) {
    case 'jev': {
      const apiKey = nonEmpty(env.TYPESAFE_API_KEY);
      if (apiKey)
        primary = createJevProvider({
          apiKey,
          fetch: fetchImpl,
          ...(model ? { model } : {}),
        });
      break;
    }
    case 'anthropic': {
      const apiKey = nonEmpty(env.ANTHROPIC_API_KEY);
      if (apiKey) {
        primary = createLlmProvider({
          id: 'anthropic',
          complete: createAnthropicComplete({
            apiKey,
            model,
            fetch: fetchImpl,
          }),
        });
      }
      break;
    }
    case 'openai_compatible': {
      const baseUrl = nonEmpty(env.INFERENCE_BASE_URL);
      if (baseUrl) {
        primary = createLlmProvider({
          id: 'openai_compatible',
          complete: createOpenAiCompatibleComplete({
            baseUrl,
            apiKey: nonEmpty(env.INFERENCE_API_KEY),
            model,
            fetch: fetchImpl,
          }),
        });
      }
      break;
    }
  }
  const minConfidence = Number(nonEmpty(env.INFERENCE_MIN_CONFIDENCE));
  return createInferenceLayer({
    primary,
    ...(Number.isFinite(minConfidence) && nonEmpty(env.INFERENCE_MIN_CONFIDENCE)
      ? { minConfidence }
      : {}),
    timeoutMs: positive(env.INFERENCE_TIMEOUT_MS),
    onError: (error) =>
      console.warn('decision provider failed; using rules', {
        reason: error instanceof Error ? error.message : 'unknown',
      }),
  });
}
