/**
 * Web Push self-host só com `node:crypto` (spec passo-12/16, R7): cifragem `aes128gcm` (RFC 8291 + RFC 8188)
 * e identificação VAPID com JWT ES256 (RFC 8292). Sem pacote externo; o teste usa o vetor da RFC 8291.
 */
import {
  createCipheriv,
  createECDH,
  createHash,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

export type VapidKeys = {
  /** Chave pública P-256 sem compressão (65 bytes), base64url. */
  publicKey: string;
  /** Escalar privado (32 bytes), base64url. */
  privateKey: string;
  /** `mailto:` ou `https:` de contato, exigido pelos push services. */
  subject: string;
};
export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type SendResult = { result: 'ok' | 'gone' | 'error'; status?: number };

const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const fromB64u = (s: string) => Buffer.from(s, 'base64url');
const RECORD_SIZE = 4096;

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  let priv = ecdh.getPrivateKey();
  // O escalar pode vir com menos de 32 bytes; completa com zeros à esquerda.
  if (priv.length < 32)
    priv = Buffer.concat([Buffer.alloc(32 - priv.length), priv]);
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(priv) };
}

function publicFromPrivate(privateKey: Uint8Array): Buffer {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(privateKey);
  return ecdh.getPublicKey();
}

export type VapidConfig =
  | { enabled: true; keys: VapidKeys }
  | {
      enabled: false;
      reason: 'missing' | 'partial' | 'invalid_key' | 'invalid_subject';
    };

/** Lê as variáveis de ambiente; config parcial ou inválida desliga o push (nunca derruba o servidor). */
export function parseVapidConfig(env: {
  VAPID_PUBLIC_KEY?: string | undefined;
  VAPID_PRIVATE_KEY?: string | undefined;
  VAPID_SUBJECT?: string | undefined;
}): VapidConfig {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.VAPID_SUBJECT?.trim() ?? '';
  const given = [publicKey, privateKey, subject].filter(Boolean).length;
  if (given === 0) return { enabled: false, reason: 'missing' };
  if (given < 3) return { enabled: false, reason: 'partial' };
  try {
    const pub = fromB64u(publicKey);
    const priv = fromB64u(privateKey);
    if (pub.length !== 65 || pub[0] !== 4 || priv.length !== 32)
      return { enabled: false, reason: 'invalid_key' };
    if (!publicFromPrivate(priv).equals(pub))
      return { enabled: false, reason: 'invalid_key' };
  } catch {
    return { enabled: false, reason: 'invalid_key' };
  }
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(subject))
    return { enabled: false, reason: 'invalid_subject' };
  return { enabled: true, keys: { publicKey, privateKey, subject } };
}

/** Cabeçalho `Authorization` do VAPID: JWT ES256 com `aud` = origem do push service, válido por 12 h. */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  now: Date = new Date(),
): string {
  const header = b64u(
    Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })),
  );
  const claims = b64u(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
        sub: keys.subject,
      }),
    ),
  );
  const pub = fromB64u(keys.publicKey);
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: b64u(pub.subarray(1, 33)),
      y: b64u(pub.subarray(33)),
    },
    format: 'jwk',
  });
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    key,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${keys.publicKey}`;
}

/**
 * Cifra o payload para a inscrição (RFC 8291): ECDH efêmero + HKDF com o segredo `auth` e AES-128-GCM num
 * único registro. `salt` e `serverPrivateKey` só são passados pelo teste com o vetor da RFC.
 */
export function encryptPayload(
  plaintext: Uint8Array,
  target: { p256dh: string; auth: string },
  options: { salt?: Uint8Array; serverPrivateKey?: Uint8Array } = {},
): Uint8Array<ArrayBuffer> {
  const uaPublic = fromB64u(target.p256dh);
  const authSecret = fromB64u(target.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4)
    throw new Error('invalid p256dh');
  if (authSecret.length !== 16) throw new Error('invalid auth');
  const ecdh = createECDH('prime256v1');
  if (options.serverPrivateKey) ecdh.setPrivateKey(options.serverPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(uaPublic);
  const salt = Buffer.from(options.salt ?? randomBytes(16));
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(hkdfSync('sha256', secret, authSecret, keyInfo, 32));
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
  // Registro único: conteúdo + delimitador 0x02 (último registro), sem preenchimento.
  if (plaintext.length + 1 + 16 > RECORD_SIZE)
    throw new Error('payload too large');
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(RECORD_SIZE);
  return new Uint8Array(
    Buffer.concat([
      salt,
      rs,
      Buffer.from([asPublic.length]),
      asPublic,
      ciphertext,
    ]),
  );
}

/** `Topic` aceita até 32 caracteres base64url: um resumo da tag do item (substitui o aviso anterior). */
const topicFor = (tag: string) =>
  createHash('sha256').update(tag).digest('base64url').slice(0, 32);

export async function sendPush(
  target: PushTarget,
  payload: unknown,
  options: {
    keys: VapidKeys;
    fetch?: typeof fetch;
    ttl?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
    topic?: string;
    now?: Date;
  },
): Promise<SendResult> {
  const doFetch = options.fetch ?? fetch;
  let body: Uint8Array<ArrayBuffer>;
  try {
    body = encryptPayload(
      new TextEncoder().encode(JSON.stringify(payload)),
      target,
    );
  } catch {
    return { result: 'error' };
  }
  const headers: Record<string, string> = {
    authorization: vapidAuthorization(
      target.endpoint,
      options.keys,
      options.now,
    ),
    'content-encoding': 'aes128gcm',
    'content-type': 'application/octet-stream',
    ttl: String(options.ttl ?? 24 * 3600),
    urgency: options.urgency ?? 'normal',
  };
  if (options.topic) headers.topic = topicFor(options.topic);
  try {
    const res = await doFetch(target.endpoint, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404 || res.status === 410)
      return { result: 'gone', status: res.status };
    return res.status >= 200 && res.status < 300
      ? { result: 'ok', status: res.status }
      : { result: 'error', status: res.status };
  } catch {
    return { result: 'error' };
  }
}
