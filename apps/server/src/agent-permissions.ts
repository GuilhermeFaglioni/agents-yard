/**
 * Quem pode configurar um agente (editar, objetivos, regras, memória, desativar).
 * Owner da org sempre pode; membro comum só se for o dono do agente. Agente sem dono
 * (legado) fica só com o owner da org. Agente de outra org nunca é gerenciável aqui.
 */
export function canManageAgent(
  member: { id: string; orgId: string; role: string },
  orgId: string,
  agent: { orgId: string; ownerMemberId: string | null },
): boolean {
  if (member.orgId !== orgId || agent.orgId !== orgId) return false;
  if (member.role === 'owner') return true;
  return agent.ownerMemberId !== null && agent.ownerMemberId === member.id;
}
