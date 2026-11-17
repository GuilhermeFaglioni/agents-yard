import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Db } from './index';
import * as schema from './schema';

/** Banco em memória (PGlite) com as migrações aplicadas pelo migrador do Drizzle,
 * o mesmo caminho de `db:migrate`. Só para testes. */
export async function createTestDb(): Promise<Db & { $client: PGlite }> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)),
  });
  return db;
}
