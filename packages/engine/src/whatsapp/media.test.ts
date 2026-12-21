import { afterEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schema } from '@agents-yard/db';
import { createHashEmbedder } from '@agents-yard/providers';
import { and, eq } from 'drizzle-orm';
import { createEngineFixture } from '../test-utils';
import {
  createFakeWhatsappTranscriber,
  createLocalWhatsappMediaStore,
  createMemoryWhatsappMediaStore,
  processWhatsappMedia,
  whatsappMediaKey,
} from './media';
import { normalizeWhatsappWebhook } from './normalize';
import {
  processWhatsappAgentReplies,
  processWhatsappOutbox,
  queueWhatsappMessage,
  updateWhatsappConversationSettings,
} from './outbox';
import { createFakeWhatsappProvider } from './provider-fake';
import { searchWhatsappMessages } from './search';
import {
  applyWhatsappEvents,
  ensureWhatsappInstance,
  listWhatsappConversations,
  listWhatsappMessages,
} from './store';
import type { WhatsappIncomingMessage } from './types';

// WhatsApp · fatia 4 (docs/specs/whatsapp/04-midia-audio-busca.md): mídia, transcrição e busca.
const secretsKey = randomBytes(32).toString('base64');
const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const ana = '5531999990000@s.whatsapp.net';
const bytes = (text: string) => new TextEncoder().encode(text);
function msg(
  id: string,
  extra: Partial<WhatsappIncomingMessage> = {},
): WhatsappIncomingMessage {
  return {
    jid: ana,
    id,
    fromMe: false,
    isGroup: false,
    senderJid: ana,
    senderName: 'Ana',
    kind: 'text',
    body: `mensagem ${id}`,
    sentAt: new Date(),
    status: null,
    ...extra,
  };
}
const voice = (id: string) =>
  msg(id, {
    kind: 'audio',
    body: '',
    media: { mime: 'audio/ogg', fileName: null, size: 2048, voice: true },
  });
const pub = (f: { events: unknown[] }) => ({
  publish(event: unknown) {
    f.events.push(event);
  },
});

async function setup() {
  const f = await createEngineFixture();
  fixtures.push(f);
  const provider = createFakeWhatsappProvider();
  const store = createMemoryWhatsappMediaStore();
  const transcriber = createFakeWhatsappTranscriber();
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
  await applyWhatsappEvents(f.db, f.orgId, [
    { type: 'message', history: false, message: msg('IN1') },
  ]);
  const [conversation] = await listWhatsappConversations(f.db, f.orgId);
  return {
    ...f,
    provider,
    store,
    transcriber,
    conversationId: conversation!.id,
  };
}

describe('webhook com mídia', () => {
  it('A1: lê tipo, nome, tamanho e se é nota de voz, sem a URL cifrada', () => {
    const [event] = normalizeWhatsappWebhook({
      event: 'messages.upsert',
      data: {
        key: { remoteJid: ana, id: 'AUD1', fromMe: false },
        messageTimestamp: 1797800000,
        message: {
          audioMessage: {
            mimetype: 'audio/ogg; codecs=opus',
            fileLength: '4096',
            ptt: true,
            url: 'https://mmg/x.enc',
          },
        },
      },
    });
    expect(event).toMatchObject({
      type: 'message',
      message: {
        kind: 'audio',
        media: { mime: 'audio/ogg', size: 4096, voice: true, fileName: null },
      },
    });
    expect(JSON.stringify(event)).not.toContain('mmg');
  });
});

