const positiveRuleRequest =
  /\b(?:remember|save|store|keep)\b[\s\S]{0,64}\b(?:as\s+(?:a\s+)?rule|this\s+as\s+a\s+rule)\b|\b(?:guarde|salve|registre|lembre)\b[\s\S]{0,64}\bcomo\s+regra\b/gi;
const ruleRequestNegation = /\b(?:não|nunca|never|not|do\s+not|don['’]?t)\b/i;

/** Only positive requests from a human message may expose the add_rule tool. */
export function isExplicitRuleRequest(body: string): boolean {
  for (const match of body.matchAll(positiveRuleRequest)) {
    const start = match.index ?? 0;
    const clausePrefix = body
      .slice(Math.max(0, start - 96), start)
      .split(/[.!?;]/u)
      .at(-1) ?? '';
    if (!ruleRequestNegation.test(clausePrefix)) return true;
  }
  return false;
}

export function ruleTextWasRequested(ruleText: string, humanMessage: string) {
  const normalize = (value: string) =>
    value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
  const rule = normalize(ruleText);
  return Boolean(rule) && normalize(humanMessage).includes(rule);
}
