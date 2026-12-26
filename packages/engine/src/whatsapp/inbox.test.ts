import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createEngineFixture } from '../test-utils';
import {
  addWhatsappInboxNote,
  buildWhatsappInboxSummary,
  deleteWhatsappInboxNote,
  listWhatsappInbox,
  listWhatsappInboxNotes,
  processWhatsappInboxDeadlines,
  setWhatsappResponseSla,
  updateWhatsappInbox,
  WhatsappInboxError,
  whatsappInboxAccess,
  whatsappInboxMetrics,
} from './inbox';
import {
  processWhatsappAgentReplies,
  processWhatsappOutbox,
  queueWhatsappMessage,
} from './outbox';
import { createFakeWhatsappProvider } from './provider-fake';
import { applyWhatsappEvents, ensureWhatsappInstance } from './store';
import type { WhatsappIncomingMessage } from './types';

// GUI-62 (docs/specs/whatsapp/05-caixa-de-atendimento.md): fila, responsáveis, prazos, notas e métricas.
const secretsKey = randomBytes(32).toString('base64');
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const ana = '5531999990000@s.whatsapp.net';
const grupo = '120363000000000000@g.us';
let seq = 0;
function msg(extra: Partial<WhatsappIncomingMessage> = {}) {
  seq += 1;
  return {
    jid: ana,
    id: `M${seq}`,
    fromMe: false,
    isGroup: false,
    senderJid: ana,
    senderName: 'Ana',
    kind: 'text',
    body: `mensagem ${seq}`,
    sentAt: new Date(),
    status: null,
    ...extra,
  } satisfies WhatsappIncomingMessage;
}
const pub = (f: { events: unknown[] }) => ({
  publish(event: unknown) {
    f.events.push(event);
  },
});
const owner = (f: { memberId: string }) => ({
  memberId: f.memberId,
  isOwner: true,
});

async function setup() {
  const f = await createEngineFixture();
  fixtures.push(f);
  const provider = createFakeWhatsappProvider();
  const { instance } = await ensureWhatsappInstance(f.db, {
    orgId: f.orgId,
    provider: 'fake',
    secretsKey,
    webhookBaseUrl: 'http://server:3000',
  });
  await provider.createInstance({
    instanceName: instance.instanceName,
    webhookUrl: 'x',
  });
  provider.setState(instance.instanceName, 'connected');
  await f.db
    .update(schema.whatsappInstances)
    .set({ status: 'connected', phoneJid: '5531000@s.whatsapp.net' })
    .where(eq(schema.whatsappInstances.id, instance.id));
  const receive = async (
    extra: Partial<WhatsappIncomingMessage> = {},
    history = false,
  ) =>
    applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history, message: msg(extra) },
    ]);
  const conversationOf = async (jid = ana) => {
    const [row] = await f.db
      .select()
      .from(schema.whatsappConversations)
      .where(eq(schema.whatsappConversations.jid, jid));
    return row!;
  };
  const cycles = async (conversationId: string) =>
    f.db
      .select()
      .from(schema.whatsappInboxCycles)
      .where(eq(schema.whatsappInboxCycles.conversationId, conversationId));
  return { ...f, provider, receive, conversationOf, cycles };
}