describe('ciclo de mídia', () => {
  it('A2 e A3: baixa o áudio, guarda fora do banco e a transcrição aparece com o texto', async () => {
    const f = await setup();
    f.provider.media.set('AUD1', {
      data: bytes('pode trazer o bolo de cenoura amanhã'),
      mime: 'audio/ogg',
      fileName: null,
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history: false, message: voice('AUD1') },
    ]);
    let [, audio] = await listWhatsappMessages(f.db, f.orgId, f.conversationId);
    expect(audio).toMatchObject({
      kind: 'audio',
      media: { status: 'pending' },
      transcriptStatus: 'pending',
    });

    const result = await processWhatsappMedia({
      ...f,
      transcriber: f.transcriber,
    });
    [, audio] = await listWhatsappMessages(f.db, f.orgId, f.conversationId);
    expect(audio).toMatchObject({
      media: { status: 'stored', mime: 'audio/ogg', size: 37 },
      transcript: 'pode trazer o bolo de cenoura amanhã',
      transcriptStatus: 'done',
    });
    expect(
      f.store.files.get(whatsappMediaKey(f.orgId, audio!.id)),
    ).toBeDefined();
    expect(result.touched).toEqual([
      { orgId: f.orgId, conversationIds: [f.conversationId] },
    ]);
  });

  it('A3: sem transcritor configurado o áudio fica com o arquivo e sem texto', async () => {
    const f = await setup();
    f.provider.media.set('AUD2', {
      data: bytes('x'),
      mime: 'audio/ogg',
      fileName: null,
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history: false, message: voice('AUD2') },
    ]);
    await processWhatsappMedia({
      db: f.db,
      provider: f.provider,
      store: f.store,
    });
    const [, audio] = await listWhatsappMessages(
      f.db,
      f.orgId,
      f.conversationId,
    );
    expect(audio).toMatchObject({
      media: { status: 'stored' },
      transcript: null,
      transcriptStatus: 'unavailable',
    });
  });

  it('A2: arquivo grande demais não é guardado; falha repetida desiste depois de 3 tentativas', async () => {
    const f = await setup();
    f.provider.media.set('IMG1', {
      data: new Uint8Array(32),
      mime: 'image/jpeg',
      fileName: null,
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('IMG1', {
          kind: 'image',
          body: 'olha',
          media: { mime: 'image/jpeg', fileName: null, size: 32, voice: false },
        }),
      },
      {
        type: 'message',
        history: false,
        message: msg('DOC1', {
          kind: 'document',
          body: 'nota.pdf',
          media: {
            mime: 'application/pdf',
            fileName: 'nota.pdf',
            size: 10,
            voice: false,
          },
        }),
      },
    ]);
    for (let i = 0; i < 3; i++)
      await processWhatsappMedia({ ...f, maxBytes: 16 });
    const rows = await listWhatsappMessages(f.db, f.orgId, f.conversationId);
    expect(rows.map((r) => [r.kind, r.media?.status])).toEqual([
      ['text', undefined],
      ['image', 'too_large'],
      ['document', 'failed'],
    ]);
    expect(f.store.files.size).toBe(0);
  });

  it('A2: histórico importado não baixa nada', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history: true, message: voice('OLD1') },
    ]);
    const [, audio] = await listWhatsappMessages(
      f.db,
      f.orgId,
      f.conversationId,
    );
    expect(audio).toMatchObject({
      media: { status: 'none', mime: 'audio/ogg' },
      transcriptStatus: null,
    });
  });

  it('A2: o disco local recusa chave fora da pasta', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ay-media-'));
    try {
      const store = createLocalWhatsappMediaStore(dir);
      await store.put('org1/msg1', bytes('oi'));
      expect(new TextDecoder().decode((await store.get('org1/msg1'))!)).toBe(
        'oi',
      );
      expect(await store.get('org1/nada')).toBeNull();
      await expect(store.put('../fora/x', bytes('x'))).rejects.toThrow();
      await store.remove('org1/msg1');
      expect(await store.get('org1/msg1')).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('agente e áudio', () => {
  it('A4: a resposta do agente espera a transcrição e lê o que foi dito', async () => {
    const f = await setup();
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      ownerKind: 'agent',
      ownerAgentId: f.yardieId,
    });
    f.provider.media.set('AUD3', {
      data: bytes('a reunião mudou para quinta'),
      mime: 'audio/ogg',
      fileName: null,
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      { type: 'message', history: false, message: voice('AUD3') },
    ]);
    const later = () => new Date(Date.now() + 10_000);
    expect(
      await processWhatsappAgentReplies({ ...f, events: pub(f), now: later() }),
    ).toEqual([]);
    await processWhatsappMedia({ ...f, transcriber: f.transcriber });
    const [taskId] = await processWhatsappAgentReplies({
      ...f,
      events: pub(f),
      now: later(),
    });
    const [task] = await f.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId!));
    expect(task?.eventContext).toContain(
      '(áudio transcrito) a reunião mudou para quinta',
    );
  });
});

