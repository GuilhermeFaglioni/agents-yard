/**
 * GUI-62 (docs/specs/whatsapp/05-caixa-de-atendimento.md, R1 e R4). Ganchos da caixa de atendimento
 * chamados dentro das transações do webhook e da fila de envio. Sem dependência de `store` ou `outbox`.
 */
import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, eq, isNull } from 'drizzle-orm';

type Tx = Pick<Db, 'select' | 'insert' | 'update'>;
type ConversationRow = typeof schema.whatsappConversations.$inferSelect;

/** Prazo padrão quando a org ainda não tem instância (não deve acontecer no webhook). */
export const WHATSAPP_DEFAULT_SLA_MINUTES = 30;

export async function whatsappSlaMinutes(tx: Tx, orgId: string) {
  const [row] = await tx
    .select({ minutes: schema.whatsappInstances.responseSlaMinutes })
    .from(schema.whatsappInstances)
    .where(eq(schema.whatsappInstances.orgId, orgId));
  return row?.minutes ?? WHATSAPP_DEFAULT_SLA_MINUTES;
}

/**
 * R1: mensagem ao vivo do contato. Conversa fora da caixa ou resolvida abre ciclo novo; esperando volta
 * a aberta no mesmo ciclo. O prazo só começa se não houver um correndo (R4).
 */
export async function noteWhatsappInboxInbound(
  tx: Tx,
  conversation: Pick<ConversationRow, 'id' | 'orgId' | 'isGroup' | 'isPrivate'>,
  at: Date,
  slaMinutes: number,
) {
  if (conversation.isGroup || conversation.isPrivate) return;
  const c = schema.whatsappConversations;
  const [current] = await tx
    .select({
      inboxStatus: c.inboxStatus,
      inboxCycleId: c.inboxCycleId,
      responseDueAt: c.responseDueAt,
    })
    .from(c)
    .where(eq(c.id, conversation.id));
  if (!current) return;
  const due = new Date(Date.now() + slaMinutes * 60_000);
  if (!current.inboxStatus || current.inboxStatus === 'resolved') {
    const cycleId = newId();
    await tx.insert(schema.whatsappInboxCycles).values({
      id: cycleId,
      orgId: conversation.orgId,
      conversationId: conversation.id,
      openedAt: at,
    });
    await tx
      .update(c)
      .set({
        inboxStatus: 'open',
        inboxCycleId: cycleId,
        responseDueAt: due,
        slaAlertedAt: null,
      })
      .where(eq(c.id, conversation.id));
    return;
  }
  await tx
    .update(c)
    .set({
      inboxStatus: 'open',
      ...(current.responseDueAt
        ? {}
        : { responseDueAt: due, slaAlertedAt: null }),
    })
    .where(eq(c.id, conversation.id));
}

/** R4: resposta que saiu (pela tela, pelo agente ou pelo celular) limpa o prazo e marca o ciclo. */
export async function noteWhatsappInboxReply(
  tx: Tx,
  conversationId: string,
  by: 'member' | 'agent',
  at: Date,
) {
  const c = schema.whatsappConversations;
  const [current] = await tx
    .select({ inboxCycleId: c.inboxCycleId, inboxStatus: c.inboxStatus })
    .from(c)
    .where(eq(c.id, conversationId));
  if (!current?.inboxStatus) return;
  await tx
    .update(c)
    .set({ responseDueAt: null, slaAlertedAt: null })
    .where(eq(c.id, conversationId));
  if (!current.inboxCycleId) return;
  const cy = schema.whatsappInboxCycles;
  await tx
    .update(cy)
    .set(by === 'agent' ? { agentReplied: true } : { memberReplied: true })
    .where(and(eq(cy.id, current.inboxCycleId), isNull(cy.resolvedAt)));
  await tx
    .update(cy)
    .set({ firstResponseAt: at, firstResponseBy: by })
    .where(
      and(
        eq(cy.id, current.inboxCycleId),
        isNull(cy.firstResponseAt),
        isNull(cy.resolvedAt),
      ),
    );
}
