/**
 * Rotas de notificações push (spec passo-12/16, R8). Inscrição por dispositivo (endpoint), com as escolhas
 * do que notificar. Só endpoints `https` em push services conhecidos (anti-SSRF).
 */
import { isIP } from 'node:net';
import { type Db, newId, schema } from '@agents-yard/db';
import { and, eq } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { PushPayload } from './payload';
import type { PushTarget, SendResult, VapidConfig } from './webpush';

export type PushRouteDeps = {
  config: VapidConfig;
  /** Hosts extras de push service (`PUSH_EXTRA_HOSTS`), exatos ou `*.dominio`. */
  extraHosts?: string[];
  send: (
    target: PushTarget,
    payload: PushPayload,
    options: { topic: string; urgency: 'normal' | 'high' },
  ) => Promise<SendResult>;
};

type Kit = {
  db: Db;
  requireOrg(
    orgId: string,
    userId: string,
  ): Promise<{ id: string; role: string }>;
  HttpError: new (status: number, code: string, message: string) => Error;
};

const KNOWN_HOSTS = [
  'fcm.googleapis.com',
  '*.push.services.mozilla.com',
  '*.notify.windows.com',
  '*.push.apple.com',
];

function hostMatches(host: string, pattern: string) {
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  if (p.startsWith('*.'))
    return host.endsWith(p.slice(1)) && host.length > p.length - 1;
  return host === p;
}

/** Endpoint aceito: `https`, sem porta, sem usuário, sem IP, num host de push conhecido ou configurado. */
export function isAllowedPushEndpoint(
  endpoint: string,
  extraHosts: readonly string[],
): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password)
    return false;
  const host = url.hostname.toLowerCase();
  if (!host || isIP(host.replace(/^\[|\]$/g, ''))) return false;
  return [...KNOWN_HOSTS, ...extraHosts].some((p) => hostMatches(host, p));
}

const base64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/);
const prefsInput = z
  .object({
    approval: z.boolean(),
    blocked: z.boolean(),
    done: z.boolean(),
    whatsapp: z.boolean(),
    preview: z.boolean(),
  })
  .partial()
  .strict();
const subscribeInput = z
  .object({
    subscription: z.object({
      endpoint: z.string().min(1).max(2048),
      keys: z.object({ p256dh: base64url, auth: base64url }),
    }),
    locale: z.enum(['pt-BR', 'en-US']),
    prefs: prefsInput.optional(),
  })
  .strict();
const endpointInput = z
  .object({ endpoint: z.string().min(1).max(2048) })
  .strict();

type Row = typeof schema.pushSubscriptions.$inferSelect;
const dto = (row: Row) => ({
  subscription: {
    endpoint: row.endpoint,
    locale: row.locale,
    prefs: {
      approval: row.notifyApproval,
      blocked: row.notifyBlocked,
      done: row.notifyDone,
      whatsapp: row.notifyWhatsapp,
      preview: row.showPreview,
    },
  },
});
const prefColumns = (prefs: z.infer<typeof prefsInput> | undefined) => ({
  ...(prefs?.approval !== undefined ? { notifyApproval: prefs.approval } : {}),
  ...(prefs?.blocked !== undefined ? { notifyBlocked: prefs.blocked } : {}),
  ...(prefs?.done !== undefined ? { notifyDone: prefs.done } : {}),
  ...(prefs?.whatsapp !== undefined ? { notifyWhatsapp: prefs.whatsapp } : {}),
  ...(prefs?.preview !== undefined ? { showPreview: prefs.preview } : {}),
});
const DEFAULT_PREFS = {
  notifyApproval: true,
  notifyBlocked: true,
  notifyDone: true,
  notifyWhatsapp: true,
  showPreview: true,
};
const keyBytes = (s: string) => Buffer.from(s, 'base64url');

