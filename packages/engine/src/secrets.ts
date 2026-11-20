import { createDecipheriv } from 'node:crypto';
export type SecretContext = {
  orgId: string;
  table: string;
  recordId: string;
  field: string;
};
export function decryptSecret<T = Record<string, string>>(
  encoded: string,
  key: string | undefined,
  context: SecretContext,
): T {
  if (!key) throw new Error('SECRETS_KEY is required');
  const keyBytes = Buffer.from(key, 'base64');
  if (keyBytes.length !== 32 || keyBytes.toString('base64') !== key)
    throw new Error('SECRETS_KEY must be a base64 encoded 256-bit key');
  const [version, nonce64, body64, tag64, extra] = encoded.split('.');
  if (version !== 'v1' || !nonce64 || !body64 || !tag64 || extra !== undefined)
    throw new Error('Invalid encrypted secret');
  const nonce = Buffer.from(nonce64, 'base64');
  const tag = Buffer.from(tag64, 'base64');
  if (nonce.length !== 12 || tag.length !== 16)
    throw new Error('Invalid encrypted secret');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes, nonce, {
    authTagLength: 16,
  });
  decipher.setAAD(
    Buffer.from(
      JSON.stringify([
        context.orgId,
        context.table,
        context.recordId,
        context.field,
      ]),
    ),
  );
  decipher.setAuthTag(tag);
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(body64, 'base64')),
      decipher.final(),
    ]).toString('utf8'),
  ) as T;
}
