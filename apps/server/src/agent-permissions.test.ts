import { expect, it } from 'bun:test';
import { canManageAgent } from './agent-permissions';

// Passo 11 · fatia 3 · A2 (R2): owner da org ou dono do agente gerenciam o agente; o resto não.
const orgOwner = { id: 'mo', orgId: 'o1', role: 'owner' };
const memberDono = { id: 'md', orgId: 'o1', role: 'member' };
const memberOutro = { id: 'mx', orgId: 'o1', role: 'member' };
const agentDoDono = { orgId: 'o1', ownerMemberId: 'md' };
const agentSemDono = { orgId: 'o1', ownerMemberId: null };

it('A2: owner da org gerencia qualquer agente da org, com ou sem dono', () => {
  expect(canManageAgent(orgOwner, 'o1', agentDoDono)).toBe(true);
  expect(canManageAgent(orgOwner, 'o1', agentSemDono)).toBe(true);
});

it('A2: membro comum gerencia só o agente de que é dono', () => {
  expect(canManageAgent(memberDono, 'o1', agentDoDono)).toBe(true);
  expect(canManageAgent(memberOutro, 'o1', agentDoDono)).toBe(false);
});

it('A2: membro comum não gerencia agente sem dono, nem agente de outra org', () => {
  expect(canManageAgent(memberDono, 'o1', agentSemDono)).toBe(false);
  expect(
    canManageAgent(memberDono, 'o1', { orgId: 'o2', ownerMemberId: 'md' }),
  ).toBe(false);
  expect(
    canManageAgent(orgOwner, 'o1', { orgId: 'o2', ownerMemberId: null }),
  ).toBe(false);
});
