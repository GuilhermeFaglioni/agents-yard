/**
 * WhatsApp · fatia 1 (docs/specs/whatsapp/01-pareamento-recebimento.md). Rotas do dono (R9) e o
 * webhook do provedor com token na URL (R6). O número é pessoal: tudo é só do dono da org.
 */
import { type Db, newId, schema } from '@agents-yard/db';
import {
  applyWhatsappEvents,
  buildWhatsappDigest,
  cancelWhatsappOutbox,
  deleteWhatsappInstance,
  ensureWhatsappInstance,
  findWhatsappInstanceByWebhook,
  getWhatsappConversation,
  getWhatsappInstance,
  isValidTimeZone,
  listWhatsappConversations,
  listWhatsappMessages,
  listWhatsappOutbox,
  localDateAndHour,
  markWhatsappConversationRead,
  normalizeWhatsappWebhook,
  queueWhatsappMessage,
  searchWhatsappMessages,
  setWhatsappGroupTitles,
  setWhatsappInstanceStatus,
  updateWhatsappConversationSettings,
  WHATSAPP_MEDIA_MAX_BYTES,
  type WhatsappMediaStore,
  WhatsappOutboxError,
  type WhatsappProvider,
  WhatsappProviderError,
  type WhatsappSendLimits,
  type WhatsappTranscriber,
  whatsappContactNotesFor,
  whatsappConversationDTO,
  whatsappMediaKey,
  whatsappMediaKindOf,
} from '@agents-yard/engine';
import type { Embedder } from '@agents-yard/providers';
import { and, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { EventReference } from '../realtime/events';

export type WhatsappRouteDeps = {
  provider: WhatsappProvider;
  /** Endereço em que o provedor alcança este servidor (no compose, `http://server:3000`). */
  webhookBaseUrl: string;
  /** GUI-54 (R3): limites de envio; sem valor, o padrão do engine. */
  limits?: WhatsappSendLimits;
  /** GUI-54 (R5): pede ao worker para rodar a fila agora, sem esperar o próximo ciclo. */
  kick?: () => void;
  /** GUI-56 (R2): onde ficam os arquivos; sem ele, nada é baixado nem enviado. */
  media?: WhatsappMediaStore;
  /** GUI-56 (R3): transcritor local; sem ele, áudio fica sem texto. */
  transcriber?: WhatsappTranscriber | null;
};

/** GUI-56 (R5): tipos aceitos no envio pela tela. SVG e HTML ficam de fora (rodam script). */
export const WHATSAPP_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);
/** Mostrados dentro da página; o resto só baixa. */
const INLINE_MIMES =
  /^(image\/(jpeg|png|webp|gif)|audio\/[a-z0-9.+-]+|video\/(mp4|webm|3gpp))$/;
const safeFileName = (name: string) =>
  Array.from(name, (ch) =>
    ch.charCodeAt(0) < 32 || '"\\/'.includes(ch) ? '_' : ch,
  )
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'arquivo';

type Kit = {
  db: Db;
  requireOwner(orgId: string, userId: string): Promise<{ id: string }>;
  HttpError: new (status: number, code: string, message: string) => Error;
  publish(event: EventReference): Promise<void>;
  /** GUI-56 (R6): embedder da busca semântica. */
  embedder?: Embedder;
};

export const WHATSAPP_WEBHOOK_MAX_BYTES = 1024 * 1024;
const WEBHOOK_PER_MINUTE = 600;
/** Acima disso, um aviso só, sem conversa, para a tela recarregar a lista. */
const MAX_CONVERSATION_EVENTS = 20;

