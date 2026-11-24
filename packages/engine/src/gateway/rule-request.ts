const positiveRuleRequest =
  /\b(?:remember|save|store|keep)\b[\s\S]{0,64}\b(?:as\s+(?:a\s+)?rule|this\s+as\s+a\s+rule)\b|\b(?:guarde|salve|registre|lembre|guardar|salvar|lembrar|registrar|guarda|salva)\b[\s\S]{0,64}\bcomo\s+regra\b/gi;
const ruleRequestNegation = /\b(?:não|nunca|never|not|do\s+not|don['’]?t)\b/i;
const clausePrefixAt = (text: string, index: number) =>
  text.slice(0, index).split(/[.!?;\n]/u).at(-1) ?? '';

/** Only positive requests from a human message may expose the add_rule tool. */
export function isExplicitRuleRequest(body: string): boolean {
  for (const match of body.matchAll(positiveRuleRequest)) {
    const start = match.index ?? 0;
    const clausePrefix = clausePrefixAt(body, start);
    if (!ruleRequestNegation.test(clausePrefix)) return true;
  }
  return false;
}

export function ruleTextWasRequested(ruleText: string, humanMessage: string) {
  if (!isExplicitRuleRequest(humanMessage)) return false;
  const normalize = (value: string) =>
    value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
  const rule = normalize(ruleText);
  if (Array.from(rule).length < 8) return false;
  const message = normalize(humanMessage);
  let index = message.indexOf(rule);
  while (index >= 0) {
    if (!ruleRequestNegation.test(clausePrefixAt(message, index))) return true;
    index = message.indexOf(rule, index + 1);
  }
  return false;
}
