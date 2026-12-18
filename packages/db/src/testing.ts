import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Db } from './index';
import * as schema from './schema';

// Spec docs/specs/estabilidade/02-banco-de-teste-rapido.md. Subir um PGlite do zero roda o `initdb` em WASM
// (~1 s) e aplicar as migrações custa mais ~0,7 s; centenas de testes pagavam isso a cada banco. Aqui o
// trabalho é feito uma vez por processo e cada teste recebe uma cópia nova do diretório de dados (~0,25 s).

type DataDir = File | Blob;

let migratedDataDir: Promise<DataDir> | undefined;
let blankDataDir: Promise<DataDir> | undefined;
let migratedReady = false;

/** Memoiza a montagem de um modelo; se ela falhar, a próxima chamada tenta de novo. */
function memo(
  get: () => Promise<DataDir> | undefined,
  set: (value: Promise<DataDir> | undefined) => void,
  build: () => Promise<DataDir>,
): Promise<DataDir> {
  const cached = get();
  if (cached) return cached;
  const pending = build().catch((error: unknown) => {
    set(undefined);
    throw error;
  });
  set(pending);
  return pending;
}

async function dumpAndClose(client: PGlite): Promise<DataDir> {
  try {
    return await client.dumpDataDir('none');
  } finally {
    await client.close();
  }
}

function migratedTemplate(): Promise<DataDir> {
  return memo(
    () => migratedDataDir,
    (value) => {
      migratedDataDir = value;
    },
    async () => {
      const client = new PGlite({ extensions: { vector } });
      await migrate(drizzle(client, { schema }), {
        migrationsFolder: fileURLToPath(
          new URL('../drizzle/', import.meta.url),
        ),
      });
      const dataDir = await dumpAndClose(client);
      migratedReady = true;
      return dataDir;
    },
  );
}

function blankTemplate(): Promise<DataDir> {
  return memo(
    () => blankDataDir,
    (value) => {
      blankDataDir = value;
    },
    async () => {
      const client = new PGlite({ extensions: { vector } });
      await client.waitReady;
      return dumpAndClose(client);
    },
  );
}

/** Banco em memória (PGlite) com as migrações aplicadas pelo migrador do Drizzle, o mesmo caminho de
 * `db:migrate`, e o pgvector carregado (migração 0046). As migrações rodam uma vez por processo; cada chamada
 * devolve um banco novo e independente, carregado da cópia. Só para testes. */
export async function createTestDb(): Promise<Db & { $client: PGlite }> {
  const client = new PGlite({
    extensions: { vector },
    loadDataDir: await migratedTemplate(),
  });
  await client.waitReady;
  return drizzle(client, { schema });
}

/** PGlite vazio, sem migrações, para os testes que aplicam só parte delas. Pula o `initdb` a cada teste. */
export async function createBlankPGlite(): Promise<PGlite> {
  const client = new PGlite({
    extensions: { vector },
    loadDataDir: await blankTemplate(),
  });
  await client.waitReady;
  return client;
}

/** Monta o modelo migrado agora, para que nenhum teste pague a montagem. Chamado pelo preload do `bun test`. */
export async function warmTestDb(): Promise<void> {
  await migratedTemplate();
}

/** Se o modelo migrado já terminou de montar neste processo. */
export function testDbTemplateReady(): boolean {
  return migratedReady;
}