export function registerWhatsappRoutes(
  app: Hono<{ Variables: { session: { user: { id: string } } } }>,
  kit: Kit,
  deps: WhatsappRouteDeps | undefined,
) {
  const { db, requireOwner, HttpError } = kit;
  const secretsKey = () => process.env.SECRETS_KEY;
  const owner = async (c: {
    req: { param(name: string): string };
    get(key: 'session'): { user: { id: string } };
  }) => {
    const orgId = c.req.param('orgId');
    await requireOwner(orgId, c.get('session').user.id);
    return orgId;
  };
  const ownerMember = async (c: {
    req: { param(name: string): string };
    get(key: 'session'): { user: { id: string } };
  }) => {
    const orgId = c.req.param('orgId');
    const member = await requireOwner(orgId, c.get('session').user.id);
    return { orgId, memberId: member.id };
  };
  const outboxCall = async <T>(run: () => Promise<T>) => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof WhatsappOutboxError) {
        const status =
          error.code === 'not_found'
            ? 404
            : error.code === 'rate_limited'
              ? 429
              : error.code === 'not_cancelable'
                ? 409
                : 400;
        throw new HttpError(status, error.code, error.message);
      }
      throw error;
    }
  };
  const configured = () => {
    if (!deps)
      throw new HttpError(
        503,
        'whatsapp_unconfigured',
        'WhatsApp is not configured on this server',
      );
    return deps;
  };
  const providerCall = async <T>(run: () => Promise<T>) => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof WhatsappProviderError)
        throw new HttpError(502, 'whatsapp_provider_error', error.message);
      throw error;
    }
  };
  const announce = async (
    orgId: string,
    conversationIds: string[],
    connectionChanged: boolean,
  ) => {
    const refs: (string | null)[] =
      conversationIds.length > MAX_CONVERSATION_EVENTS
        ? [null]
        : [...conversationIds, ...(connectionChanged ? [null] : [])];
    for (const conversationId of refs) {
      try {
        await kit.publish({ type: 'whatsapp.updated', orgId, conversationId });
      } catch (error) {
        console.error('whatsapp realtime publish failed', error);
      }
    }
  };

  /** Nome dos grupos vem do provedor, fora de transação; falha só vai para o log. */
  const syncGroupTitles = async (
    orgId: string,
    instanceName: string,
    only?: string[],
  ) => {
    if (!deps) return;
    const { provider } = deps;
    try {
      const groups = only
        ? (
            await Promise.all(
              only
                .slice(0, 5)
                .map((jid) => provider.groupInfo(instanceName, jid)),
            )
          ).flatMap((group) => (group ? [group] : []))
        : await provider.fetchGroups(instanceName);
      const changed = await setWhatsappGroupTitles(db, orgId, groups);
      if (changed.length) await announce(orgId, changed, false);
    } catch (error) {
      console.error('whatsapp group titles sync failed', error);
    }
  };

  // R6: webhook público. Token na URL porque o whatsmiau recusa cabeçalho próprio em http.
  const hits = new Map<string, { windowStart: number; count: number }>();
  app.post(
    '/whatsapp/webhook/:instanceId/:token',
    bodyLimit({
      maxSize: WHATSAPP_WEBHOOK_MAX_BYTES,
      onError: (c) =>
        c.json(
          {
            error: {
              code: 'payload_too_large',
              message: 'Webhook body is too large',
            },
          },
          413,
        ),
    }),
    async (c) => {
      const notFound = () =>
        c.json(
          { error: { code: 'not_found', message: 'Webhook not found' } },
          404,
        );
      if (!deps) return notFound();
      const instance = await findWhatsappInstanceByWebhook(
        db,
        c.req.param('instanceId'),
        c.req.param('token'),
        secretsKey(),
      );
      if (!instance) return notFound();
      const now = Date.now();
      const slot = hits.get(instance.id);
      if (!slot || now - slot.windowStart >= 60_000)
        hits.set(instance.id, { windowStart: now, count: 1 });
      else if (++slot.count > WEBHOOK_PER_MINUTE) {
        c.header(
          'Retry-After',
          String(
            Math.max(1, Math.ceil((slot.windowStart + 60_000 - now) / 1000)),
          ),
        );
        return c.json(
          {
            error: {
              code: 'rate_limited',
              message: 'Webhook request limit exceeded',
            },
          },
          429,
        );
      }
      let payload: unknown;
      try {
        payload = await c.req.json();
      } catch {
        return c.json(
          {
            error: {
              code: 'invalid_json',
              message: 'Webhook body must be JSON',
            },
          },
          400,
        );
      }
      const events = normalizeWhatsappWebhook(payload);
      const result = await applyWhatsappEvents(db, instance.orgId, events);
      await announce(
        instance.orgId,
        result.conversationIds,
        result.connectionChanged,
      );
      if (
        events.some(
          (event) => event.type === 'connection' && event.state === 'connected',
        )
      )
        void syncGroupTitles(instance.orgId, instance.instanceName);
      else if (result.untitledGroups.length)
        void syncGroupTitles(
          instance.orgId,
          instance.instanceName,
          result.untitledGroups,
        );
      // GUI-55 (R5): mensagens que precisam do dono viram push (só ids).
      for (const item of result.attention.slice(0, MAX_CONVERSATION_EVENTS))
        await kit
          .publish({
            type: 'whatsapp.attention',
            orgId: instance.orgId,
            ...item,
          })
          .catch((error) =>
            console.error('whatsapp attention publish failed', error),
          );
      return c.json({ ok: true });
    },
  );

  app.get('/api/orgs/:orgId/whatsapp', async (c) => {
    const orgId = await owner(c);
    const empty = { phoneJid: null, profileName: null };
    if (!deps) return c.json({ state: 'unconfigured', ...empty });
    let instance = await getWhatsappInstance(db, orgId);
    if (!instance) return c.json({ state: 'none', ...empty });
    if (instance.status === 'connecting') {
      // O webhook de conexão pode se perder; enquanto pareia, confere no provedor.
      const live = await deps.provider
        .status(instance.instanceName)
        .catch(() => null);
      if (live && live !== 'connecting') {
        await setWhatsappInstanceStatus(db, orgId, live);
        instance = (await getWhatsappInstance(db, orgId)) ?? instance;
        if (live === 'connected')
          void syncGroupTitles(orgId, instance.instanceName);
      }
    }
    return c.json({
      state: instance.status,
      phoneJid: instance.phoneJid,
      profileName: instance.profileName,
    });
  });

  app.post('/api/orgs/:orgId/whatsapp/connect', async (c) => {
    const orgId = await owner(c);
    const { provider, webhookBaseUrl } = configured();
    const ensured = await ensureWhatsappInstance(db, {
      orgId,
      provider: provider.name,
      secretsKey: secretsKey(),
      webhookBaseUrl,
    });
    const name = ensured.instance.instanceName;
    const create = () =>
      providerCall(() =>
        provider.createInstance({
          instanceName: name,
          webhookUrl: ensured.webhookUrl,
        }),
      );
    if (ensured.created) {
      try {
        await create();
      } catch (error) {
        await deleteWhatsappInstance(db, orgId);
        throw error;
      }
    }
    let result: Awaited<ReturnType<WhatsappProvider['connect']>>;
    try {
      result = await provider.connect(name);
    } catch (error) {
      // O provedor perdeu a instância (volume apagado): recria com o mesmo webhook.
      if (!(error instanceof WhatsappProviderError)) throw error;
      if (error.status !== 404)
        throw new HttpError(502, 'whatsapp_provider_error', error.message);
      await create();
      result = await providerCall(() => provider.connect(name));
    }
    await setWhatsappInstanceStatus(
      db,
      orgId,
      result.connected ? 'connected' : 'connecting',
    );
    await announce(orgId, [], true);
    if (result.connected) void syncGroupTitles(orgId, name);
    return c.json(result);
  });

  app.post('/api/orgs/:orgId/whatsapp/logout', async (c) => {
    const orgId = await owner(c);
    const { provider } = configured();
    const instance = await getWhatsappInstance(db, orgId);
    if (!instance)
      throw new HttpError(404, 'not_found', 'WhatsApp is not connected');
    try {
      await provider.logout(instance.instanceName);
    } catch (error) {
      // Já desconectado ou provedor fora do ar: a sessão local fica desligada do mesmo jeito.
      if (!(error instanceof WhatsappProviderError)) throw error;
    }
    await setWhatsappInstanceStatus(db, orgId, 'disconnected');
    await announce(orgId, [], true);
    return c.json({ ok: true });
  });

  app.get('/api/orgs/:orgId/whatsapp/conversations', async (c) => {
    const orgId = await owner(c);
    return c.json({
      conversations: await listWhatsappConversations(db, orgId),
    });
  });

  app.get(
    '/api/orgs/:orgId/whatsapp/conversations/:conversationId/messages',
    async (c) => {
      const orgId = await owner(c);
      const conversation = await getWhatsappConversation(
        db,
        orgId,
        c.req.param('conversationId'),
      );
      if (!conversation)
        throw new HttpError(404, 'not_found', 'Conversation not found');
      const beforeRaw = c.req.query('before');
      const before = beforeRaw ? new Date(beforeRaw) : undefined;
      if (before && Number.isNaN(before.getTime()))
        throw new HttpError(400, 'invalid_before', 'Invalid before cursor');
      return c.json({
        conversation,
        contactNotes: conversation.isGroup
          ? null
          : await whatsappContactNotesFor(db, orgId, conversation.jid),
        messages: await listWhatsappMessages(
          db,
          orgId,
          conversation.id,
          before ? { before } : {},
        ),
      });
    },
  );

  app.post(
    '/api/orgs/:orgId/whatsapp/conversations/:conversationId/read',
    async (c) => {
      const orgId = await owner(c);
      const conversationId = c.req.param('conversationId');
      if (!(await markWhatsappConversationRead(db, orgId, conversationId)))
        throw new HttpError(404, 'not_found', 'Conversation not found');
      await announce(orgId, [conversationId], false);
      return c.json({ ok: true });
    },
  );

  // GUI-54 (R7): dono da conversa, acesso dos agentes e memória do contato.
  app.patch(
    '/api/orgs/:orgId/whatsapp/conversations/:conversationId',
    async (c) => {
      const orgId = await owner(c);
      const body = (await c.req.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw new HttpError(400, 'invalid_body', 'Body must be an object');
      const allowed = [
        'ownerKind',
        'ownerAgentId',
        'agentAccess',
        'contactNotes',
        'isPrivate',
      ];
      if (body.isPrivate !== undefined && typeof body.isPrivate !== 'boolean')
        throw new HttpError(400, 'invalid_body', 'Invalid isPrivate');
      if (Object.keys(body).some((key) => !allowed.includes(key)))
        throw new HttpError(400, 'invalid_body', 'Unknown field');
      const pick = <T extends string>(key: string, values: readonly T[]) => {
        const value = body[key];
        if (value === undefined) return undefined;
        if (typeof value !== 'string' || !values.includes(value as T))
          throw new HttpError(400, 'invalid_body', `Invalid ${key}`);
        return value as T;
      };
      const notes = body.contactNotes;
      if (notes !== undefined && notes !== null && typeof notes !== 'string')
        throw new HttpError(400, 'invalid_body', 'Invalid contactNotes');
      const ownerAgentId = body.ownerAgentId;
      if (
        ownerAgentId !== undefined &&
        ownerAgentId !== null &&
        typeof ownerAgentId !== 'string'
      )
        throw new HttpError(400, 'invalid_body', 'Invalid ownerAgentId');
      const ownerKind = pick('ownerKind', ['none', 'me', 'agent'] as const);
      const agentAccess = pick('agentAccess', [
        'none',
        'approval',
        'auto',
      ] as const);
      const updated = await outboxCall(() =>
        updateWhatsappConversationSettings(
          db,
          orgId,
          c.req.param('conversationId'),
          {
            ...(ownerKind ? { ownerKind } : {}),
            ...(ownerAgentId !== undefined ? { ownerAgentId } : {}),
            ...(agentAccess ? { agentAccess } : {}),
            ...(notes !== undefined
              ? { contactNotes: notes as string | null }
              : {}),
            ...(typeof body.isPrivate === 'boolean'
              ? { isPrivate: body.isPrivate }
              : {}),
          },
        ),
      );
      await announce(orgId, [updated.id], false);
      return c.json({ conversation: whatsappConversationDTO(updated) });
    },
  );

  // GUI-54 (R12): envio pela tela, agora ou agendado.
  app.post(
    '/api/orgs/:orgId/whatsapp/conversations/:conversationId/messages',
    async (c) => {
      const { orgId, memberId } = await ownerMember(c);
      configured();
      const body = (await c.req.json().catch(() => null)) as {
        text?: unknown;
        scheduledAt?: unknown;
      } | null;
      if (!body) throw new HttpError(400, 'invalid_body', 'Body must be JSON');
      let scheduledAt: Date | undefined;
      if (body.scheduledAt !== undefined && body.scheduledAt !== null) {
        if (typeof body.scheduledAt !== 'string')
          throw new HttpError(400, 'invalid_schedule', 'Invalid schedule');
        scheduledAt = new Date(body.scheduledAt);
        if (Number.isNaN(scheduledAt.getTime()))
          throw new HttpError(400, 'invalid_schedule', 'Invalid schedule');
      }
      const queued = await outboxCall(() =>
        queueWhatsappMessage(db, {
          orgId,
          conversationId: c.req.param('conversationId'),
          text: body.text,
          origin: 'member',
          memberId,
          ...(scheduledAt ? { scheduledAt } : {}),
          ...(deps?.limits ? { limits: deps.limits } : {}),
        }),
      );
      deps?.kick?.();
      await announce(orgId, [queued.conversationId], false);
      return c.json({ outbox: queued }, 201);
    },
  );

  // GUI-56 (R5): imagem, documento ou áudio pela tela, em JSON com base64 (até 16 MiB).
  app.post(
    '/api/orgs/:orgId/whatsapp/conversations/:conversationId/media',
    bodyLimit({
      maxSize: Math.ceil((WHATSAPP_MEDIA_MAX_BYTES * 4) / 3) + 64 * 1024,
      onError: () => {
        throw new HttpError(
          413,
          'media_too_large',
          'File is larger than 16 MiB',
        );
      },
    }),
    async (c) => {
      const { orgId, memberId } = await ownerMember(c);
      const store = configured().media;
      if (!store)
        throw new HttpError(
          503,
          'media_unconfigured',
          'WhatsApp media is not configured',
        );
      const body = (await c.req.json().catch(() => null)) as {
        fileName?: unknown;
        mime?: unknown;
        data?: unknown;
        caption?: unknown;
      } | null;
      if (
        !body ||
        typeof body.data !== 'string' ||
        typeof body.mime !== 'string'
      )
        throw new HttpError(
          400,
          'invalid_body',
          'fileName, mime and data are required',
        );
      const mime = body.mime.split(';')[0]!.trim().toLowerCase();
      if (!WHATSAPP_UPLOAD_MIMES.has(mime))
        throw new HttpError(
          415,
          'unsupported_media',
          'This file type cannot be sent',
        );
      const data = new Uint8Array(
        Buffer.from(body.data.replace(/^data:[^,]*,/, ''), 'base64'),
      );
      if (!data.byteLength)
        throw new HttpError(400, 'invalid_media', 'Empty file');
      if (data.byteLength > WHATSAPP_MEDIA_MAX_BYTES)
        throw new HttpError(
          413,
          'media_too_large',
          'File is larger than 16 MiB',
        );
      const conversation = await getWhatsappConversation(
        db,
        orgId,
        c.req.param('conversationId'),
      );
      if (!conversation)
        throw new HttpError(404, 'not_found', 'Conversation not found');
      const fileName = safeFileName(
        typeof body.fileName === 'string' ? body.fileName : '',
      );
      const key = whatsappMediaKey(orgId, newId());
      await store.put(key, data);
      const queued = await outboxCall(() =>
        queueWhatsappMessage(db, {
          orgId,
          conversationId: conversation.id,
          text: typeof body.caption === 'string' ? body.caption : '',
          origin: 'member',
          memberId,
          media: {
            key,
            kind: whatsappMediaKindOf(mime),
            mime,
            fileName,
            size: data.byteLength,
          },
          ...(deps?.limits ? { limits: deps.limits } : {}),
        }),
      ).catch(async (error) => {
        await store.remove(key);
        throw error;
      });
      deps?.kick?.();
      await announce(orgId, [queued.conversationId], false);
      return c.json({ outbox: queued }, 201);
    },
  );

  // GUI-56 (R2): o arquivo de uma mensagem, só para o dono.
  app.get('/api/orgs/:orgId/whatsapp/messages/:messageId/media', async (c) => {
    const orgId = await owner(c);
    const m = schema.whatsappMessages;
    const [row] = await db
      .select()
      .from(m)
      .where(and(eq(m.orgId, orgId), eq(m.id, c.req.param('messageId'))));
    const store = deps?.media;
    if (!row || row.mediaStatus !== 'stored' || !row.mediaKey || !store)
      throw new HttpError(404, 'not_found', 'Media not found');
    const data = await store.get(row.mediaKey);
    if (!data) throw new HttpError(404, 'not_found', 'Media not found');
    const mime = row.mediaMime ?? 'application/octet-stream';
    const inline = INLINE_MIMES.test(mime);
    const name = safeFileName(row.mediaFileName ?? `whatsapp-${row.kind}`);
    return new Response(Buffer.from(data), {
      headers: {
        'content-type': inline ? mime : 'application/octet-stream',
        'content-length': String(data.byteLength),
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'cache-control': 'private, max-age=3600',
      },
    });
  });

  // GUI-56 (R6): busca por assunto (sem conversas privadas) e por palavra (todas, só no banco).
  app.get('/api/orgs/:orgId/whatsapp/search', async (c) => {
    const orgId = await owner(c);
    const query = (c.req.query('q') ?? '').trim();
    if (query.length < 2) return c.json({ results: [] });
    return c.json({
      results: await searchWhatsappMessages(db, kit.embedder ?? null, {
        orgId,
        query,
        limit: 20,
        includePrivate: true,
      }),
    });
  });

  app.get(
    '/api/orgs/:orgId/whatsapp/conversations/:conversationId/outbox',
    async (c) => {
      const orgId = await owner(c);
      return c.json({
        outbox: await listWhatsappOutbox(
          db,
          orgId,
          c.req.param('conversationId'),
        ),
      });
    },
  );

  app.delete('/api/orgs/:orgId/whatsapp/outbox/:outboxId', async (c) => {
    const orgId = await owner(c);
    const canceled = await outboxCall(() =>
      cancelWhatsappOutbox(db, orgId, c.req.param('outboxId')),
    );
    await announce(orgId, [canceled.conversationId], false);
    return c.json({ outbox: canceled });
  });

  // GUI-55 (R6, R7): resumo do dia, no fuso da org, e a hora em que ele fica pronto.
  const orgTimeZone = async (orgId: string) => {
    const [org] = await db
      .select({ timezone: schema.organizations.timezone })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId));
    return org?.timezone && isValidTimeZone(org.timezone)
      ? org.timezone
      : 'UTC';
  };
  app.get('/api/orgs/:orgId/whatsapp/digest', async (c) => {
    const orgId = await owner(c);
    const timeZone = await orgTimeZone(orgId);
    const now = localDateAndHour(new Date(), timeZone);
    const date = c.req.query('date') ?? now.date;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(Date.parse(`${date}T00:00:00Z`))
    )
      throw new HttpError(400, 'invalid_date', 'Date must be YYYY-MM-DD');
    const instance = await getWhatsappInstance(db, orgId);
    const digestHour = instance?.digestHour ?? 20;
    const digest = await buildWhatsappDigest(db, orgId, { date, timeZone });
    return c.json({
      ...digest,
      digestHour,
      ready: date < now.date || (date === now.date && now.hour >= digestHour),
    });
  });

  app.patch('/api/orgs/:orgId/whatsapp/settings', async (c) => {
    const orgId = await owner(c);
    const body = (await c.req.json().catch(() => null)) as {
      digestHour?: unknown;
    } | null;
    const hour = body?.digestHour;
    if (
      typeof hour !== 'number' ||
      !Number.isInteger(hour) ||
      hour < 0 ||
      hour > 23
    )
      throw new HttpError(400, 'invalid_body', 'digestHour must be 0 to 23');
    const [updated] = await db
      .update(schema.whatsappInstances)
      .set({ digestHour: hour, updatedAt: new Date() })
      .where(eq(schema.whatsappInstances.orgId, orgId))
      .returning({ digestHour: schema.whatsappInstances.digestHour });
    if (!updated)
      throw new HttpError(404, 'not_found', 'WhatsApp is not connected');
    return c.json(updated);
  });
}
