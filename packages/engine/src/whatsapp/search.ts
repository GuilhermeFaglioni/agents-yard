/**
 * WhatsApp · fatia 4 (docs/specs/whatsapp/04-midia-audio-busca.md, R6 e R7): busca nas conversas por
 * significado (índice `semantic_chunks`, tipo `whatsapp_message`) e por palavra. Conversa privada
 * nunca entra no índice: o embedder pode ser um serviço externo.
 */
import { createHash } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import type { Embedder } from '@agents-yard/providers';
import {
  and,
  desc,
  eq,
  ilike,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import {
  chunkMessage,
  insertSemanticChunks,
  SEMANTIC_MIN_SCORE,
} from '../semantic';

const KIND = 'whatsapp_message' as const;

/** Texto que a busca enxerga: legenda/corpo e a transcrição do áudio. */
export function whatsappSearchText(row: {
  body: string;
  transcript: string | null;
}) {
  return [row.body.trim(), row.transcript?.trim() ?? '']
    .filter(Boolean)
    .join('\n');
}

/** Indexa o que falta (mais novas primeiro). Idempotente. */
export async function syncWhatsappSemanticIndex(
  db: Db,
  embedder: Embedder,
  options: { orgId?: string; batch?: number } = {},
) {
  const m = schema.whatsappMessages;
  const c = schema.whatsappConversations;
  const sc = schema.semanticChunks;
  const rows = await db
    .select({
      id: m.id,
      orgId: m.orgId,
      body: m.body,
      transcript: m.transcript,
      sentAt: m.sentAt,
    })
    .from(m)
    .innerJoin(c, eq(c.id, m.conversationId))
    .where(
      and(
        options.orgId ? eq(m.orgId, options.orgId) : undefined,
        eq(c.isPrivate, false),
        isNull(m.deletedAt),
        ne(m.kind, 'reaction'),
        sql`length(btrim(${m.body} || coalesce(${m.transcript}, ''))) > 0`,
        // Áudio entra só depois da transcrição (ou sem ela, se não houver como transcrever).
        sql`coalesce(${m.transcriptStatus}, 'done') <> 'pending'`,
        notExists(
          db
            .select({ one: sql`1` })
            .from(sc)
            .where(
              and(
                eq(sc.sourceKind, KIND),
                eq(sc.sourceId, m.id),
                eq(sc.embedder, embedder.id),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(m.sentAt))
    .limit(options.batch ?? 200);
  return insertSemanticChunks(
    db,
    embedder,
    rows.map((row) => {
      const text = whatsappSearchText(row);
      return {
        input: {
          orgId: row.orgId,
          sourceKind: KIND,
          sourceId: row.id,
          channelId: null,
          agentId: null,
          teamId: null,
          text,
          hash: createHash('sha256').update(text).digest('hex'),
          sourceCreatedAt: row.sentAt,
        },
        chunks: chunkMessage(text),
      };
    }),
  );
}

/** Mensagem mudou (transcrição nova): sai do índice e entra de novo no próximo sync. */
export async function forgetWhatsappMessageIndex(db: Db, messageId: string) {
  const sc = schema.semanticChunks;
  await db
    .delete(sc)
    .where(and(eq(sc.sourceKind, KIND), eq(sc.sourceId, messageId)));
}

/** R7: conversa ficou privada, nada dela fica no índice. */
export async function forgetWhatsappConversationIndex(
  db: Db,
  conversationId: string,
) {
  await db.execute(sql`
    delete from semantic_chunks sc
    using whatsapp_messages wm
    where sc.source_kind = ${KIND} and sc.source_id = wm.id and wm.conversation_id = ${conversationId}`);
}

export type WhatsappSearchHit = {
  messageId: string;
  conversationId: string;
  conversationTitle: string;
  fromMe: boolean;
  senderName: string | null;
  kind: string;
  snippet: string;
  /** O trecho veio da transcrição do áudio. */
  fromTranscript: boolean;
  sentAt: string;
  score: number | null;
  match: 'semantic' | 'text';
};

const SNIPPET = 200;
function snippetAround(text: string, query: string) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= SNIPPET) return flat;
  const at = flat.toLowerCase().indexOf(query.toLowerCase().trim());
  const start = at < 0 ? 0 : Math.max(0, at - 60);
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + SNIPPET).trim()}…`;
}

/**
 * Busca mensagens. `includePrivate` só para a tela do dono (a parte por palavra roda no banco, sem
 * modelo). `agentOnly` limita a conversas liberadas para agentes.
 */
export async function searchWhatsappMessages(
  db: Db,
  embedder: Embedder | null,
  input: {
    orgId: string;
    query: string;
    limit?: number;
    includePrivate?: boolean;
    agentOnly?: boolean;
    conversationId?: string;
  },
): Promise<WhatsappSearchHit[]> {
  const query = input.query.trim().slice(0, 200);
  if (query.length < 2) return [];
  const limit = Math.max(1, Math.min(30, input.limit ?? 10));
  const m = schema.whatsappMessages;
  const c = schema.whatsappConversations;
  const hits: WhatsappSearchHit[] = [];
  const seen = new Set<string>();
  const titleOf = (title: string | null, jid: string) =>
    title ?? jid.split('@')[0] ?? jid;
  const toHit = (
    row: {
      id: string;
      conversationId: string;
      title: string | null;
      jid: string;
      fromMe: boolean;
      senderName: string | null;
      kind: string;
      body: string;
      transcript: string | null;
      sentAt: Date | string;
    },
    match: 'semantic' | 'text',
    score: number | null,
  ): WhatsappSearchHit => {
    const inBody = row.body.toLowerCase().includes(query.toLowerCase());
    const fromTranscript =
      Boolean(row.transcript) && (!inBody || !row.body.trim());
    const text = fromTranscript ? (row.transcript ?? '') : row.body;
    return {
      messageId: row.id,
      conversationId: row.conversationId,
      conversationTitle: titleOf(row.title, row.jid),
      fromMe: row.fromMe,
      senderName: row.senderName,
      kind: row.kind,
      snippet: snippetAround(text, query),
      fromTranscript,
      sentAt: (row.sentAt instanceof Date
        ? row.sentAt
        : new Date(row.sentAt)
      ).toISOString(),
      score,
      match,
    };
  };

  if (embedder) {
    try {
      await syncWhatsappSemanticIndex(db, embedder, {
        orgId: input.orgId,
        batch: 200,
      });
      const [vector] = await embedder.embed([query]);
      if (vector) {
        const literal = `[${vector.join(',')}]`;
        const result = await db.execute(sql`
          select wm.id, wm.conversation_id as "conversationId", wc.title, wc.jid, wm.from_me as "fromMe",
            wm.sender_name as "senderName", wm.kind, wm.body, wm.transcript, wm.sent_at as "sentAt",
            min(sc.embedding <=> ${literal}::vector) as distance
          from semantic_chunks sc
          join whatsapp_messages wm on wm.id = sc.source_id
          join whatsapp_conversations wc on wc.id = wm.conversation_id
          where sc.org_id = ${input.orgId} and sc.embedder = ${embedder.id} and sc.source_kind = ${KIND}
            and wc.is_private = false and wm.deleted_at is null
            ${input.agentOnly ? sql`and wc.agent_access <> 'none'` : sql``}
            ${input.conversationId ? sql`and wc.id = ${input.conversationId}` : sql``}
          group by wm.id, wc.id
          order by distance
          limit ${limit * 2}`);
        for (const row of (
          result as unknown as { rows: Record<string, unknown>[] }
        ).rows) {
          const score = 1 - Number(row.distance);
          if (!(score >= SEMANTIC_MIN_SCORE)) continue;
          seen.add(String(row.id));
          hits.push(
            toHit(
              row as Parameters<typeof toHit>[0],
              'semantic',
              Math.round(score * 1000) / 1000,
            ),
          );
        }
      }
    } catch (error) {
      console.error('whatsapp semantic search failed', {
        orgId: input.orgId,
        error,
      });
    }
  }

  const term = `%${query.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
  const rows = await db
    .select({
      id: m.id,
      conversationId: m.conversationId,
      title: c.title,
      jid: c.jid,
      fromMe: m.fromMe,
      senderName: m.senderName,
      kind: m.kind,
      body: m.body,
      transcript: m.transcript,
      sentAt: m.sentAt,
    })
    .from(m)
    .innerJoin(c, eq(c.id, m.conversationId))
    .where(
      and(
        eq(m.orgId, input.orgId),
        isNull(m.deletedAt),
        input.includePrivate ? undefined : eq(c.isPrivate, false),
        input.agentOnly ? ne(c.agentAccess, 'none') : undefined,
        input.conversationId ? eq(c.id, input.conversationId) : undefined,
        or(ilike(m.body, term), ilike(m.transcript, term)),
      ),
    )
    .orderBy(desc(m.sentAt))
    .limit(limit);
  // Palavra exata primeiro: quem digita um nome quer aquela mensagem.
  const text = rows
    .filter((row) => !seen.has(row.id))
    .map((row) => toHit(row, 'text', null));
  const exact = new Set(rows.map((row) => row.id));
  return [
    ...hits.filter((h) => exact.has(h.messageId)),
    ...text,
    ...hits.filter((h) => !exact.has(h.messageId)),
  ].slice(0, limit);
}
