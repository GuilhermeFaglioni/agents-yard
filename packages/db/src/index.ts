import { drizzle } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import * as schema from './schema';

const connectionString =
  process.env.DATABASE_URL ??
  'postgres://agents_yard:agents_yard@localhost:5432/agents_yard';
export const pool = new Pool({ connectionString });
export const db = createDb(pool);
export function createDb(connection: Pool): ReturnType<typeof drizzle<typeof schema>>;
export function createDb(connection: PGlite): ReturnType<typeof drizzlePglite<typeof schema>>;
export function createDb(connection: Pool | PGlite) {
  return connection instanceof PGlite
    ? drizzlePglite(connection, { schema })
    : drizzle(connection, { schema });
}
export const newId = () => Bun.randomUUIDv7();
export { schema };
