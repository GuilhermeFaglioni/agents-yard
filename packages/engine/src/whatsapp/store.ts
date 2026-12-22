import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { decryptSecret, encryptSecret } from '../secrets';
import { classifyWhatsappAttention, type WhatsappAttention } from './attention';
import {
  noteWhatsappInboxInbound,
  noteWhatsappInboxReply,
  whatsappSlaMinutes,
} from './inbox-hooks';
import { WHATSAPP_DOWNLOADABLE, WHATSAPP_MEDIA_MAX_BYTES } from './media';
import type {
  WhatsappConnectionState,
  WhatsappEvent,
  WhatsappIncomingMessage,
  WhatsappMessageKind,
  WhatsappMessageStatus,
  WhatsappProviderName,
} from './types';

/** Evento de rotina gravado a cada mensagem recebida ao vivo (R8). */
export const WHATSAPP_MESSAGE_EVENT = 'whatsapp.message.received';
const PREVIEW_MAX = 200;
/** GUI-54 (R8): janela de agrupamento das mensagens do contato. */
const WHATSAPP_REPLY_WINDOW_MS = 8_000;
const SECRET_FIELD = {
  table: 'whatsapp_instances',
  field: 'webhook_secret',
} as const;

export type WhatsappInstanceDTO = {
  id: string;
  provider: WhatsappProviderName;
  instanceName: string;
  status: WhatsappConnectionState;
  phoneJid: string | null;
  profileName: string | null;
  connectedAt: string | null;
  /** GUI-55 (R6): hora do resumo diário, no fuso da org. */
  digestHour: number;
};
export type WhatsappConversationDTO = {
  id: string;
  jid: string;
  title: string | null;
  isGroup: boolean;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  /** GUI-54: quem responde e até onde os agentes chegam. */
  ownerKind: 'none' | 'me' | 'agent';
  ownerAgentId: string | null;
  agentAccess: 'none' | 'approval' | 'auto';
  /** GUI-55: conversa privada nunca vai ao modelo. */
  isPrivate: boolean;
};
export type WhatsappMessageDTO = {
  id: string;
  conversationId: string;
  providerMessageId: string;
  fromMe: boolean;
  senderJid: string | null;
  senderName: string | null;
  kind: WhatsappMessageKind;
  body: string;
  status: WhatsappMessageStatus | null;
  /** GUI-55: motivos do classificador. */
  attention: WhatsappAttention[];
  /** GUI-56: arquivo baixado (a tela busca em `/messages/:id/media`). */
  media: {
    status: WhatsappMediaStatus;
    mime: string | null;
    fileName: string | null;
    size: number | null;
  } | null;
  /** GUI-56: transcrição local do áudio. */
  transcript: string | null;
  transcriptStatus: 'pending' | 'done' | 'failed' | 'unavailable' | null;
  sentAt: string;
  editedAt: string | null;
  deletedAt: string | null;
};
export type WhatsappMediaStatus =
  | 'none'
  | 'pending'
  | 'stored'
  | 'failed'
  | 'too_large';

const iso = (date: Date | null) => (date ? date.toISOString() : null);
function instanceDTO(
  row: typeof schema.whatsappInstances.$inferSelect,
): WhatsappInstanceDTO {
  return {
    id: row.id,
    provider: row.provider as WhatsappProviderName,
    instanceName: row.instanceName,
    status: row.status as WhatsappConnectionState,
    phoneJid: row.phoneJid,
    profileName: row.profileName,
    connectedAt: iso(row.connectedAt),
    digestHour: row.digestHour,
  };
}
function conversationDTO(
  row: typeof schema.whatsappConversations.$inferSelect,
): WhatsappConversationDTO {
  return {
    id: row.id,
    jid: row.jid,
    title: row.title,
    isGroup: row.isGroup,
    unreadCount: row.unreadCount,
    lastMessageAt: iso(row.lastMessageAt),
    lastMessagePreview: row.lastMessagePreview,
    ownerKind: row.ownerKind as WhatsappConversationDTO['ownerKind'],
    ownerAgentId: row.ownerAgentId,
    agentAccess: row.agentAccess as WhatsappConversationDTO['agentAccess'],
    isPrivate: row.isPrivate,
  };
}

export { conversationDTO as whatsappConversationDTO };

