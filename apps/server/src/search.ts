import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { and, desc, eq, ilike, inArray, isNull } from 'drizzle-orm';

// Busca global por palavra-chave da paleta ⌘K (docs/specs/passo-12/11-paleta-de-comandos.md).

export type SearchResults = {
  messages: {
    id: string;
    channelId: string;
    author: { kind: 'member' | 'agent'; id: string; name: string };
    createdAt: string;
    snippet: string;
  }[];
  tasks: {
    id: string;
    title: string;
    status: string;
    snippet: string | null;
  }[];
  agents: { id: string; name: string; handle: string; snippet: string | null }[];
};

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;
export const SEARCH_DEFAULT_LIMIT = 5;
export const SEARCH_MAX_LIMIT = 20;

const empty = (): SearchResults => ({ messages: [], tasks: [], agents: [] });

/** Padrão de ILIKE com `\`, `%` e `_` literais (o escape padrão do Postgres é `\`). */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Trecho ao redor da primeira ocorrência: 40 caracteres antes, 80 depois, `…` nas pontas cortadas. */
export function snippetAround(text: string, term: string): string | null {
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = flat.toLowerCase().indexOf(term.toLowerCase());
  if (at < 0) return null;
  const start = Math.max(0, at - 40);
  const end = Math.min(flat.length, at + term.length + 80);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`;
}

export function normalizeQuery(raw: string | undefined): string | null {
  const term = (raw ?? '').trim().slice(0, SEARCH_MAX_LENGTH);
  return term.length < SEARCH_MIN_LENGTH ? null : term;
}

export async function searchOrg(
  db: Db,
  input: { orgId: string; memberId: string; query: string; limit: number },
): Promise<SearchResults> {
  const term = normalizeQuery(input.query);
  if (!term) return empty();
  const pattern = likePattern(term);
  const result = empty();

  const messageRows = await db
    .select({
      id: schema.messages.id,
      channelId: schema.messages.channelId,
      body: schema.messages.body,
      authorKind: schema.messages.authorKind,
      authorMemberId: schema.messages.authorMemberId,
      authorAgentId: schema.messages.authorAgentId,
      createdAt: schema.messages.createdAt,
    })
    .from(schema.messages)
    .innerJoin(
      schema.channels,
      eq(schema.channels.id, schema.messages.channelId),
    )
    .innerJoin(
      schema.channelMembers,
      and(
        eq(schema.channelMembers.channelId, schema.messages.channelId),
        eq(schema.channelMembers.memberId, input.memberId),
      ),
    )
    .where(
      and(
        eq(schema.messages.orgId, input.orgId),
        eq(schema.channels.orgId, input.orgId),
        isNull(schema.channels.deletedAt),
        inArray(schema.messages.authorKind, ['member', 'agent']),
        ilike(schema.messages.body, pattern),
      ),
    )
    .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
    .limit(input.limit);

  const memberIds = [
    ...new Set(messageRows.flatMap((m) => m.authorMemberId ?? [])),
  ];
  const agentIds = [
    ...new Set(messageRows.flatMap((m) => m.authorAgentId ?? [])),
  ];
  const memberNames = new Map(
    memberIds.length
      ? (
          await db
            .select({ id: schema.members.id, name: schema.user.name })
            .from(schema.members)
            .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
            .where(inArray(schema.members.id, memberIds))
        ).map((r) => [r.id, r.name])
      : [],
  );
  const agentNames = new Map(
    agentIds.length
      ? (
          await db
            .select({ id: schema.agents.id, name: schema.agents.name })
            .from(schema.agents)
            .where(inArray(schema.agents.id, agentIds))
        ).map((r) => [r.id, r.name])
      : [],
  );
  result.messages = messageRows.flatMap((m) => {
    if (!m.channelId) return [];
    const isAgent = m.authorKind === 'agent';
    const authorId = (isAgent ? m.authorAgentId : m.authorMemberId) ?? '';
    return [
      {
        id: m.id,
        channelId: m.channelId,
        author: {
          kind: isAgent ? ('agent' as const) : ('member' as const),
          id: authorId,
          name:
            (isAgent ? agentNames.get(authorId) : memberNames.get(authorId)) ??
            '',
        },
        createdAt: m.createdAt.toISOString(),
        snippet: snippetAround(m.body, term) ?? m.body.slice(0, 120),
      },
    ];
  });
  return result;
}
