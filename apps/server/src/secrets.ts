import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

type SecretContext = {
  orgId: string;
  table: string;
  recordId: string;
  field: string;
};
const decodeKey = (encoded: string | undefined): Buffer => {
  if (!encoded) throw new Error('SECRETS_KEY is required');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded)
    throw new Error('SECRETS_KEY must be a base64 encoded 256-bit key');
  return key;
};
const aad = (context: SecretContext) =>
  Buffer.from(
    JSON.stringify([
      context.orgId,
      context.table,
      context.recordId,
      context.field,
    ]),
  );
export function encryptSecret(
  value: unknown,
  key: string | undefined,
  context: SecretContext,
): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', decodeKey(key), nonce);
  cipher.setAAD(aad(context));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return `v1.${nonce.toString('base64')}.${ciphertext.toString('base64')}.${cipher.getAuthTag().toString('base64')}`;
}
export function decryptSecret<T = Record<string, string>>(
  encoded: string,
  key: string | undefined,
  context: SecretContext,
): T {
  const [version, nonce64, body64, tag64, extra] = encoded.split('.');
  if (version !== 'v1' || !nonce64 || !body64 || !tag64 || extra !== undefined)
    throw new Error('Invalid encrypted secret');
  const nonce = Buffer.from(nonce64, 'base64');
  const tag = Buffer.from(tag64, 'base64');
  if (nonce.length !== 12 || tag.length !== 16)
    throw new Error('Invalid encrypted secret');
  const decipher = createDecipheriv('aes-256-gcm', decodeKey(key), nonce, {
    authTagLength: 16,
  });
  decipher.setAAD(aad(context));
  decipher.setAuthTag(tag);
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(body64, 'base64')),
      decipher.final(),
    ]).toString('utf8'),
  ) as T;
}
export const secretNames = (values: Record<string, string>) =>
  Object.keys(values)
    .filter((name) => values[name] !== '')
    .sort();
