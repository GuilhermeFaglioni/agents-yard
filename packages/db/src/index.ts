import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const connectionString =
  process.env.DATABASE_URL ??
  'postgres://agents_yard:agents_yard@localhost:5432/agents_yard';
export const pool = new Pool({ connectionString });
export const db = drizzle(pool, { schema });
export { schema };