function messageDTO(
  row: typeof schema.whatsappMessages.$inferSelect,
): WhatsappMessageDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    providerMessageId: row.providerMessageId,
    fromMe: row.fromMe,
    senderJid: row.senderJid,
    senderName: row.senderName,
    kind: row.kind as WhatsappMessageKind,
    body: row.body,
    status: row.status as WhatsappMessageStatus | null,
    attention: (row.attention ?? []) as WhatsappAttention[],
    media:
      row.mediaStatus === 'none' && !row.mediaMime
        ? null
        : {
            status: row.mediaStatus as WhatsappMediaStatus,
            mime: row.mediaMime,
            fileName: row.mediaFileName,
            size: row.mediaSize,
          },
    transcript: row.transcript,
    transcriptStatus:
      row.transcriptStatus as WhatsappMessageDTO['transcriptStatus'],
    sentAt: row.sentAt.toISOString(),
    editedAt: iso(row.editedAt),
    deletedAt: iso(row.deletedAt),
  };
}

function webhookUrl(base: string, instanceId: string, token: string) {
  return `${base.replace(/\/+$/, '')}/whatsapp/webhook/${instanceId}/${token}`;
}
function readToken(
  row: typeof schema.whatsappInstances.$inferSelect,
  secretsKey: string | undefined,
) {
  return decryptSecret<{ token: string }>(row.webhookSecret, secretsKey, {
    orgId: row.orgId,
    recordId: row.id,
    ...SECRET_FIELD,
  }).token;
}

export async function getWhatsappInstance(db: Db, orgId: string) {
  const [row] = await db
    .select()
    .from(schema.whatsappInstances)
    .where(eq(schema.whatsappInstances.orgId, orgId));
  return row ? instanceDTO(row) : null;
}

/** R9: uma instância por org, com o token do webhook cifrado. Idempotente. */
export async function ensureWhatsappInstance(
  db: Db,
  input: {
    orgId: string;
    provider: WhatsappProviderName;
    secretsKey: string | undefined;
    webhookBaseUrl: string;
  },
) {
  const [existing] = await db
    .select()
    .from(schema.whatsappInstances)
    .where(eq(schema.whatsappInstances.orgId, input.orgId));
  if (existing)
    return {
      instance: instanceDTO(existing),
      created: false,
      webhookUrl: webhookUrl(
        input.webhookBaseUrl,
        existing.id,
        readToken(existing, input.secretsKey),
      ),
    };
  const id = newId();
  const token = randomBytes(32).toString('base64url');
  const secret = encryptSecret({ token }, input.secretsKey, {
    orgId: input.orgId,
    recordId: id,
    ...SECRET_FIELD,
  });
  const [row] = await db
    .insert(schema.whatsappInstances)
    .values({
      id,
      orgId: input.orgId,
      provider: input.provider,
      instanceName: `ay-${id}`,
      webhookSecret: secret,
      status: 'connecting',
    })
    .onConflictDoNothing()
    .returning();
  if (!row) return ensureWhatsappInstance(db, input);
  return {
    instance: instanceDTO(row),
    created: true,
    webhookUrl: webhookUrl(input.webhookBaseUrl, id, token),
  };
}

export async function deleteWhatsappInstance(db: Db, orgId: string) {
  await db
    .delete(schema.whatsappInstances)
    .where(eq(schema.whatsappInstances.orgId, orgId));
}

/** R6: acha a instância do webhook comparando o token em tempo constante; erro vira `null`. */
export async function findWhatsappInstanceByWebhook(
  db: Db,
  instanceId: string,
  token: string,
  secretsKey: string | undefined,
) {
  const [row] = await db
    .select()
    .from(schema.whatsappInstances)
    .where(eq(schema.whatsappInstances.id, instanceId));
  const digest = (value: string) => createHash('sha256').update(value).digest();
  let expected = '';
  try {
    if (row) expected = readToken(row, secretsKey);
  } catch {
    expected = '';
  }
  // Compara sempre, mesmo sem instância, para não revelar pelo tempo qual id existe.
  const same = timingSafeEqual(
    digest(expected || randomBytes(32).toString('hex')),
    digest(token),
  );
  return row && expected && same
    ? { ...instanceDTO(row), orgId: row.orgId }
    : null;
}

export async function setWhatsappInstanceStatus(
  db: Db,
  orgId: string,
  status: WhatsappConnectionState,
) {
  await db
    .update(schema.whatsappInstances)
    .set({
      status,
      updatedAt: new Date(),
      ...(status === 'disconnected' ? { connectedAt: null } : {}),
    })
    .where(eq(schema.whatsappInstances.orgId, orgId));
}

/** Prévia da conversa: o texto, ou o tipo entre colchetes (a tela traduz). */
/**
 * GUI-56 (R1): mensagem ao vivo com arquivo fica pendente para o ciclo de mídia baixar; áudio também
 * espera a transcrição. Histórico importado guarda só o tipo e o nome (não baixa o passado inteiro).
 */
