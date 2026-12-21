/**
 * GUI-62 (docs/specs/whatsapp/05-caixa-de-atendimento.md). Caixa de atendimento do WhatsApp: fila com
 * estados (R2), responsáveis (R3), prazo e alerta (R4), notas internas (R5), etiquetas (R6), resumo ao
 * resolver (R7), métricas (R8) e acesso do membro responsável (R9).
 */
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  sql,
} from 'drizzle-orm';
import {
  updateWhatsappConversationSettings,
  WhatsappOutboxError,
} from './outbox';
import { type WhatsappConversationDTO, whatsappConversationDTO } from './store';

export type WhatsappInboxStatus = 'open' | 'waiting' | 'resolved';
export type WhatsappInboxFilter =
  | 'open'
  | 'waiting'
  | 'resolved'
  | 'mine'
  | 'overdue'
  | 'all';
export const WHATSAPP_INBOX_FILTERS: readonly WhatsappInboxFilter[] = [
  'open',
  'waiting',
  'resolved',
  'mine',
  'overdue',
  'all',
];
export type WhatsappInboxAssignee =
  | { kind: 'member'; memberId: string; name: string }
  | { kind: 'agent'; agentId: string; name: string };
export type WhatsappInboxItemDTO = WhatsappConversationDTO & {
  inbox: {
    status: WhatsappInboxStatus;
    assignee: WhatsappInboxAssignee | null;
    responseDueAt: string | null;
    overdue: boolean;
    tags: string[];
    openedAt: string | null;
    firstResponseAt: string | null;
    resolvedAt: string | null;
    summary: string | null;
    noteCount: number;
  };
};
export type WhatsappInboxNoteDTO = {
  id: string;
  conversationId: string;
  memberId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
};
export type WhatsappInboxMetricsDTO = {
  days: number;
  firstResponseAvgMs: number | null;
  firstResponseMedianMs: number | null;
  responded: number;
  resolved: number;
  resolvedByAgent: number;
  agentResolutionRate: number | null;
  open: number;
  waiting: number;
  overdue: number;
};
export type WhatsappInboxActor = { memberId: string; isOwner: boolean };

export class WhatsappInboxError extends Error {
  override name = 'WhatsappInboxError';
  constructor(
    readonly code:
      | 'not_found'
      | 'forbidden'
      | 'invalid_status'
      | 'invalid_assignee'
      | 'invalid_tags'
      | 'invalid_note'
      | 'invalid_sla',
    message: string,
  ) {
    super(message);
  }
}

export const WHATSAPP_INBOX_TAGS_MAX = 10;
export const WHATSAPP_INBOX_TAG_MAX = 32;
export const WHATSAPP_INBOX_NOTE_MAX = 2000;
const SUMMARY_PART_MAX = 280;

const iso = (date: Date | null | undefined) =>
  date ? date.toISOString() : null;

type ConversationRow = typeof schema.whatsappConversations.$inferSelect;
type CycleRow = typeof schema.whatsappInboxCycles.$inferSelect;

