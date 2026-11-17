import { expect, it } from 'bun:test';
import { getTableName } from 'drizzle-orm';
import { organizations, user } from './schema';

it('defines the auth user and tenant organization tables', () => {
  expect(getTableName(user)).toBe('user');
  expect(getTableName(organizations)).toBe('organizations');
});