function mediaColumns(message: WhatsappIncomingMessage, fresh: boolean) {
  const meta = message.media;
  if (
    !meta ||
    !(WHATSAPP_DOWNLOADABLE as readonly string[]).includes(message.kind)
  )
    return {};
  const tooLarge = meta.size !== null && meta.size > WHATSAPP_MEDIA_MAX_BYTES;
  const fetch = fresh && !tooLarge;
  return {
    mediaStatus: tooLarge ? 'too_large' : fetch ? 'pending' : 'none',
    mediaMime: meta.mime,
    mediaFileName: meta.fileName,
    mediaSize: meta.size,
    transcriptStatus: message.kind === 'audio' && fetch ? 'pending' : null,
  };
}
function previewOf(message: { kind: WhatsappMessageKind; body: string }) {
  const text = message.body.replace(/\s+/g, ' ').trim();
  return (text || `[${message.kind}]`).slice(0, PREVIEW_MAX);
}
const statusRank = (column: unknown) =>
  sql`(case ${column} when 'pending' then 0 when 'sent' then 1 when 'failed' then 1 when 'delivered' then 2 when 'read' then 3 else -1 end)`;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function conversationFor(
  tx: Tx,
  orgId: string,
  message: WhatsappIncomingMessage,
) {
  const [contact] = message.isGroup
    ? []
    : await tx
        .select({
          name: schema.whatsappContacts.name,
          pushName: schema.whatsappContacts.pushName,
        })
        .from(schema.whatsappContacts)
        .where(
          and(
            eq(schema.whatsappContacts.orgId, orgId),
            eq(schema.whatsappContacts.jid, message.jid),
          ),
        );
  const title = message.isGroup
    ? null
    : (contact?.name ??
      contact?.pushName ??
      (message.fromMe ? null : message.senderName));
  const [row] = await tx
    .insert(schema.whatsappConversations)
    .values({
      id: newId(),
      orgId,
      jid: message.jid,
      title,
      isGroup: message.isGroup,
    })
    .onConflictDoUpdate({
      target: [
        schema.whatsappConversations.orgId,
        schema.whatsappConversations.jid,
      ],
      set: {
        title: sql`coalesce(${schema.whatsappConversations.title}, excluded.title)`,
      },
    })
    .returning();
  return row!;
}

async function messageScope(tx: Tx, orgId: string, jid: string, id: string) {
  const [conversation] = await tx
    .select({ id: schema.whatsappConversations.id })
    .from(schema.whatsappConversations)
    .where(
      and(
        eq(schema.whatsappConversations.orgId, orgId),
        eq(schema.whatsappConversations.jid, jid),
      ),
    );
  if (!conversation) return null;
  return {
    conversationId: conversation.id,
    where: and(
      eq(schema.whatsappMessages.orgId, orgId),
      eq(schema.whatsappMessages.conversationId, conversation.id),
      eq(schema.whatsappMessages.providerMessageId, id),
    ),
  };
}

async function someRoutineListens(tx: Tx, orgId: string) {
  const result = await tx.execute(sql`
    select 1 from routines
    where org_id = ${orgId} and enabled = true and deleted_at is null and schedule_kind = 'app_event'
      and jsonb_typeof(event_filter -> 'events') = 'array' and (event_filter -> 'events') ? ${WHATSAPP_MESSAGE_EVENT}
    limit 1`);
  return ((result as { rows?: unknown[] }).rows?.length ?? 0) > 0;
}

/**
 * R7/R8: aplica os eventos do webhook numa transação. Repetir o mesmo webhook não duplica nada.
 * Devolve as conversas tocadas e se o estado da conexão mudou, para o aviso em tempo real.
 */
