/**
 * WhatsApp · fatia 1 (docs/specs/whatsapp/01-pareamento-recebimento.md). Rotas do dono (R9) e o
 * webhook do provedor com token na URL (R6). O número é pessoal: tudo é só do dono da org.
 */
import type { Db } from '@agents-yard/db';
import {
  applyWhatsappEvents,
  deleteWhatsappInstance,
  ensureWhatsappInstance,
  findWhatsappInstanceByWebhook,
  getWhatsappConversation,
  getWhatsappInstance,
  listWhatsappConversations,
  listWhatsappMessages,
  markWhatsappConversationRead,
  normalizeWhatsappWebhook,
  setWhatsappInstanceStatus,
  type WhatsappProvider,
  WhatsappProviderError,
} from '@agents-yard/engine';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { EventReference } from '../realtime/events';

export type WhatsappRouteDeps = {
  provider: WhatsappProvider;
  /** Endereço em que o provedor alcança este servidor (no compose, `http://server:3000`). */
  webhookBaseUrl: string;
};

type Kit = {
  db: Db;
  requireOwner(orgId: string, userId: string): Promise<unknown>;
  HttpError: new (status: number, code: string, message: string) => Error;
  publish(event: EventReference): Promise<void>;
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
      const result = await applyWhatsappEvents(
        db,
        instance.orgId,
        normalizeWhatsappWebhook(payload),
      );
      await announce(
        instance.orgId,
        result.conversationIds,
        result.connectionChanged,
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
}