describe('envio de mídia', () => {
  it('A5: imagem enviada pela tela sai pelo provedor com legenda e vira mensagem nossa', async () => {
    const f = await setup();
    const key = whatsappMediaKey(f.orgId, 'up1');
    await f.store.put(key, new Uint8Array(512));
    const queued = await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: 'a foto do recibo',
      origin: 'member',
      memberId: f.memberId,
      media: {
        key,
        kind: 'image',
        mime: 'image/png',
        fileName: 'recibo.png',
        size: 512,
      },
    });
    expect(queued).toMatchObject({
      kind: 'media',
      media: { kind: 'image', fileName: 'recibo.png' },
    });
    await processWhatsappOutbox({
      db: f.db,
      provider: f.provider,
      media: f.store,
    });
    expect(f.provider.sentMedia).toEqual([
      expect.objectContaining({
        jid: ana,
        kind: 'image',
        mime: 'image/png',
        size: 512,
        caption: 'a foto do recibo',
      }),
    ]);
    const rows = await listWhatsappMessages(f.db, f.orgId, f.conversationId);
    expect(rows.at(-1)).toMatchObject({
      fromMe: true,
      kind: 'image',
      media: { status: 'stored', fileName: 'recibo.png' },
    });
    const [conversation] = await listWhatsappConversations(f.db, f.orgId);
    expect(conversation?.lastMessagePreview).toBe('a foto do recibo');
  });

  it('A5: sem o arquivo no disco o envio falha com motivo e nada sai', async () => {
    const f = await setup();
    await queueWhatsappMessage(f.db, {
      orgId: f.orgId,
      conversationId: f.conversationId,
      text: '',
      origin: 'member',
      media: {
        key: whatsappMediaKey(f.orgId, 'sumiu'),
        kind: 'document',
        mime: 'application/pdf',
        fileName: 'a.pdf',
        size: 3,
      },
    });
    await processWhatsappOutbox({
      db: f.db,
      provider: f.provider,
      media: f.store,
    });
    const [row] = await f.db
      .select()
      .from(schema.whatsappOutbox)
      .where(eq(schema.whatsappOutbox.kind, 'media'));
    expect([row?.status, row?.errorCode]).toEqual(['failed', 'media_missing']);
    expect(f.provider.sentMedia).toEqual([]);
  });
});

describe('busca', () => {
  const embedder = createHashEmbedder();
  it('A6: acha pelo assunto, inclusive o que foi dito em áudio, e diz de onde veio', async () => {
    const f = await setup();
    f.provider.media.set('AUD4', {
      data: bytes('o orçamento da reforma da cozinha ficou em doze mil'),
      mime: 'audio/ogg',
      fileName: null,
    });
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('T1', { body: 'vamos ao cinema sábado?' }),
      },
      { type: 'message', history: false, message: voice('AUD4') },
    ]);
    await processWhatsappMedia({ ...f, transcriber: f.transcriber });
    const byWord = await searchWhatsappMessages(f.db, embedder, {
      orgId: f.orgId,
      query: 'reforma',
    });
    expect(byWord[0]).toMatchObject({
      conversationId: f.conversationId,
      kind: 'audio',
      fromTranscript: true,
    });
    expect(byWord[0]?.snippet).toContain('reforma da cozinha');
    const bySense = await searchWhatsappMessages(f.db, embedder, {
      orgId: f.orgId,
      query: 'orçamento cozinha',
    });
    expect(bySense.map((h) => h.kind)).toContain('audio');
    const chunks = await f.db
      .select()
      .from(schema.semanticChunks)
      .where(eq(schema.semanticChunks.sourceKind, 'whatsapp_message'));
    expect(chunks.length).toBeGreaterThan(0);
  });

  it('A7: conversa privada sai do índice e só a tela do dono acha por palavra', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('T2', { body: 'o resultado do exame saiu' }),
      },
    ]);
    await searchWhatsappMessages(f.db, embedder, {
      orgId: f.orgId,
      query: 'exame',
    });
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      isPrivate: true,
    });
    const chunks = await f.db
      .select()
      .from(schema.semanticChunks)
      .where(
        and(
          eq(schema.semanticChunks.orgId, f.orgId),
          eq(schema.semanticChunks.sourceKind, 'whatsapp_message'),
        ),
      );
    expect(chunks).toEqual([]);
    expect(
      await searchWhatsappMessages(f.db, embedder, {
        orgId: f.orgId,
        query: 'exame',
      }),
    ).toEqual([]);
    const owner = await searchWhatsappMessages(f.db, null, {
      orgId: f.orgId,
      query: 'exame',
      includePrivate: true,
    });
    expect(owner.map((h) => h.match)).toEqual(['text']);
  });

  it('A8: agentOnly fica nas conversas liberadas para agentes', async () => {
    const f = await setup();
    await applyWhatsappEvents(f.db, f.orgId, [
      {
        type: 'message',
        history: false,
        message: msg('T3', { body: 'senha do wifi da casa' }),
      },
    ]);
    expect(
      await searchWhatsappMessages(f.db, embedder, {
        orgId: f.orgId,
        query: 'wifi',
        agentOnly: true,
      }),
    ).toEqual([]);
    await updateWhatsappConversationSettings(f.db, f.orgId, f.conversationId, {
      agentAccess: 'approval',
    });
    expect(
      (
        await searchWhatsappMessages(f.db, embedder, {
          orgId: f.orgId,
          query: 'wifi',
          agentOnly: true,
        })
      ).length,
    ).toBeGreaterThan(0);
  });
});