async function decorate(
  db: Pick<Db, 'select'>,
  rows: ConversationRow[],
  now: Date,
): Promise<WhatsappInboxItemDTO[]> {
  if (!rows.length) return [];
  const memberIds = [
    ...new Set(rows.map((r) => r.assigneeMemberId).filter(Boolean)),
  ] as string[];
  const agentIds = [
    ...new Set(
      rows
        .filter((r) => r.ownerKind === 'agent')
        .map((r) => r.ownerAgentId)
        .filter(Boolean),
    ),
  ] as string[];
  const cycleIds = rows.map((r) => r.inboxCycleId).filter(Boolean) as string[];
  const [members, agents, cycles, notes] = await Promise.all([
    memberIds.length
      ? db
          .select({ id: schema.members.id, name: schema.user.name })
          .from(schema.members)
          .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
          .where(inArray(schema.members.id, memberIds))
      : [],
    agentIds.length
      ? db
          .select({ id: schema.agents.id, name: schema.agents.name })
          .from(schema.agents)
          .where(inArray(schema.agents.id, agentIds))
      : [],
    cycleIds.length
      ? db
          .select()
          .from(schema.whatsappInboxCycles)
          .where(inArray(schema.whatsappInboxCycles.id, cycleIds))
      : ([] as CycleRow[]),
    db
      .select({
        conversationId: schema.whatsappInboxNotes.conversationId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.whatsappInboxNotes)
      .where(
        inArray(
          schema.whatsappInboxNotes.conversationId,
          rows.map((r) => r.id),
        ),
      )
      .groupBy(schema.whatsappInboxNotes.conversationId),
  ]);
  const memberName = new Map(members.map((m) => [m.id, m.name]));
  const agentName = new Map(agents.map((a) => [a.id, a.name]));
  const cycleBy = new Map(cycles.map((c) => [c.id, c]));
  const noteCount = new Map(notes.map((n) => [n.conversationId, n.count]));
  return rows.map((row) => {
    const cycle = row.inboxCycleId ? cycleBy.get(row.inboxCycleId) : undefined;
    const assignee: WhatsappInboxAssignee | null =
      row.ownerKind === 'agent' && row.ownerAgentId
        ? {
            kind: 'agent',
            agentId: row.ownerAgentId,
            name: agentName.get(row.ownerAgentId) ?? '',
          }
        : row.assigneeMemberId
          ? {
              kind: 'member',
              memberId: row.assigneeMemberId,
              name: memberName.get(row.assigneeMemberId) ?? '',
            }
          : null;
    const status = (row.inboxStatus ?? 'open') as WhatsappInboxStatus;
    return {
      ...whatsappConversationDTO(row),
      inbox: {
        status,
        assignee,
        responseDueAt: iso(row.responseDueAt),
        overdue: Boolean(
          status === 'open' &&
            row.responseDueAt &&
            row.responseDueAt.getTime() <= now.getTime(),
        ),
        tags: (row.tags ?? []) as string[],
        openedAt: iso(cycle?.openedAt),
        firstResponseAt: iso(cycle?.firstResponseAt),
        resolvedAt: iso(cycle?.resolvedAt),
        summary: cycle?.summary ?? null,
        noteCount: noteCount.get(row.id) ?? 0,
      },
    };
  });
}

async function conversationRow(
  db: Pick<Db, 'select'>,
  orgId: string,
  conversationId: string,
) {
  const c = schema.whatsappConversations;
  const [row] = await db
    .select()
    .from(c)
    .where(and(eq(c.orgId, orgId), eq(c.id, conversationId)));
  return row ?? null;
}

/** R9: o dono vê tudo; o membro só a conversa atribuída a ele (e que está na caixa). */
export async function whatsappInboxAccess(
  db: Pick<Db, 'select'>,
  orgId: string,
  conversationId: string,
  actor: WhatsappInboxActor,
) {
  const row = await conversationRow(db, orgId, conversationId);
  if (!row) return false;
  if (actor.isOwner) return true;
  return (
    row.inboxStatus !== null &&
    !row.isPrivate &&
    row.assigneeMemberId === actor.memberId
  );
}

async function requireAccess(
  db: Pick<Db, 'select'>,
  orgId: string,
  conversationId: string,
  actor: WhatsappInboxActor,
) {
  const row = await conversationRow(db, orgId, conversationId);
  if (!row) throw new WhatsappInboxError('not_found', 'Conversation not found');
  if (
    !actor.isOwner &&
    !(
      row.inboxStatus !== null &&
      !row.isPrivate &&
      row.assigneeMemberId === actor.memberId
    )
  )
    throw new WhatsappInboxError(
      'forbidden',
      'Conversation not assigned to you',
    );
  return row;
}

/** R10: a fila, ordenada por prazo (atrasadas primeiro) e depois pela última mensagem. */
export async function listWhatsappInbox(
  db: Db,
  orgId: string,
  options: {
    filter?: WhatsappInboxFilter;
    /** R9: membro que não é dono só vê as conversas dele. */
    restrictToMemberId?: string;
    /** Filtro `mine`: o membro de quem pede. */
    memberId?: string;
    now?: Date;
    limit?: number;
  } = {},
) {
  const now = options.now ?? new Date();
  const filter = options.filter ?? 'open';
  const c = schema.whatsappConversations;
  const conditions = [
    eq(c.orgId, orgId),
    isNotNull(c.inboxStatus),
    eq(c.isPrivate, false),
  ];
  if (options.restrictToMemberId)
    conditions.push(eq(c.assigneeMemberId, options.restrictToMemberId));
  if (filter === 'open' || filter === 'waiting' || filter === 'resolved')
    conditions.push(eq(c.inboxStatus, filter));
  else if (filter === 'mine') {
    conditions.push(eq(c.assigneeMemberId, options.memberId ?? ''));
    conditions.push(inArray(c.inboxStatus, ['open', 'waiting']));
  } else if (filter === 'overdue') {
    conditions.push(eq(c.inboxStatus, 'open'));
    conditions.push(lte(c.responseDueAt, now));
  }
  const rows = await db
    .select()
    .from(c)
    .where(and(...conditions))
    .orderBy(
      sql`${c.responseDueAt} asc nulls last`,
      sql`${c.lastMessageAt} desc nulls last`,
    )
    .limit(Math.min(Math.max(options.limit ?? 200, 1), 200));
  return decorate(db, rows, now);
}

export async function getWhatsappInboxItem(
  db: Db,
  orgId: string,
  conversationId: string,
  now = new Date(),
) {
  const row = await conversationRow(db, orgId, conversationId);
  if (!row) return null;
  const [item] = await decorate(db, [row], now);
  return item ?? null;
}

/** R6: limpa e valida as etiquetas; erro quando não dá para aceitar. */
export function cleanWhatsappInboxTags(value: unknown) {
  if (!Array.isArray(value))
    throw new WhatsappInboxError('invalid_tags', 'Tags must be a list');
  if (value.length > WHATSAPP_INBOX_TAGS_MAX)
    throw new WhatsappInboxError('invalid_tags', 'Too many tags');
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string')
      throw new WhatsappInboxError('invalid_tags', 'Tags must be text');
    const tag = raw.replace(/\s+/g, ' ').trim();
    const size = Array.from(tag).length;
    if (size < 1 || size > WHATSAPP_INBOX_TAG_MAX)
      throw new WhatsappInboxError('invalid_tags', 'Invalid tag size');
    const key = tag.toLocaleLowerCase();
    if (seen.has(key))
      throw new WhatsappInboxError('invalid_tags', 'Repeated tag');
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

const clip = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return Array.from(flat).length > SUMMARY_PART_MAX
    ? `${Array.from(flat)
        .slice(0, SUMMARY_PART_MAX - 1)
        .join('')}…`
    : flat;
};
function duration(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `${hours} h ${rest} min` : `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** R7: resumo por regra, sem modelo. */
export function buildWhatsappInboxSummary(input: {
  lang?: string;
  firstContact: string | null;
  lastReply: string | null;
  messageCount: number;
  firstResponseMs: number | null;
  agentOnly: boolean;
}) {
  const en = (input.lang ?? 'pt-BR').toLowerCase().startsWith('en');
  const lines: string[] = [];
  if (input.firstContact)
    lines.push(
      `${en ? 'Contact asked' : 'Contato pediu'}: ${clip(input.firstContact)}`,
    );
  if (input.lastReply)
    lines.push(
      `${en ? 'Last reply' : 'Última resposta'}: ${clip(input.lastReply)}`,
    );
  const facts = [
    en
      ? `${input.messageCount} message${input.messageCount === 1 ? '' : 's'}`
      : `${input.messageCount} mensage${input.messageCount === 1 ? 'm' : 'ns'}`,
    input.firstResponseMs === null
      ? en
        ? 'no reply'
        : 'sem resposta'
      : `${en ? 'first reply in' : 'primeira resposta em'} ${duration(input.firstResponseMs)}`,
    input.agentOnly
      ? en
        ? 'resolved by the agent alone'
        : 'resolvida só pelo agente'
      : en
        ? 'resolved with a person'
        : 'resolvida com uma pessoa',
  ];
  lines.push(`${facts.join(' · ')}.`);
  return lines.join('\n').slice(0, 2000);
}

async function closeCycle(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  row: ConversationRow,
  actor: WhatsappInboxActor,
  now: Date,
  lang: string | undefined,
) {
  if (!row.inboxCycleId) return;
  const cy = schema.whatsappInboxCycles;
  const [cycle] = await tx.select().from(cy).where(eq(cy.id, row.inboxCycleId));
  if (!cycle || cycle.resolvedAt) return;
  const m = schema.whatsappMessages;
  const inCycle = and(
    eq(m.conversationId, row.id),
    gte(m.sentAt, cycle.openedAt),
  );
  const text = (r: { body: string; transcript: string | null; kind: string }) =>
    r.body.trim() || r.transcript?.trim() || `[${r.kind}]`;
  const [first] = await tx
    .select({ body: m.body, transcript: m.transcript, kind: m.kind })
    .from(m)
    .where(and(inCycle, eq(m.fromMe, false)))
    .orderBy(asc(m.sentAt))
    .limit(1);
  const [last] = await tx
    .select({ body: m.body, transcript: m.transcript, kind: m.kind })
    .from(m)
    .where(and(inCycle, eq(m.fromMe, true)))
    .orderBy(desc(m.sentAt))
    .limit(1);
  const [{ count } = { count: 0 }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(m)
    .where(inCycle);
  const agentOnly = cycle.agentReplied && !cycle.memberReplied;
  const summary = buildWhatsappInboxSummary({
    ...(lang ? { lang } : {}),
    firstContact: first ? text(first) : null,
    lastReply: last ? text(last) : null,
    messageCount: count,
    firstResponseMs: cycle.firstResponseAt
      ? cycle.firstResponseAt.getTime() - cycle.openedAt.getTime()
      : null,
    agentOnly,
  });
  await tx
    .update(cy)
    .set({
      resolvedAt: now,
      resolvedByMemberId: actor.memberId,
      resolvedByAgentOnly: agentOnly,
      summary,
    })
    .where(eq(cy.id, cycle.id));
}

/**
 * R2, R3, R6, R7: muda estado, responsável e etiquetas. Só o dono atribui (R9). Atribuir passa pelas regras
 * de dono da GUI-54 (`updateWhatsappConversationSettings`).
 */
export async function updateWhatsappInbox(
  db: Db,
  orgId: string,
  conversationId: string,
  patch: {
    status?: unknown;
    assignee?:
      | null
      | { kind: 'member'; memberId: string }
      | { kind: 'agent'; agentId: string };
    tags?: unknown;
    /** Idioma do resumo ao resolver. */
    lang?: string;
  },
  actor: WhatsappInboxActor,
  now = new Date(),
) {
  const row = await requireAccess(db, orgId, conversationId, actor);
  if (row.inboxStatus === null && !actor.isOwner)
    throw new WhatsappInboxError('forbidden', 'Not in the inbox');
  if (patch.assignee !== undefined && !actor.isOwner)
    throw new WhatsappInboxError('forbidden', 'Only owners assign');
  let status: WhatsappInboxStatus | undefined;
  if (patch.status !== undefined) {
    if (
      typeof patch.status !== 'string' ||
      !['open', 'waiting', 'resolved'].includes(patch.status)
    )
      throw new WhatsappInboxError('invalid_status', 'Invalid status');
    status = patch.status as WhatsappInboxStatus;
  }
  const tags =
    patch.tags === undefined ? undefined : cleanWhatsappInboxTags(patch.tags);

  if (patch.assignee !== undefined) {
    const a = patch.assignee;
    if (a === null) {
      await updateWhatsappConversationSettings(db, orgId, row.id, {
        ownerKind: 'none',
      });
      await db
        .update(schema.whatsappConversations)
        .set({ assigneeMemberId: null })
        .where(eq(schema.whatsappConversations.id, row.id));
    } else if (a.kind === 'member') {
      const [member] =
        typeof a.memberId === 'string'
          ? await db
              .select({ id: schema.members.id })
              .from(schema.members)
              .where(
                and(
                  eq(schema.members.id, a.memberId),
                  eq(schema.members.orgId, orgId),
                ),
              )
          : [];
      if (!member)
        throw new WhatsappInboxError('invalid_assignee', 'Member not found');
      await updateWhatsappConversationSettings(db, orgId, row.id, {
        ownerKind: 'me',
      });
      await db
        .update(schema.whatsappConversations)
        .set({ assigneeMemberId: member.id })
        .where(eq(schema.whatsappConversations.id, row.id));
    } else if (a.kind === 'agent' && typeof a.agentId === 'string') {
      try {
        await updateWhatsappConversationSettings(db, orgId, row.id, {
          ownerKind: 'agent',
          ownerAgentId: a.agentId,
        });
      } catch (error) {
        if (error instanceof WhatsappOutboxError)
          throw new WhatsappInboxError('invalid_assignee', error.message);
        throw error;
      }
      await db
        .update(schema.whatsappConversations)
        .set({ assigneeMemberId: null })
        .where(eq(schema.whatsappConversations.id, row.id));
    } else throw new WhatsappInboxError('invalid_assignee', 'Invalid assignee');
  }

  await db.transaction(async (tx) => {
    const c = schema.whatsappConversations;
    const [current] = await tx
      .select()
      .from(c)
      .where(eq(c.id, row.id))
      .for('update');
    if (!current) return;
    const set: Partial<typeof c.$inferInsert> = {};
    if (tags) set.tags = tags;
    if (status && status !== current.inboxStatus) {
      set.inboxStatus = status;
      if (status === 'waiting' || status === 'resolved') {
        set.responseDueAt = null;
        set.slaAlertedAt = null;
      }
      if (status === 'resolved')
        await closeCycle(tx, current, actor, now, patch.lang);
      if (status === 'open') {
        // Reabrir à mão: volta o ciclo (ou abre um, se a conversa nunca esteve na caixa).
        if (current.inboxStatus === 'resolved' && current.inboxCycleId)
          await tx
            .update(schema.whatsappInboxCycles)
            .set({
              resolvedAt: null,
              resolvedByMemberId: null,
              resolvedByAgentOnly: null,
              summary: null,
            })
            .where(eq(schema.whatsappInboxCycles.id, current.inboxCycleId));
        if (!current.inboxCycleId) {
          const cycleId = newId();
          await tx.insert(schema.whatsappInboxCycles).values({
            id: cycleId,
            orgId,
            conversationId: current.id,
            openedAt: now,
          });
          set.inboxCycleId = cycleId;
        }
      }
    }
    if (Object.keys(set).length)
      await tx.update(c).set(set).where(eq(c.id, current.id));
  });
  const item = await getWhatsappInboxItem(db, orgId, row.id, now);
  if (!item)
    throw new WhatsappInboxError('not_found', 'Conversation not found');
  return item;
}

/** R4: prazos vencidos, um alerta por prazo. Devolve quem avisar (responsável pessoa ou donos). */
export async function processWhatsappInboxDeadlines(deps: {
  db: Db;
  now?: Date;
}) {
  const { db } = deps;
  const now = deps.now ?? new Date();
  const c = schema.whatsappConversations;
  const claimed = await db
    .update(c)
    .set({ slaAlertedAt: now })
    .where(
      sql`${c.id} in (select ${c.id} from ${c} where ${c.inboxStatus} = 'open' and ${c.isPrivate} = false and ${c.responseDueAt} <= ${now} and ${c.slaAlertedAt} is null order by ${c.responseDueAt} limit 50)`,
    )
    .returning({
      id: c.id,
      orgId: c.orgId,
      assigneeMemberId: c.assigneeMemberId,
      responseDueAt: c.responseDueAt,
    });
  const ownersOf = new Map<string, string[]>();
  const alerts: {
    orgId: string;
    conversationId: string;
    memberIds: string[];
  }[] = [];
  for (const row of claimed.sort(
    (a, b) =>
      (a.responseDueAt?.getTime() ?? 0) - (b.responseDueAt?.getTime() ?? 0),
  )) {
    let memberIds: string[];
    if (row.assigneeMemberId) memberIds = [row.assigneeMemberId];
    else {
      if (!ownersOf.has(row.orgId))
        ownersOf.set(
          row.orgId,
          (
            await db
              .select({ id: schema.members.id })
              .from(schema.members)
              .where(
                and(
                  eq(schema.members.orgId, row.orgId),
                  eq(schema.members.role, 'owner'),
                ),
              )
          ).map((m) => m.id),
        );
      memberIds = ownersOf.get(row.orgId) ?? [];
    }
    alerts.push({ orgId: row.orgId, conversationId: row.id, memberIds });
  }
  return alerts;
}

/** R8: métricas do período (padrão 7 dias). */
export async function whatsappInboxMetrics(
  db: Db,
  orgId: string,
  options: { days?: number; now?: Date } = {},
): Promise<WhatsappInboxMetricsDTO> {
  const now = options.now ?? new Date();
  const days = Math.min(Math.max(Math.round(options.days ?? 7), 1), 90);
  const since = new Date(now.getTime() - days * 86_400_000);
  const cy = schema.whatsappInboxCycles;
  const responded = await db
    .select({ openedAt: cy.openedAt, firstResponseAt: cy.firstResponseAt })
    .from(cy)
    .where(
      and(
        eq(cy.orgId, orgId),
        isNotNull(cy.firstResponseAt),
        gte(cy.openedAt, since),
      ),
    );
  const times = responded
    .map((r) =>
      Math.max(0, r.firstResponseAt!.getTime() - r.openedAt.getTime()),
    )
    .sort((a, b) => a - b);
  const avg = times.length
    ? Math.round(times.reduce((sum, t) => sum + t, 0) / times.length)
    : null;
  const median = times.length
    ? times.length % 2
      ? times[(times.length - 1) / 2]!
      : Math.round(
          (times[times.length / 2 - 1]! + times[times.length / 2]!) / 2,
        )
    : null;
  const resolvedRows = await db
    .select({ agentOnly: cy.resolvedByAgentOnly })
    .from(cy)
    .where(and(eq(cy.orgId, orgId), gte(cy.resolvedAt, since)));
  const resolved = resolvedRows.length;
  const resolvedByAgent = resolvedRows.filter((r) => r.agentOnly).length;
  const c = schema.whatsappConversations;
  const [counts] = await db
    .select({
      open: sql<number>`count(*) filter (where ${c.inboxStatus} = 'open')::int`,
      waiting: sql<number>`count(*) filter (where ${c.inboxStatus} = 'waiting')::int`,
      overdue: sql<number>`count(*) filter (where ${c.inboxStatus} = 'open' and ${c.responseDueAt} <= ${now})::int`,
    })
    .from(c)
    .where(and(eq(c.orgId, orgId), eq(c.isPrivate, false)));
  return {
    days,
    firstResponseAvgMs: avg,
    firstResponseMedianMs: median,
    responded: times.length,
    resolved,
    resolvedByAgent,
    agentResolutionRate: resolved ? resolvedByAgent / resolved : null,
    open: counts?.open ?? 0,
    waiting: counts?.waiting ?? 0,
    overdue: counts?.overdue ?? 0,
  };
}

/** R4: prazo da org, em minutos (1 a 10080). */
export async function setWhatsappResponseSla(
  db: Db,
  orgId: string,
  minutes: unknown,
) {
  if (
    typeof minutes !== 'number' ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 10_080
  )
    throw new WhatsappInboxError('invalid_sla', 'Invalid response time');
  const rows = await db
    .update(schema.whatsappInstances)
    .set({ responseSlaMinutes: minutes, updatedAt: new Date() })
    .where(eq(schema.whatsappInstances.orgId, orgId))
    .returning({ id: schema.whatsappInstances.id });
  if (!rows.length)
    throw new WhatsappInboxError('not_found', 'WhatsApp is not set up');
  return minutes;
}

export async function getWhatsappResponseSla(db: Db, orgId: string) {
  const [row] = await db
    .select({ minutes: schema.whatsappInstances.responseSlaMinutes })
    .from(schema.whatsappInstances)
    .where(eq(schema.whatsappInstances.orgId, orgId));
  return row?.minutes ?? null;
}

/** R3: quem pode receber uma conversa (membros da org). */
export async function listWhatsappInboxMembers(db: Db, orgId: string) {
  return db
    .select({
      id: schema.members.id,
      name: schema.user.name,
      role: schema.members.role,
    })
    .from(schema.members)
    .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
    .where(eq(schema.members.orgId, orgId))
    .orderBy(asc(schema.user.name));
}

function noteDTO(row: {
  id: string;
  conversationId: string;
  memberId: string | null;
  authorName: string | null;
  body: string;
  createdAt: Date;
}): WhatsappInboxNoteDTO {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

export async function listWhatsappInboxNotes(
  db: Db,
  orgId: string,
  conversationId: string,
) {
  const n = schema.whatsappInboxNotes;
  const rows = await db
    .select({
      id: n.id,
      conversationId: n.conversationId,
      memberId: n.memberId,
      authorName: schema.user.name,
      body: n.body,
      createdAt: n.createdAt,
    })
    .from(n)
    .leftJoin(schema.members, eq(schema.members.id, n.memberId))
    .leftJoin(schema.user, eq(schema.user.id, schema.members.userId))
    .where(and(eq(n.orgId, orgId), eq(n.conversationId, conversationId)))
    .orderBy(asc(n.createdAt))
    .limit(200);
  return rows.map(noteDTO);
}

/** R5: nota interna. Fica só nesta tabela: nunca vira envio nem histórico do agente. */
export async function addWhatsappInboxNote(
  db: Db,
  orgId: string,
  conversationId: string,
  input: { body: unknown },
  actor: WhatsappInboxActor,
) {
  const row = await requireAccess(db, orgId, conversationId, actor);
  const body =
    typeof input.body === 'string'
      ? input.body.replace(/\r\n/g, '\n').trim()
      : '';
  const size = Array.from(body).length;
  if (size < 1 || size > WHATSAPP_INBOX_NOTE_MAX)
    throw new WhatsappInboxError('invalid_note', 'Invalid note');
  const [inserted] = await db
    .insert(schema.whatsappInboxNotes)
    .values({
      id: newId(),
      orgId,
      conversationId: row.id,
      memberId: actor.memberId,
      body,
    })
    .returning();
  const [author] = await db
    .select({ name: schema.user.name })
    .from(schema.members)
    .innerJoin(schema.user, eq(schema.user.id, schema.members.userId))
    .where(eq(schema.members.id, actor.memberId));
  return noteDTO({ ...inserted!, authorName: author?.name ?? null });
}

/** R5: quem escreveu ou o dono apaga. */
export async function deleteWhatsappInboxNote(
  db: Db,
  orgId: string,
  conversationId: string,
  noteId: string,
  actor: WhatsappInboxActor,
) {
  await requireAccess(db, orgId, conversationId, actor);
  const n = schema.whatsappInboxNotes;
  const [note] = await db
    .select()
    .from(n)
    .where(
      and(
        eq(n.id, noteId),
        eq(n.orgId, orgId),
        eq(n.conversationId, conversationId),
      ),
    );
  if (!note) throw new WhatsappInboxError('not_found', 'Note not found');
  if (!actor.isOwner && note.memberId !== actor.memberId)
    throw new WhatsappInboxError('forbidden', 'Only the author or an owner');
  await db.delete(n).where(eq(n.id, note.id));
}