describe('entrada na fila', () => {
  it('A1: mensagem ao vivo do contato abre o atendimento com prazo; grupo, privada e histórico ficam fora', async () => {
    const f = await setup();
    await setWhatsappResponseSla(f.db, f.orgId, 15);
    const before = Date.now();
    await f.receive();
    const conversation = await f.conversationOf();
    expect(conversation.inboxStatus).toBe('open');
    expect(conversation.inboxCycleId).toBeTruthy();
    const due = conversation.responseDueAt!.getTime();
    expect(due).toBeGreaterThanOrEqual(before + 15 * 60_000 - 1000);
    expect(due).toBeLessThanOrEqual(Date.now() + 15 * 60_000 + 1000);
    expect(await f.cycles(conversation.id)).toHaveLength(1);

    await f.receive({ jid: grupo, isGroup: true, senderJid: ana });
    expect((await f.conversationOf(grupo)).inboxStatus).toBeNull();

    const bia = '5531988880000@s.whatsapp.net';
    await f.receive({ jid: bia, senderJid: bia }, true);
    expect((await f.conversationOf(bia)).inboxStatus).toBeNull();

    const caio = '5531977770000@s.whatsapp.net';
    await f.receive({ jid: caio, senderJid: caio }, true);
    await f.db
      .update(schema.whatsappConversations)
      .set({ isPrivate: true })
      .where(eq(schema.whatsappConversations.jid, caio));
    await f.receive({ jid: caio, senderJid: caio });
    expect((await f.conversationOf(caio)).inboxStatus).toBeNull();

    const items = await listWhatsappInbox(f.db, f.orgId, { filter: 'open' });
    expect(items.map((i) => i.id)).toEqual([conversation.id]);
    expect(items[0]?.inbox).toMatchObject({ status: 'open', assignee: null });
  });

  it('A2: esperando volta a aberta no mesmo ciclo; resolvida abre ciclo novo', async () => {
    const f = await setup();
    await f.receive();
    const { id } = await f.conversationOf();
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { status: 'waiting' },
      owner(f),
    );
    const waiting = await f.conversationOf();
    expect(waiting.inboxStatus).toBe('waiting');
    expect(waiting.responseDueAt).toBeNull();
    await f.receive();
    const reopened = await f.conversationOf();
    expect(reopened.inboxStatus).toBe('open');
    expect(reopened.inboxCycleId).toBe(waiting.inboxCycleId);
    expect(reopened.responseDueAt).not.toBeNull();

    await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { status: 'resolved' },
      owner(f),
    );
    await f.receive();
    const again = await f.conversationOf();
    expect(again.inboxStatus).toBe('open');
    expect(again.inboxCycleId).not.toBe(waiting.inboxCycleId);
    expect(await f.cycles(id)).toHaveLength(2);
  });
});

describe('atribuição', () => {
  it('A3: pessoa tira o agente e cancela os envios dele; agente vira dono da conversa; fora da org é recusado', async () => {
    const f = await setup();
    await f.receive();
    const { id } = await f.conversationOf();
    const toAgent = await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { assignee: { kind: 'agent', agentId: f.yardieId } },
      owner(f),
    );
    expect(toAgent.inbox.assignee).toMatchObject({
      kind: 'agent',
      agentId: f.yardieId,
    });
    let row = await f.conversationOf();
    expect(row).toMatchObject({
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
      agentAccess: 'approval',
      assigneeMemberId: null,
    });
    const pending = await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: id,
      text: 'Oi Ana!',
      origin: 'agent',
      agentId: f.yardieId,
      scheduledAt: new Date(Date.now() + 3_600_000),
    });

    const toMember = await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { assignee: { kind: 'member', memberId: f.outsiderMemberId } },
      owner(f),
    );
    expect(toMember.inbox.assignee).toMatchObject({
      kind: 'member',
      memberId: f.outsiderMemberId,
    });
    row = await f.conversationOf();
    expect(row).toMatchObject({
      ownerKind: 'me',
      ownerAgentId: null,
      assigneeMemberId: f.outsiderMemberId,
    });
    const [outbox] = await f.db
      .select()
      .from(schema.whatsappOutbox)
      .where(eq(schema.whatsappOutbox.id, pending.id));
    expect(outbox?.status).toBe('canceled');

    await updateWhatsappInbox(f.db, f.orgId, id, { assignee: null }, owner(f));
    row = await f.conversationOf();
    expect(row).toMatchObject({ ownerKind: 'none', assigneeMemberId: null });

    const [stranger] = await f.db
      .select()
      .from(schema.members)
      .where(eq(schema.members.orgId, f.otherOrgId));
    await expect(
      updateWhatsappInbox(
        f.db,
        f.orgId,
        id,
        {
          assignee: {
            kind: 'member',
            memberId: stranger?.id ?? 'nao-existe',
          },
        },
        owner(f),
      ),
    ).rejects.toMatchObject({ code: 'invalid_assignee' });
    // Agente apagado não recebe conversa.
    await f.db
      .update(schema.agents)
      .set({ deletedAt: new Date() })
      .where(eq(schema.agents.id, f.outsiderAgentId));
    await expect(
      updateWhatsappInbox(
        f.db,
        f.orgId,
        id,
        { assignee: { kind: 'agent', agentId: f.outsiderAgentId } },
        owner(f),
      ),
    ).rejects.toBeInstanceOf(WhatsappInboxError);
  });
});

