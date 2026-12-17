import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';

// Passo 12 · 13 (GUI-28): "Meu dia". Regras em docs/specs/passo-12/13-meu-dia.md.

export type MyDayScope = 'me' | 'team';
export type MyDayRisk = 'blocked' | 'stalled' | 'on_track';
export type MyDayAgent = { id: string; name: string; handle: string };
export type MyDayGoal = {
  id: string;
  agent: MyDayAgent;
  text: string;
  progress: number;
  updatedAt: string;
  risk: MyDayRisk;
};
export type MyDayDTO = {
  scope: MyDayScope;
  goals: MyDayGoal[];
  blocked: unknown[];
  approvals: unknown[];
  deliveries: unknown[];
};

type Viewer = { id: string; role: string };

/** Agentes do escopo: os da pessoa (e, para o owner, os sem dono) ou, no time, todos os não apagados. */
async function scopeAgents(
  db: Db,
  orgId: string,
  viewer: Viewer,
  scope: MyDayScope,
) {
  const owned =
    viewer.role === 'owner'
      ? or(
          eq(schema.agents.ownerMemberId, viewer.id),
          isNull(schema.agents.ownerMemberId),
        )
      : eq(schema.agents.ownerMemberId, viewer.id);
  const rows = await db
    .select({
      id: schema.agents.id,
      name: schema.agents.name,
      handle: schema.agents.handle,
    })
    .from(schema.agents)
    .where(
      and(
        eq(schema.agents.orgId, orgId),
        isNull(schema.agents.deletedAt),
        ...(scope === 'team' ? [] : [owned]),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

export async function loadMyDay(
  db: Db,
  input: { orgId: string; member: Viewer; scope: MyDayScope; now?: Date },
): Promise<MyDayDTO> {
  const { orgId, member, scope } = input;
  const agents = await scopeAgents(db, orgId, member, scope);
  const agentIds = [...agents.keys()];
  const goalRows = agentIds.length
    ? await db
        .select()
        .from(schema.agentGoals)
        .where(
          and(
            eq(schema.agentGoals.orgId, orgId),
            inArray(schema.agentGoals.agentId, agentIds),
            eq(schema.agentGoals.status, 'active'),
          ),
        )
        .orderBy(asc(schema.agentGoals.createdAt))
    : [];
  const goals: MyDayGoal[] = goalRows.flatMap((row) => {
    const agent = agents.get(row.agentId);
    if (!agent) return [];
    return [
      {
        id: row.id,
        agent,
        text: row.text,
        progress: row.progress,
        updatedAt: row.updatedAt.toISOString(),
        risk: 'on_track' as const,
      },
    ];
  });
  return { scope, goals, blocked: [], approvals: [], deliveries: [] };
}
