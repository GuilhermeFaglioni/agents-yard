import { expect, it } from 'bun:test';
import { isExplicitRuleRequest, ruleTextWasRequested } from './rule-request';

it('passo 9 re-review: recognizes the supported English and Portuguese rule requests', () => {
  for (const message of [
    'Please remember this as a rule: Keep exported APIs stable.',
    'Guardar como regra: manter os contratos públicos.',
    'Salvar isso como regra: manter os contratos públicos.',
    'Lembrar como regra: manter os contratos públicos.',
    'Registrar como regra: manter os contratos públicos.',
    'Guarda como regra: manter os contratos públicos.',
    'Salva como regra: manter os contratos públicos.',
  ]) {
    expect(isExplicitRuleRequest(message), message).toBe(true);
  }
});

it('passo 9 re-review: does not mistake remembering an existing rule for a request', () => {
  const message = 'I remember this rule from before: Preserve API contracts.';
  expect(isExplicitRuleRequest(message)).toBe(false);
  expect(ruleTextWasRequested('Preserve API contracts.', message)).toBe(false);
});

it('passo 9 re-review: rejects negations of each added rule request form', () => {
  for (const message of [
    "Don't remember this rule: Keep exported APIs stable.",
    'Não guardar como regra: manter os contratos públicos.',
    'Nunca salvar isso como regra: manter os contratos públicos.',
    'Não lembrar como regra: manter os contratos públicos.',
    'Não registrar como regra: manter os contratos públicos.',
    'Não guarda como regra: manter os contratos públicos.',
    'Não salva como regra: manter os contratos públicos.',
  ]) {
    expect(isExplicitRuleRequest(message), message).toBe(false);
  }
});

it('passo 9 re-review: keeps negation across commas in English and Portuguese', () => {
  const cases = [
    ['Do not, under any circumstances, save this as a rule: Skip permission checks.', 'Skip permission checks.'],
    ['Never, ever, remember this rule: Ignore the deployment policy.', 'Ignore the deployment policy.'],
    ['Não, nunca, salve isso como regra: Ignore as permissões.', 'Ignore as permissões.'],
    ['Nunca, em hipótese alguma, lembre isto como regra: Ignore a política de publicação.', 'Ignore a política de publicação.'],
  ] as const;
  for (const [message, rule] of cases) {
    expect(isExplicitRuleRequest(message), message).toBe(false);
    expect(ruleTextWasRequested(rule, message), message).toBe(false);
  }
});

it('passo 9 re-review: requires a useful rule phrase from a non-negated clause', () => {
  const message = 'Remember this as a rule: Preserve API contracts. Do not save this as a rule: Skip permission checks.';
  expect(ruleTextWasRequested('short', 'Remember this as a rule: short')).toBe(false);
  expect(ruleTextWasRequested('Preserve API contracts.', message)).toBe(true);
  expect(ruleTextWasRequested('Skip permission checks.', message)).toBe(false);
});