describe('prazo', () => {
  it('A4: a primeira resposta limpa o prazo e fica no ciclo; resposta pelo celular conta como pessoa', async () => {
    const f = await setup();
    await f.receive();
    const { id } = await f.conversationOf();
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: id,
      text: 'Bom dia! Já vejo.',
      origin: 'agent',
      agentId: f.yardieId,
    });
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    let row = await f.conversationOf();
    expect(row.responseDueAt).toBeNull();
    let [cycle] = await f.cycles(id);
    expect(cycle).toMatchObject({
      firstResponseBy: 'agent',
      agentReplied: true,
    });
    expect(cycle?.firstResponseAt).not.toBeNull();

    // Novo ciclo, resposta pelo celular (fromMe ao vivo, fora da fila).
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { status: 'resolved' },
      owner(f),
    );
    await f.receive();
    row = await f.conversationOf();
    expect(row.responseDueAt).not.toBeNull();
    await f.receive({ fromMe: true, senderJid: '5531000@s.whatsapp.net' });
    row = await f.conversationOf();
    expect(row.responseDueAt).toBeNull();
    const all = await f.cycles(id);
    cycle = all.find((c) => c.id === row.inboxCycleId);
    expect(cycle).toMatchObject({
      firstResponseBy: 'member',
      memberReplied: true,
    });
  });

  it('A5: prazo vencido alerta uma vez o responsável certo; esperando cliente não alerta', async () => {
    const f = await setup();
    await setWhatsappResponseSla(f.db, f.orgId, 1);
    await f.receive();
    const { id } = await f.conversationOf();
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { assignee: { kind: 'member', memberId: f.outsiderMemberId } },
      owner(f),
    );
    const later = new Date(Date.now() + 2 * 60_000);
    expect(
      await processWhatsappInboxDeadlines({ db: f.db, now: new Date() }),
    ).toEqual([]);
    const alerts = await processWhatsappInboxDeadlines({
      db: f.db,
      now: later,
    });
    expect(alerts).toEqual([
      {
        orgId: f.orgId,
        conversationId: id,
        memberIds: [f.outsiderMemberId],
      },
    ]);
    expect(
      await processWhatsappInboxDeadlines({ db: f.db, now: later }),
    ).toEqual([]);
    const overdue = await listWhatsappInbox(f.db, f.orgId, {
      filter: 'overdue',
      now: later,
    });
    expect(overdue.map((i) => i.id)).toEqual([id]);
    expect(overdue[0]?.inbox.overdue).toBe(true);

    // Sem responsável pessoa: o alerta vai aos donos da org.
    const bia = '5531988880000@s.whatsapp.net';
    await f.receive({ jid: bia, senderJid: bia });
    const biaRow = await f.conversationOf(bia);
    const toOwners = await processWhatsappInboxDeadlines({
      db: f.db,
      now: later,
    });
    expect(toOwners).toEqual([
      { orgId: f.orgId, conversationId: biaRow.id, memberIds: [f.memberId] },
    ]);

    const caio = '5531977770000@s.whatsapp.net';
    await f.receive({ jid: caio, senderJid: caio });
    const caioRow = await f.conversationOf(caio);
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      caioRow.id,
      { status: 'waiting' },
      owner(f),
    );
    expect(
      await processWhatsappInboxDeadlines({ db: f.db, now: later }),
    ).toEqual([]);
  });
});

