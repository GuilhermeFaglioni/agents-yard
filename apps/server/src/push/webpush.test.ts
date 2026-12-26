import { describe, expect, it } from 'bun:test';
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  randomBytes,
  verify,
} from 'node:crypto';
import {
  encryptPayload,
  generateVapidKeys,
  parseVapidConfig,
  sendPush,
  vapidAuthorization,
} from './webpush';

const b64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
const text = (b: Uint8Array) => Buffer.from(b).toString('base64url');

/** Lado do navegador (RFC 8291): decifra o corpo aes128gcm com a chave privada da inscrição. */
function decrypt(body: Uint8Array, uaPrivate: Buffer, auth: Buffer) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf[20] as number;
  const asPublic = buf.subarray(21, 21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(asPublic);
  const ikm = Buffer.from(
    hkdfSync(
      'sha256',
      secret,
      auth,
      Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]),
      32,
    ),
  );
  const cek = Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      salt,
      Buffer.from('Content-Encoding: aes128gcm\0'),
      16,
    ),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const ct = buf.subarray(21 + idlen);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([
    d.update(ct.subarray(0, ct.length - 16)),
    d.final(),
  ]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString('utf8');
}

describe('Web Push com node:crypto (spec passo-12/16)', () => {
  it('A7: encryptPayload reproduz o vetor do Apêndice A da RFC 8291', () => {
    const body = encryptPayload(
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      {
        salt: b64u('DGv6ra1nlYgDCS1FRnbzlw'),
        serverPrivateKey: b64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
      },
    );
    expect(text(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('A7: generateVapidKeys produz chave pública P-256 de 65 bytes e privada de 32', () => {
    const k = generateVapidKeys();
    expect(b64u(k.publicKey)).toHaveLength(65);
    expect(b64u(k.publicKey)[0]).toBe(4);
    expect(b64u(k.privateKey)).toHaveLength(32);
    expect(generateVapidKeys().privateKey).not.toBe(k.privateKey);
  });

  it('A7: o JWT do VAPID verifica com a chave pública e tem aud, exp e sub', () => {
    const k = generateVapidKeys();
    const now = new Date('2026-12-17T10:00:00Z');
    const header = vapidAuthorization(
      'https://fcm.googleapis.com/fcm/send/abc:def',
      { ...k, subject: 'mailto:ops@example.com' },
      now,
    );
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match?.[2]).toBe(k.publicKey);
    const [h, c, s] = (match?.[1] ?? '').split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      typ: 'JWT',
      alg: 'ES256',
    });
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('mailto:ops@example.com');
    expect(claims.exp).toBe(now.getTime() / 1000 + 12 * 3600);
    const pub = b64u(k.publicKey);
    const key = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: text(pub.slice(1, 33)),
        y: text(pub.slice(33)),
      },
      format: 'jwk',
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${c}`),
        { key, dsaEncoding: 'ieee-p1363' },
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
  });

  it('A7: parseVapidConfig liga só com as três variáveis válidas e coerentes', () => {
    const k = generateVapidKeys();
    const other = generateVapidKeys();
    const ok = {
      VAPID_PUBLIC_KEY: k.publicKey,
      VAPID_PRIVATE_KEY: k.privateKey,
      VAPID_SUBJECT: 'https://yard.example',
    };
    expect(parseVapidConfig(ok)).toEqual({
      enabled: true,
      keys: {
        publicKey: k.publicKey,
        privateKey: k.privateKey,
        subject: 'https://yard.example',
      },
    });
    expect(parseVapidConfig({})).toEqual({ enabled: false, reason: 'missing' });
    expect(parseVapidConfig({ VAPID_PUBLIC_KEY: k.publicKey })).toEqual({
      enabled: false,
      reason: 'partial',
    });
    expect(
      parseVapidConfig({ ...ok, VAPID_PRIVATE_KEY: other.privateKey }),
    ).toEqual({ enabled: false, reason: 'invalid_key' });
    expect(parseVapidConfig({ ...ok, VAPID_PUBLIC_KEY: 'curta' })).toEqual({
      enabled: false,
      reason: 'invalid_key',
    });
    expect(
      parseVapidConfig({ ...ok, VAPID_SUBJECT: 'ops@example.com' }),
    ).toEqual({ enabled: false, reason: 'invalid_subject' });
    expect(
      parseVapidConfig({ ...ok, VAPID_SUBJECT: 'mailto:ops@example.com' })
        .enabled,
    ).toBe(true);
  });

  it('A7: sendPush envia POST cifrado com cabeçalhos do Web Push e o navegador consegue decifrar', async () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const sub = {
      endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/xyz',
      p256dh: ua.getPublicKey().toString('base64url'),
      auth: auth.toString('base64url'),
    };
    const keys = { ...generateVapidKeys(), subject: 'mailto:ops@example.com' };
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const result = await sendPush(
      sub,
      { v: 1, kind: 'done' },
      {
        keys,
        ttl: 3600,
        urgency: 'high',
        topic: 'done:t1',
        fetch: (async (url: string, init: RequestInit) => {
          calls.push({ url, init });
          return new Response(null, { status: 201 });
        }) as typeof fetch,
      },
    );
    expect(result).toEqual({ result: 'ok', status: 201 });
    const { url, init } = calls[0] as { url: string; init: RequestInit };
    expect(url).toBe(sub.endpoint);
    expect(init.method).toBe('POST');
    const h = init.headers as Record<string, string>;
    expect(h['content-encoding']).toBe('aes128gcm');
    expect(h['content-type']).toBe('application/octet-stream');
    expect(h.ttl).toBe('3600');
    expect(h.urgency).toBe('high');
    expect(h.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(h.authorization).toStartWith('vapid t=');
    expect(
      JSON.parse(decrypt(init.body as Uint8Array, ua.getPrivateKey(), auth)),
    ).toEqual({ v: 1, kind: 'done' });
  });

  it('A7: 404 e 410 viram gone; outros erros e falha de rede viram error', async () => {
    const keys = { ...generateVapidKeys(), subject: 'mailto:ops@example.com' };
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const sub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/x',
      p256dh: ua.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    };
    const answer = (status: number) =>
      (async () => new Response(null, { status })) as unknown as typeof fetch;
    expect(await sendPush(sub, {}, { keys, fetch: answer(404) })).toEqual({
      result: 'gone',
      status: 404,
    });
    expect(await sendPush(sub, {}, { keys, fetch: answer(410) })).toEqual({
      result: 'gone',
      status: 410,
    });
    expect(await sendPush(sub, {}, { keys, fetch: answer(429) })).toEqual({
      result: 'error',
      status: 429,
    });
    const broken = (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    expect(await sendPush(sub, {}, { keys, fetch: broken })).toEqual({
      result: 'error',
    });
  });
});