export async function applyWhatsappEvents(
  db: Db,
  orgId: string,
  events: WhatsappEvent[],
) {
  const conversationIds = new Set<string>();
  /** Grupos sem nome: o chamador busca o assunto no provedor, fora da transação. */
  const untitledGroups = new Set<string>();
  const attention: { conversationId: string; messageId: string }[] = [];
  let connectionChanged = false;
  if (!events.length)
    return {
      conversationIds: [],
      connectionChanged,
      attention,
      untitledGroups: [] as string[],
    };
  await db.transaction(async (tx) => {
    let listens: boolean | undefined;
    let slaMinutes: number | undefined;
    for (const event of events) {
      if (event.type === 'message') {
        const { message, history } = event;
        const conversation = await conversationFor(tx, orgId, message);
        conversationIds.add(conversation.id);
        if (conversation.isGroup && !conversation.title)
          untitledGroups.add(conversation.jid);
        if (!message.isGroup && !message.fromMe && message.senderName)
          await tx
            .insert(schema.whatsappContacts)
            .values({
              id: newId(),
              orgId,
              jid: message.jid,
              pushName: message.senderName,
            })
            .onConflictDoUpdate({
              target: [
                schema.whatsappContacts.orgId,
                schema.whatsappContacts.jid,
              ],
              set: { pushName: message.senderName, updatedAt: new Date() },
            });
        const live = !message.fromMe && !history;
        // GUI-55 (R2, R4): conversa privada não é classificada.
        const reasons =
          live && !conversation.isPrivate
            ? classifyWhatsappAttention(message.body)
            : [];
        const [inserted] = await tx
          .insert(schema.whatsappMessages)
          .values({
            id: newId(),
            orgId,
            conversationId: conversation.id,
            providerMessageId: message.id,
            fromMe: message.fromMe,
            senderJid: message.senderJid,
            senderName: message.senderName,
            kind: message.kind,
            body: message.body,
            status: message.status,
            attention: reasons,
            ...mediaColumns(message, !history),
            sentAt: message.sentAt,
          })
          .onConflictDoNothing()
          .returning({ id: schema.whatsappMessages.id });
        if (!inserted) continue;
        const counts = live;
        if (reasons.length && !message.isGroup)
          attention.push({
            conversationId: conversation.id,
            messageId: inserted.id,
          });
        const c = schema.whatsappConversations;
        const isNewer = sql`(${c.lastMessageAt} is null or ${c.lastMessageAt} <= ${message.sentAt})`;
        await tx
          .update(c)
          .set({
            unreadCount: counts ? sql`${c.unreadCount} + 1` : c.unreadCount,
            lastMessageAt: sql`case when ${isNewer} then ${message.sentAt}::timestamptz else ${c.lastMessageAt} end`,
            lastMessagePreview: sql`case when ${isNewer} then ${previewOf(message)} else ${c.lastMessagePreview} end`,
          })
          .where(eq(c.id, conversation.id));
        if (
          counts &&
          conversation.ownerKind === 'agent' &&
          !conversation.isPrivate
        )
          // GUI-54 (R8): mensagens seguidas do contato esperam a janela fechar.
          await tx
            .update(c)
            .set({
              replyDueAt: new Date(Date.now() + WHATSAPP_REPLY_WINDOW_MS),
            })
            .where(and(eq(c.id, conversation.id), eq(c.ownerKind, 'agent')));
        // GUI-62 (R1, R4): a caixa de atendimento acompanha o contato e as respostas pelo celular.
        if (counts && !message.isGroup && !conversation.isPrivate) {
          slaMinutes ??= await whatsappSlaMinutes(tx, orgId);
          await noteWhatsappInboxInbound(
            tx,
            conversation,
            message.sentAt,
            slaMinutes,
          );
        } else if (message.fromMe && !history && !message.isGroup)
          await noteWhatsappInboxReply(
            tx,
            conversation.id,
            'member',
            message.sentAt,
          );
        if (counts && !conversation.isPrivate) {
          listens ??= await someRoutineListens(tx, orgId);
          if (listens)
            await tx.insert(schema.routineEventOutbox).values({
              id: newId(),
              orgId,
              eventType: WHATSAPP_MESSAGE_EVENT,
              eventDepth: 0,
              occurredAt: message.sentAt,
              eventData: {
                conversationId: conversation.id,
                messageId: inserted.id,
                jid: message.jid,
                senderName: message.senderName,
                isGroup: message.isGroup,
                kind: message.kind,
                body: message.body,
              },
            });
        }
      } else if (
        event.type === 'status' ||
        event.type === 'edit' ||
        event.type === 'delete'
      ) {
        const scope = await messageScope(tx, orgId, event.jid, event.id);
        if (!scope) continue;
        const m = schema.whatsappMessages;
        let updated: { id: string }[] = [];
        if (event.type === 'status')
          updated = await tx
            .update(m)
            .set({ status: event.status })
            .where(
              and(
                scope.where,
                sql`${statusRank(m.status)} < ${statusRank(sql`${event.status}::text`)}`,
              ),
            )
            .returning({ id: m.id });
        else if (event.type === 'edit')
          updated = await tx
            .update(m)
            .set({ body: event.body, editedAt: event.editedAt })
            .where(and(scope.where, sql`${m.deletedAt} is null`))
            .returning({ id: m.id });
        else
          updated = await tx
            .update(m)
            .set({ body: '', deletedAt: new Date() })
            .where(scope.where)
            .returning({ id: m.id });
        if (updated.length) conversationIds.add(scope.conversationId);
      } else if (event.type === 'contact') {
        // Nome da agenda sobrescreve o título; nome público (push) só preenche título vazio.
        const saved = event.source !== 'push';
        await tx
          .insert(schema.whatsappContacts)
          .values({
            id: newId(),
            orgId,
            jid: event.jid,
            ...(saved ? { name: event.name } : { pushName: event.name }),
          })
          .onConflictDoUpdate({
            target: [
              schema.whatsappContacts.orgId,
              schema.whatsappContacts.jid,
            ],
            set: {
              ...(saved ? { name: event.name } : { pushName: event.name }),
              updatedAt: new Date(),
            },
          });
        const changed = await tx
          .update(schema.whatsappConversations)
          .set({ title: event.name })
          .where(
            and(
              eq(schema.whatsappConversations.orgId, orgId),
              eq(schema.whatsappConversations.jid, event.jid),
              eq(schema.whatsappConversations.isGroup, false),
              saved
                ? undefined
                : sql`${schema.whatsappConversations.title} is null`,
            ),
          )
          .returning({ id: schema.whatsappConversations.id });
        for (const row of changed) conversationIds.add(row.id);
      } else if (event.type === 'connection') {
        const now = new Date();
        const changed = await tx
          .update(schema.whatsappInstances)
          .set({
            status: event.state,
            updatedAt: now,
            ...(event.state === 'connected'
              ? {
                  phoneJid: event.phoneJid,
                  profileName: event.profileName,
                  connectedAt: now,
                }
              : event.state === 'disconnected'
                ? { connectedAt: null }
                : {}),
          })
          .where(eq(schema.whatsappInstances.orgId, orgId))
          .returning({ id: schema.whatsappInstances.id });
        if (changed.length) connectionChanged = true;
      }
    }
  });
  return {
    conversationIds: [...conversationIds],
    connectionChanged,
    attention,
    untitledGroups: [...untitledGroups],
  };
}