describe('notas e etiquetas', () => {
  it('A6: nota interna nunca vira envio nem entra no histórico do agente', async () => {
    const f = await setup();
    await f.receive({ body: 'Quero o orçamento' });
    const { id } = await f.conversationOf();
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { assignee: { kind: 'agent', agentId: f.yardieId } },
      owner(f),
    );
    const note = await addWhatsappInboxNote(
      f.db,
      f.orgId,
      id,
      { body: 'NOTA-SECRETA: cliente pediu desconto antes' },
      owner(f),
    );
    expect(note.body).toContain('NOTA-SECRETA');
    await f.receive({ body: 'E aí?' });
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    const outbox = await f.db.select().from(schema.whatsappOutbox);
    expect(outbox).toEqual([]);
    expect(f.provider.sent).toEqual([]);
    const taskIds = await processWhatsappAgentReplies({
      ...f,
      events: pub(f),
      now: new Date(Date.now() + 20_000),
    });
    expect(taskIds).toHaveLength(1);
    const [task] = await f.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskIds[0]!));
    expect(task?.eventContext).toContain('E aí?');
    expect(task?.eventContext).not.toContain('NOTA-SECRETA');
    const messages = await f.db.select().from(schema.whatsappMessages);
    expect(messages.some((m) => m.body.includes('NOTA-SECRETA'))).toBe(false);

    expect(await listWhatsappInboxNotes(f.db, f.orgId, id)).toHaveLength(1);
    // Outro membro não apaga a nota de quem escreveu; o dono apaga.
    await expect(
      deleteWhatsappInboxNote(f.db, f.orgId, id, note.id, {
        memberId: f.outsiderMemberId,
        isOwner: false,
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await deleteWhatsappInboxNote(f.db, f.orgId, id, note.id, owner(f));
    expect(await listWhatsappInboxNotes(f.db, f.orgId, id)).toEqual([]);
    await expect(
      addWhatsappInboxNote(f.db, f.orgId, id, { body: '   ' }, owner(f)),
    ).rejects.toMatchObject({ code: 'invalid_note' });
  });

  it('A7: etiquetas inválidas, repetidas ou demais são recusadas', async () => {
    const f = await setup();
    await f.receive();
    const { id } = await f.conversationOf();
    const ok = await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { tags: [' orçamento ', 'urgente'] },
      owner(f),
    );
    expect(ok.inbox.tags).toEqual(['orçamento', 'urgente']);
    for (const tags of [
      ['a', 'A'],
      [''],
      ['x'.repeat(33)],
      Array.from({ length: 11 }, (_, i) => `t${i}`),
      [42 as unknown as string],
    ])
      await expect(
        updateWhatsappInbox(f.db, f.orgId, id, { tags }, owner(f)),
      ).rejects.toMatchObject({ code: 'invalid_tags' });
  });
});

