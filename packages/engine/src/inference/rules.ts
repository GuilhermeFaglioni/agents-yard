import {
  type InferenceProvider,
  type InferenceQuestion,
  scoreRange,
} from './types';

export type RulesFallbacks = {
  choice?: (q: Extract<InferenceQuestion, { kind: 'choice' }>) => string;
};

export function createRulesProvider(
  fallbacks: RulesFallbacks = {},
): InferenceProvider {
  return {
    id: 'rules',
    async infer(req) {
      return {
        provider: 'rules',
        answers: req.questions.map((q) => {
          if (q.kind === 'choice') {
            return {
              id: q.id,
              choice: fallbacks.choice?.(q) ?? q.options[0] ?? '',
              confidence: 1,
            };
          }
          if (q.kind === 'binary') return { id: q.id, value: 0, confidence: 1 };
          return { id: q.id, value: scoreRange(q).min, confidence: 1 };
        }),
      };
    },
  };
}