export function registerPushRoutes(
  app: Hono<{ Variables: { session: { user: { id: string } } } }>,
  kit: Kit,
  deps: PushRouteDeps,
) {
  const { db, requireOrg, HttpError } = kit;
  const extraHosts = deps.extraHosts ?? [];
  const requireEnabled = () => {
    if (!deps.config.enabled)
      throw new HttpError(
        503,
        'push_disabled',
        'Push notifications are not configured on this server',
      );
  };
  const ownRow = async (memberId: string, endpoint: string) => {
    const [row] = await db
      .select()
      .from(schema.pushSubscriptions)
      .where(
        and(
          eq(schema.pushSubscriptions.endpoint, endpoint),
          eq(schema.pushSubscriptions.memberId, memberId),
        ),
      );
    return row;
  };

  app.get('/api/push/config', (c) =>
    c.json(
      deps.config.enabled
        ? { enabled: true, publicKey: deps.config.keys.publicKey }
        : { enabled: false, publicKey: null },
    ),
  );

  app.put('/api/orgs/:orgId/push/subscription', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    requireEnabled();
    const body = subscribeInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(
        400,
        'invalid_subscription',
        'Invalid push subscription',
      );
    const { subscription, locale, prefs } = body.data;
    if (!isAllowedPushEndpoint(subscription.endpoint, extraHosts))
      throw new HttpError(
        400,
        'invalid_endpoint',
        'Push endpoint is not an accepted push service',
      );
    const p256dh = keyBytes(subscription.keys.p256dh);
    if (
      p256dh.length !== 65 ||
      p256dh[0] !== 4 ||
      keyBytes(subscription.keys.auth).length !== 16
    )
      throw new HttpError(
        400,
        'invalid_subscription',
        'Invalid push subscription keys',
      );
    const row = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.endpoint, subscription.endpoint))
        .for('update');
      const common = {
        orgId,
        memberId: member.id,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        locale,
        updatedAt: new Date(),
      };
      if (!existing) {
        const [created] = await tx
          .insert(schema.pushSubscriptions)
          .values({
            id: newId(),
            endpoint: subscription.endpoint,
            ...common,
            ...DEFAULT_PREFS,
            ...prefColumns(prefs),
          })
          .returning();
        return created;
      }
      // Outro membro no mesmo aparelho: as escolhas do anterior não passam para o novo dono.
      const sameOwner =
        existing.memberId === member.id && existing.orgId === orgId;
      const [updated] = await tx
        .update(schema.pushSubscriptions)
        .set({
          ...common,
          ...(sameOwner ? {} : DEFAULT_PREFS),
          ...prefColumns(prefs),
        })
        .where(eq(schema.pushSubscriptions.id, existing.id))
        .returning();
      return updated;
    });
    if (!row) throw new Error('Push subscription was not saved');
    return c.json(dto(row));
  });

  app.get('/api/orgs/:orgId/push/subscription', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    requireEnabled();
    const endpoint = c.req.query('endpoint') ?? '';
    const row = endpoint ? await ownRow(member.id, endpoint) : undefined;
    if (!row)
      throw new HttpError(404, 'not_found', 'Push subscription not found');
    return c.json(dto(row));
  });

  app.delete('/api/orgs/:orgId/push/subscription', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    const body = endpointInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid endpoint');
    await db
      .delete(schema.pushSubscriptions)
      .where(
        and(
          eq(schema.pushSubscriptions.endpoint, body.data.endpoint),
          eq(schema.pushSubscriptions.memberId, member.id),
        ),
      );
    return c.body(null, 204);
  });

  app.post('/api/orgs/:orgId/push/test', async (c) => {
    const orgId = c.req.param('orgId');
    const member = await requireOrg(orgId, c.get('session').user.id);
    requireEnabled();
    const body = endpointInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      throw new HttpError(400, 'invalid_body', 'Invalid endpoint');
    const row = await ownRow(member.id, body.data.endpoint);
    if (!row)
      throw new HttpError(404, 'not_found', 'Push subscription not found');
    const payload: PushPayload = {
      v: 1,
      kind: 'test',
      tag: 'test',
      url: '/settings?tab=notifications',
      locale: row.locale === 'en-US' ? 'en-US' : 'pt-BR',
    };
    const sent = await deps.send(row, payload, {
      topic: 'test',
      urgency: 'normal',
    });
    if (sent.result === 'gone') {
      await db
        .delete(schema.pushSubscriptions)
        .where(eq(schema.pushSubscriptions.id, row.id));
      throw new HttpError(
        410,
        'subscription_gone',
        'The browser no longer accepts this subscription',
      );
    }
    if (sent.result !== 'ok')
      throw new HttpError(
        502,
        'push_failed',
        'The push service rejected the notification',
      );
    return c.json({ ok: true });
  });
}
