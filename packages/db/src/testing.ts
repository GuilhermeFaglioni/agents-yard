import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from './schema';

export async function createTestDb() {
  const client = new PGlite();
  const migrationsDir = fileURLToPath(new URL('../drizzle/', import.meta.url));
  const migrations = (await readdir(migrationsDir))
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const migration of migrations) {
    await client.exec(
      await readFile(
        new URL(`../drizzle/${migration}`, import.meta.url),
        'utf8',
      ),
    );
  }

  return drizzle(client, { schema });
}
