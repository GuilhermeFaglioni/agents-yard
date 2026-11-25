import { ApiError, type ChatApi } from './api';
import { RULE_LIMIT, type RuleDTO } from './types';

type Api = Pick<
  ChatApi,
  'agentRules' | 'createRule' | 'updateRule' | 'deleteRule'
>;

/** Regras falsas (passo 9) para `VITE_FAKE=1` e testes: mesmo contrato das rotas do servidor. */
export function createFakePasso9(): {
  api: Api;
  rules: Map<string, RuleDTO[]>;
} {
  let counter = 9000;
  const day = (d: number) => new Date(Date.UTC(2026, 10, d, 12)).toISOString();
  const rules = new Map<string, RuleDTO[]>([
    [
      'a3',
      [
        {
          id: 'r1',
          agentId: 'a3',
          text: 'Nunca rode `rm -rf` sem eu pedir.',
          authorMemberId: 'm1',
          source: 'approval_denial',
          sourceId: null,
          createdAt: day(20),
          updatedAt: day(20),
        },
        {
          id: 'r2',
          agentId: 'a3',
          text: 'Responda sempre em português.',
          authorMemberId: 'm2',
          source: 'human_message',
          sourceId: null,
          createdAt: day(22),
          updatedAt: day(22),
        },
      ],
    ],
  ]);
  const list = (agentId: string) => rules.get(agentId) ?? [];
  const api: Api = {
    agentRules: async (_o, agentId) => [...list(agentId)],
    createRule: async (_o, agentId, text) => {
      if (list(agentId).length >= RULE_LIMIT)
        throw new ApiError(409, 'rule_limit');
      const rule: RuleDTO = {
        id: `r${++counter}`,
        agentId,
        text,
        authorMemberId: 'm1',
        source: 'human_message',
        sourceId: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      rules.set(agentId, [...list(agentId), rule]);
      return rule;
    },
    updateRule: async (_o, agentId, ruleId, text) => {
      const rule = list(agentId).find((r) => r.id === ruleId);
      if (!rule) throw new ApiError(404, 'not_found');
      rule.text = text;
      return { ...rule };
    },
    deleteRule: async (_o, agentId, ruleId) => {
      rules.set(
        agentId,
        list(agentId).filter((r) => r.id !== ruleId),
      );
    },
  };
  return { api, rules };
}