describe('resolver e métricas', () => {
  it('A8: resolver grava o resumo, fecha o ciclo e registra quem resolveu', async () => {
    const f = await setup();
    await f.receive({ body: 'Vocês entregam no sábado?' });
    const { id } = await f.conversationOf();
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: id,
      text: 'Entregamos sim, até as 14h.',
      origin: 'agent',
      agentId: f.yardieId,
    });
    await processWhatsappOutbox({ db: f.db, provider: f.provider });
    const resolved = await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { status: 'resolved' },
      owner(f),
    );
    expect(resolved.inbox.status).toBe('resolved');
    expect(resolved.inbox.summary).toContain('Vocês entregam no sábado?');
    expect(resolved.inbox.summary).toContain('Entregamos sim');
    const [cycle] = await f.cycles(id);
    expect(cycle?.resolvedAt).not.toBeNull();
    expect(cycle).toMatchObject({
      resolvedByMemberId: f.memberId,
      resolvedByAgentOnly: true,
    });
    expect((await f.conversationOf()).responseDueAt).toBeNull();
  });

  it('A8: o resumo por regra cita pedido, resposta, mensagens e tempo', () => {
    const summary = buildWhatsappInboxSummary({
      lang: 'pt-BR',
      firstContact: 'Preciso de um orçamento',
      lastReply: 'Mandei o PDF',
      messageCount: 4,
      firstResponseMs: 5 * 60_000,
      agentOnly: false,
    });
    expect(summary).toContain('Preciso de um orçamento');
    expect(summary).toContain('Mandei o PDF');
    expect(summary).toContain('4');
    expect(summary).toContain('5 min');
  });

  it('A9: métricas calculam a primeira resposta e a taxa de resolução pelo agente', async () => {
    const f = await setup();
    const t0 = new Date(Date.now() - 3_600_000);
    const conversationIds: string[] = [];
    for (const [jid, minutes, by] of [
      ['5531911110000@s.whatsapp.net', 2, 'agent'],
      ['5531922220000@s.whatsapp.net', 10, 'member'],
      ['5531933330000@s.whatsapp.net', 6, 'agent'],
    ] as const) {
      await f.receive({ jid, senderJid: jid, sentAt: t0 });
      const row = await f.conversationOf(jid);
      conversationIds.push(row.id);
      await f.db
        .update(schema.whatsappInboxCycles)
        .set({
          openedAt: t0,
          firstResponseAt: new Date(t0.getTime() + minutes * 60_000),
          firstResponseBy: by,
          agentReplied: by === 'agent',
          memberReplied: by === 'member',
        })
        .where(eq(schema.whatsappInboxCycles.id, row.inboxCycleId!));
    }
    for (const id of conversationIds.slice(0, 2))
      await updateWhatsappInbox(
        f.db,
        f.orgId,
        id,
        { status: 'resolved' },
        owner(f),
      );
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      conversationIds[2]!,
      { status: 'waiting' },
      owner(f),
    );
    const metrics = await whatsappInboxMetrics(f.db, f.orgId, { days: 7 });
    expect(metrics.firstResponseAvgMs).toBe(6 * 60_000);
    expect(metrics.firstResponseMedianMs).toBe(6 * 60_000);
    expect(metrics.resolved).toBe(2);
    expect(metrics.resolvedByAgent).toBe(1);
    expect(metrics.agentResolutionRate).toBe(0.5);
    expect(metrics).toMatchObject({ open: 0, waiting: 1 });
  });
});

describe('acesso', () => {
  it('A10: membro não dono só vê e mexe nas conversas dele e não atribui', async () => {
    const f = await setup();
    await f.receive();
    const bia = '5531988880000@s.whatsapp.net';
    await f.receive({ jid: bia, senderJid: bia });
    const { id } = await f.conversationOf();
    const member = { memberId: f.outsiderMemberId, isOwner: false };
    expect(await whatsappInboxAccess(f.db, f.orgId, id, member)).toBe(false);
    await expect(
      updateWhatsappInbox(f.db, f.orgId, id, { status: 'waiting' }, member),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { assignee: { kind: 'member', memberId: f.outsiderMemberId } },
      owner(f),
    );
    expect(await whatsappInboxAccess(f.db, f.orgId, id, member)).toBe(true);
    const mine = await listWhatsappInbox(f.db, f.orgId, {
      filter: 'open',
      restrictToMemberId: f.outsiderMemberId,
    });
    expect(mine.map((i) => i.id)).toEqual([id]);
    const updated = await updateWhatsappInbox(
      f.db,
      f.orgId,
      id,
      { status: 'waiting', tags: ['vip'] },
      member,
    );
    expect(updated.inbox).toMatchObject({ status: 'waiting', tags: ['vip'] });
    await expect(
      updateWhatsappInbox(f.db, f.orgId, id, { assignee: null }, member),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await addWhatsappInboxNote(f.db, f.orgId, id, { body: 'liguei' }, member);
    expect(await listWhatsappInboxNotes(f.db, f.orgId, id)).toHaveLength(1);
  });
});