/**
 * Nome dos grupos vindo do provedor. Só preenche conversa de grupo sem título; devolve as conversas
 * alteradas para o aviso em tempo real.
 */
export async function setWhatsappGroupTitles(
  db: Db,
  orgId: string,
  groups: { jid: string; subject: string }[],
) {
  const c = schema.whatsappConversations;
  const changed: string[] = [];
  for (const group of groups) {
    const subject = group.subject.trim().slice(0, 200);
    if (!subject) continue;
    const rows = await db
      .update(c)
      .set({ title: subject })
      .where(
        and(
          eq(c.orgId, orgId),
          eq(c.jid, group.jid),
          eq(c.isGroup, true),
          sql`(${c.title} is null or ${c.title} = ${c.jid})`,
        ),
      )
      .returning({ id: c.id });
    for (const row of rows) changed.push(row.id);
  }
  return changed;
}

export async function listWhatsappConversations(
  db: Db,
  orgId: string,
  limit = 200,
) {
  const c = schema.whatsappConversations;
  const rows = await db
    .select()
    .from(c)
    .where(eq(c.orgId, orgId))
    .orderBy(sql`${c.lastMessageAt} desc nulls last`, desc(c.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
  return rows.map(conversationDTO);
}

export async function getWhatsappConversation(
  db: Db,
  orgId: string,
  conversationId: string,
) {
  const c = schema.whatsappConversations;
  const [row] = await db
    .select()
    .from(c)
    .where(and(eq(c.orgId, orgId), eq(c.id, conversationId)));
  return row ? conversationDTO(row) : null;
}

/** Até 100 mensagens, em ordem cronológica; `before` pagina para trás. */
export async function listWhatsappMessages(
  db: Db,
  orgId: string,
  conversationId: string,
  options: { before?: Date; limit?: number } = {},
) {
  const m = schema.whatsappMessages;
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 100);
  const rows = await db
    .select()
    .from(m)
    .where(
      and(
        eq(m.orgId, orgId),
        eq(m.conversationId, conversationId),
        options.before ? lt(m.sentAt, options.before) : undefined,
      ),
    )
    .orderBy(desc(m.sentAt), desc(m.createdAt))
    .limit(limit);
  return rows.reverse().map(messageDTO);
}

/** R9: zera as não lidas só aqui; nenhuma confirmação de leitura vai para o WhatsApp. */
export async function markWhatsappConversationRead(
  db: Db,
  orgId: string,
  conversationId: string,
) {
  const c = schema.whatsappConversations;
  const rows = await db
    .update(c)
    .set({ unreadCount: 0 })
    .where(and(eq(c.orgId, orgId), eq(c.id, conversationId)))
    .returning({ id: c.id });
  return rows.length > 0;
}
