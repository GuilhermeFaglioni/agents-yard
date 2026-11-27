import { RULE_TEXT_MAX } from '../chat/types';

/** O servidor guarda o texto aparado e conta pontos de código (R10). */
export const ruleLength = (text: string): number =>
  Array.from(text.trim()).length;

export type RuleProblem = 'empty' | 'over' | 'control' | null;

/** Mesmas regras do servidor: 1–500 pontos de código, sem caracteres Unicode `Cc`/`Cf`. */
export function ruleProblem(text: string): RuleProblem {
  const trimmed = text.trim();
  if (!trimmed) return 'empty';
  if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) return 'control';
  if (Array.from(trimmed).length > RULE_TEXT_MAX) return 'over';
  return null;
}

/** Sugestão de regra a partir de um texto livre: uma linha, espaços colapsados, até 500 caracteres. */
export function oneLine(text: string, max = RULE_TEXT_MAX): string {
  return Array.from(
    text
      .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    .slice(0, max)
    .join('');
}
