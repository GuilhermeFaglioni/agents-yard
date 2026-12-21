import { expect, it } from 'bun:test';
import { decryptSecret, encryptSecret, secretNames } from './secrets';

const context = {
  orgId: 'org-a',
  table: 'cli_tools',
  recordId: 'cli-a',
  field: 'env_ciphertext',
};
const key = Buffer.alloc(32, 7).toString('base64');

it('encrypts secrets with randomized AES-GCM ciphertext and decrypts only with matching context', () => {
  const first = encryptSecret({ token: 'top-secret' }, key, context);
  const second = encryptSecret({ token: 'top-secret' }, key, context);
  expect(first).not.toBe(second);
  expect(first).not.toContain('top-secret');
  expect(decryptSecret(first, key, context)).toEqual({ token: 'top-secret' });
  expect(() =>
    decryptSecret(first, key, { ...context, orgId: 'org-b' }),
  ).toThrow();
});

it('fails closed when SECRETS_KEY is missing or invalid and exposes only secret names', () => {
  expect(() =>
    encryptSecret({ password: 'do-not-leak' }, undefined, context),
  ).toThrow();
  expect(() =>
    encryptSecret({ password: 'do-not-leak' }, 'short', context),
  ).toThrow();
  expect(secretNames({ API_KEY: 'secret', EMPTY: '' })).toEqual(['API_KEY']);
});
