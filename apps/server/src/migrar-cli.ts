import { db, pool } from '@agents-yard/db';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

/** Migração do pacote instalado, sem `drizzle-kit`. Usa a mesma tabela de controle (`drizzle.__drizzle_migrations`). */
try {
  await migrate(db as never, {
    migrationsFolder: process.env.MIGRATIONS_DIR || './drizzle',
  });
} finally {
  await pool.end();
}
