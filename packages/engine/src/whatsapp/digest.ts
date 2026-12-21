/**
 * WhatsApp · fatia 3 (docs/specs/whatsapp/03-resumos-e-avisos.md, R6). Resumo do dia sem modelo:
 * contagens por conversa, o que ficou sem resposta e as mensagens que pedem o dono.
 */
import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { and, asc, eq, gte, isNull, lt } from 'drizzle-orm';
import type { WhatsappAttention } from './attention';

export type WhatsappDigestConversation = {
  id: string;
  title: string;
  isGroup: boolean;
  received: number;
  sent: number;
  /** A última mensagem do dia é do contato. */
  unanswered: boolean;
  lastAt: string;
  attention: {
    messageId: string;
    reasons: WhatsappAttention[];
    preview: string;
    at: string;
  }[];
};
export type WhatsappDigestDTO = {
  date: string;
  timeZone: string;
  totals: {
    conversations: number;
    received: number;
    sent: number;
    needsYou: number;
  };
  conversations: WhatsappDigestConversation[];
};

/** Meia-noite de `date` (AAAA-MM-DD) no fuso, em UTC. */
export function startOfDayIn(date: string, timeZone: string) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(at));
    const get = (type: string) =>
      Number(parts.find((p) => p.type === type)?.value);
    const local = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    return local - at;
  };
  let at = guess - offset(guess);
  at = guess - offset(at);
  return new Date(at);
}

/** Data local (AAAA-MM-DD) e hora local de um instante no fuso. */
export function localDateAndHour(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
  };
}

export function isValidTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export async function buildWhatsappDigest(
  db: Db,
  orgId: string,
  input: { date: string; timeZone: string },
): Promise<WhatsappDigestDTO> {
  const timeZone = isValidTimeZone(input.timeZone) ? input.timeZone : 'UTC';
  const from = startOfDayIn(input.date, timeZone);
  const next = new Date(from.getTime() + 36 * 3_600_000);
  const to = startOfDayIn(localDateAndHour(next, timeZone).date, timeZone);
  const m = schema.whatsappMessages;
  const c = schema.whatsappConversations;
  const rows = await db
    .select({
      id: m.id,
      fromMe: m.fromMe,
      body: m.body,
      kind: m.kind,
      attention: m.attention,
      sentAt: m.sentAt,
      conversationId: c.id,
      title: c.title,
      jid: c.jid,
      isGroup: c.isGroup,
    })
    .from(m)
    .innerJoin(c, eq(c.id, m.conversationId))
    .where(
      and(
        eq(m.orgId, orgId),
        eq(c.isPrivate, false),
        isNull(m.deletedAt),
        gte(m.sentAt, from),
        lt(m.sentAt, to),
      ),
    )
    .orderBy(asc(m.sentAt))
    .limit(5000);
  const byConversation = new Map<
    string,
    WhatsappDigestConversation & { lastFromMe: boolean }
  >();
  for (const row of rows) {
    const entry = byConversation.get(row.conversationId) ?? {
      id: row.conversationId,
      title: row.title ?? row.jid.split('@')[0] ?? row.jid,
      isGroup: row.isGroup,
      received: 0,
      sent: 0,
      unanswered: false,
      lastAt: row.sentAt.toISOString(),
      attention: [],
      lastFromMe: false,
    };
    if (row.fromMe) entry.sent += 1;
    else entry.received += 1;
    entry.lastFromMe = row.fromMe;
    entry.lastAt = row.sentAt.toISOString();
    const reasons = (row.attention ?? []) as WhatsappAttention[];
    if (!row.fromMe && reasons.length && entry.attention.length < 5)
      entry.attention.push({
        messageId: row.id,
        reasons,
        preview: (row.body || `[${row.kind}]`)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140),
        at: row.sentAt.toISOString(),
      });
    byConversation.set(row.conversationId, entry);
  }
  const conversations = [...byConversation.values()]
    .map(({ lastFromMe, ...rest }) => ({
      ...rest,
      unanswered: !lastFromMe && rest.received > 0,
    }))
    .sort((a, b) => {
      const score = (x: WhatsappDigestConversation) =>
        (x.attention.length ? 2 : 0) + (x.unanswered ? 1 : 0);
      return score(b) - score(a) || b.lastAt.localeCompare(a.lastAt);
    });
  return {
    date: input.date,
    timeZone,
    totals: {
      conversations: conversations.length,
      received: conversations.reduce((n, x) => n + x.received, 0),
      sent: conversations.reduce((n, x) => n + x.sent, 0),
      needsYou: conversations.filter(
        (x) => x.attention.length || (x.unanswered && !x.isGroup),
      ).length,
    },
    conversations,
  };
}
