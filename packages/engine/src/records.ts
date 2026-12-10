import type { Db } from '@agents-yard/db';
import { newId, schema } from '@agents-yard/db';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { TeamError } from './team-error';

/** Registros estruturados por agente (docs/specs/registros-por-agente/01-registros.md). */

export const COLLECTION_LIMIT = 20;
export const FIELD_LIMIT = 30;
export const RECORD_LIMIT = 20_000;
export const SCAN_LIMIT = 20_000;
export const QUERY_DEFAULT_LIMIT = 100;
export const QUERY_MAX_LIMIT = 500;
export const FILTER_LIMIT = 10;
export const RECORD_MAX_BYTES = 8 * 1024;
const TEXT_MAX = 2000;
const ENUM_VALUES_MAX = 50;
const ENUM_VALUE_MAX = 80;
const NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FIELD_TYPES = ['text', 'number', 'date', 'boolean', 'enum'] as const;
const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains'] as const;
const AGG_OPS = ['count', 'sum', 'avg', 'min', 'max'] as const;

export type FieldType = (typeof FIELD_TYPES)[number];
export type FieldDef = {
  name: string;
  type: FieldType;
  required?: boolean;
  values?: string[];
};
export type RecordsActor = {
  orgId: string;
  agentId: string;
  sourceRunId?: string | null;
  /** Só para testes: reduz o teto de registros ativos. */
  limits?: { records?: number };
};
type Row = Record<string, unknown>;

const invalidInput = (message: string, code = 'invalid_input') =>
  new TeamError(400, code, message);

function isPlainObject(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

export function validateFields(input: unknown): FieldDef[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > FIELD_LIMIT)
    throw invalidInput(
      `Informe de 1 a ${FIELD_LIMIT} campos.`,
      'invalid_fields',
    );
  const seen = new Set<string>();
  return input.map((raw) => {
    if (!isPlainObject(raw))
      throw invalidInput('Campo inválido.', 'invalid_fields');
    const { name, type, required, values } = raw;
    if (typeof name !== 'string' || !NAME_RE.test(name))
      throw invalidInput(
        'Nome de campo deve ter letras minúsculas, números e _ (até 40).',
        'invalid_fields',
      );
    if (seen.has(name))
      throw invalidInput(`Campo "${name}" repetido.`, 'invalid_fields');
    seen.add(name);
    if (typeof type !== 'string' || !FIELD_TYPES.includes(type as FieldType))
      throw invalidInput(
        `Tipo de campo inválido em "${name}".`,
        'invalid_fields',
      );
    if (required !== undefined && typeof required !== 'boolean')
      throw invalidInput(`required inválido em "${name}".`, 'invalid_fields');
    if (type === 'enum') {
      if (
        !Array.isArray(values) ||
        values.length < 1 ||
        values.length > ENUM_VALUES_MAX ||
        values.some(
          (v) =>
            typeof v !== 'string' ||
            v.length < 1 ||
            Array.from(v).length > ENUM_VALUE_MAX,
        ) ||
        new Set(values).size !== values.length
      )
        throw invalidInput(
          `Campo enum "${name}" precisa de 1 a ${ENUM_VALUES_MAX} valores únicos.`,
          'invalid_fields',
        );
      return { name, type, required: required === true, values: [...values] };
    }
    if (values !== undefined)
      throw invalidInput(
        `Só campos enum aceitam values ("${name}").`,
        'invalid_fields',
      );
    return { name, type: type as FieldType, required: required === true };
  });
}

/** Valida um valor já conhecido pelo campo. Devolve o próprio valor ou lança invalid_value. */
function checkValue(field: FieldDef, value: unknown): unknown {
  const fail = (why: string) =>
    invalidValue(`Valor inválido em "${field.name}": ${why}.`);
  switch (field.type) {
    case 'text':
      if (typeof value !== 'string') throw fail('esperado texto');
      if (Array.from(value).length > TEXT_MAX)
        throw fail(`máximo ${TEXT_MAX} caracteres`);
      return value;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw fail('esperado número finito');
      return value;
    case 'date':
      if (typeof value !== 'string' || !validDate(value))
        throw fail('esperado data AAAA-MM-DD válida');
      return value;
    case 'boolean':
      if (typeof value !== 'boolean')
        throw fail('esperado verdadeiro ou falso');
      return value;
    case 'enum':
      if (typeof value !== 'string' || !field.values?.includes(value))
        throw fail(`use um de: ${(field.values ?? []).join(', ')}`);
      return value;
  }
}
const invalidValue = (message: string) =>
  new TeamError(400, 'invalid_value', message);

export function validateData(
  fields: FieldDef[],
  data: unknown,
  { partial }: { partial: boolean },
): Row {
  if (!isPlainObject(data)) throw invalidInput('data deve ser um objeto.');
  const byName = new Map(fields.map((f) => [f.name, f]));
  const out: Row = {};
  for (const [key, value] of Object.entries(data)) {
    const field = byName.get(key);
    if (!field)
      throw new TeamError(
        400,
        'unknown_field',
        `Campo "${key}" não existe nesta coleção.`,
      );
    out[key] = checkValue(field, value);
  }
  if (!partial)
    for (const field of fields)
      if (field.required && out[field.name] === undefined)
        throw new TeamError(
          400,
          'required_field',
          `Campo "${field.name}" é obrigatório.`,
        );
  if (JSON.stringify(out).length > RECORD_MAX_BYTES)
    throw new TeamError(400, 'record_too_large', 'Registro maior que 8 KB.');
  return out;
}

async function loadCollection(db: Db, actor: RecordsActor, name: string) {
  const [row] = await db
    .select()
    .from(schema.agentCollections)
    .where(
      and(
        eq(schema.agentCollections.orgId, actor.orgId),
        eq(schema.agentCollections.agentId, actor.agentId),
        eq(schema.agentCollections.name, name),
      ),
    );
  if (!row)
    throw new TeamError(
      404,
      'collection_not_found',
      `Coleção "${name}" não existe.`,
    );
  return { ...row, fields: row.fields as FieldDef[] };
}

function checkName(name: unknown) {
  if (typeof name !== 'string' || !NAME_RE.test(name))
    throw invalidInput(
      'Nome de coleção deve ter letras minúsculas, números e _ (até 40).',
      'invalid_collection',
    );
  return name;
}

export async function defineCollection(
  db: Db,
  actor: RecordsActor,
  input: { collection: unknown; fields: unknown },
) {
  const name = checkName(input.collection);
  const fields = validateFields(input.fields);
  return db.transaction(async (tx) => {
    await tx
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.id, actor.agentId))
      .for('update');
    const [totalRow] = await tx
      .select({ total: count() })
      .from(schema.agentCollections)
      .where(eq(schema.agentCollections.agentId, actor.agentId));
    const total = totalRow?.total ?? 0;
    const [existing] = await tx
      .select({ id: schema.agentCollections.id })
      .from(schema.agentCollections)
      .where(
        and(
          eq(schema.agentCollections.agentId, actor.agentId),
          eq(schema.agentCollections.name, name),
        ),
      );
    if (existing)
      throw new TeamError(
        409,
        'collection_exists',
        `Coleção "${name}" já existe.`,
      );
    if (total >= COLLECTION_LIMIT)
      throw new TeamError(
        409,
        'collection_limit',
        `Limite de ${COLLECTION_LIMIT} coleções por agente.`,
      );
    const id = newId();
    await tx.insert(schema.agentCollections).values({
      id,
      orgId: actor.orgId,
      agentId: actor.agentId,
      name,
      fields,
      sourceRunId: actor.sourceRunId ?? null,
    });
    return { id, name, fields };
  });
}

export async function listCollections(db: Db, orgId: string, agentId: string) {
  const rows = await db
    .select()
    .from(schema.agentCollections)
    .where(
      and(
        eq(schema.agentCollections.orgId, orgId),
        eq(schema.agentCollections.agentId, agentId),
      ),
    )
    .orderBy(schema.agentCollections.createdAt, schema.agentCollections.id);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    fields: r.fields as FieldDef[],
  }));
}

type RecordDTO = {
  id: string;
  data: Row;
  createdAt: string;
  updatedAt: string;
};
const toRecordDTO = (
  r: typeof schema.agentRecords.$inferSelect,
): RecordDTO => ({
  id: r.id,
  data: r.data as Row,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

export async function listRecords(
  db: Db,
  orgId: string,
  agentId: string,
  collectionName: string,
  limit: number,
): Promise<RecordDTO[]> {
  const [coll] = await db
    .select({ id: schema.agentCollections.id })
    .from(schema.agentCollections)
    .where(
      and(
        eq(schema.agentCollections.orgId, orgId),
        eq(schema.agentCollections.agentId, agentId),
        eq(schema.agentCollections.name, collectionName),
      ),
    );
  if (!coll) return [];
  const rows = await db
    .select()
    .from(schema.agentRecords)
    .where(
      and(
        eq(schema.agentRecords.orgId, orgId),
        eq(schema.agentRecords.agentId, agentId),
        eq(schema.agentRecords.collectionId, coll.id),
        isNull(schema.agentRecords.deletedAt),
      ),
    )
    .orderBy(desc(schema.agentRecords.createdAt), desc(schema.agentRecords.id))
    .limit(limit);
  return rows.map(toRecordDTO);
}

async function activeRecordOrFail(
  db: Db,
  actor: RecordsActor,
  collectionId: string,
  id: string,
) {
  const [row] = await db
    .select()
    .from(schema.agentRecords)
    .where(
      and(
        eq(schema.agentRecords.id, id),
        eq(schema.agentRecords.orgId, actor.orgId),
        eq(schema.agentRecords.agentId, actor.agentId),
        eq(schema.agentRecords.collectionId, collectionId),
        isNull(schema.agentRecords.deletedAt),
      ),
    );
  if (!row) throw new TeamError(404, 'not_found', 'Registro não encontrado.');
  return row;
}

export async function insertRecord(
  db: Db,
  actor: RecordsActor,
  input: { collection: unknown; data: unknown },
) {
  const collection = await loadCollection(
    db,
    actor,
    checkName(input.collection),
  );
  const data = validateData(collection.fields, input.data, { partial: false });
  const limit = actor.limits?.records ?? RECORD_LIMIT;
  const id = newId();
  await db.transaction(async (tx) => {
    await tx
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(eq(schema.agents.id, actor.agentId))
      .for('update');
    const [totalRow] = await tx
      .select({ total: count() })
      .from(schema.agentRecords)
      .where(
        and(
          eq(schema.agentRecords.agentId, actor.agentId),
          isNull(schema.agentRecords.deletedAt),
        ),
      );
    const total = totalRow?.total ?? 0;
    if (total >= limit)
      throw new TeamError(
        409,
        'record_limit',
        `Limite de ${limit} registros ativos por agente.`,
      );
    await tx.insert(schema.agentRecords).values({
      id,
      orgId: actor.orgId,
      agentId: actor.agentId,
      collectionId: collection.id,
      data,
      sourceRunId: actor.sourceRunId ?? null,
    });
  });
  return { id };
}

export async function updateRecord(
  db: Db,
  actor: RecordsActor,
  input: { collection: unknown; id: unknown; data: unknown },
) {
  const collection = await loadCollection(
    db,
    actor,
    checkName(input.collection),
  );
  if (typeof input.id !== 'string') throw invalidInput('id inválido.');
  const current = await activeRecordOrFail(db, actor, collection.id, input.id);
  const patch = validateData(collection.fields, input.data, { partial: true });
  const merged = { ...(current.data as Row), ...patch };
  for (const field of collection.fields)
    if (field.required && merged[field.name] === undefined)
      throw new TeamError(
        400,
        'required_field',
        `Campo "${field.name}" é obrigatório.`,
      );
  await db
    .update(schema.agentRecords)
    .set({ data: merged, updatedAt: new Date() })
    .where(eq(schema.agentRecords.id, current.id));
  return { id: current.id };
}

export async function deleteRecord(
  db: Db,
  actor: RecordsActor,
  input: { collection: unknown; id: unknown },
) {
  const collection = await loadCollection(
    db,
    actor,
    checkName(input.collection),
  );
  if (typeof input.id !== 'string') throw invalidInput('id inválido.');
  const current = await activeRecordOrFail(db, actor, collection.id, input.id);
  await db
    .update(schema.agentRecords)
    .set({ deletedAt: new Date() })
    .where(eq(schema.agentRecords.id, current.id));
  return { id: current.id };
}

/** Exclusão lógica pelo dono (rota da API), sem conhecer a coleção. */
export async function deleteRecordById(
  db: Db,
  orgId: string,
  agentId: string,
  recordId: string,
) {
  const [row] = await db
    .update(schema.agentRecords)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(schema.agentRecords.id, recordId),
        eq(schema.agentRecords.orgId, orgId),
        eq(schema.agentRecords.agentId, agentId),
        isNull(schema.agentRecords.deletedAt),
      ),
    )
    .returning({ id: schema.agentRecords.id });
  if (!row) throw new TeamError(404, 'not_found', 'Registro não encontrado.');
  return { id: row.id };
}

type Filter = {
  field: string;
  op: (typeof FILTER_OPS)[number];
  value: unknown;
};
type Aggregate = {
  op: (typeof AGG_OPS)[number];
  field?: string | undefined;
  groupBy?: string | undefined;
};

const invalidQuery = (message: string) =>
  new TeamError(400, 'invalid_query', message);

function fieldOf(fields: FieldDef[], name: unknown): FieldDef {
  const field = fields.find((f) => f.name === name);
  if (!field)
    throw new TeamError(
      400,
      'unknown_field',
      `Campo "${String(name)}" não existe nesta coleção.`,
    );
  return field;
}

function parseFilters(fields: FieldDef[], raw: unknown): Filter[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > FILTER_LIMIT)
    throw invalidQuery(`filters deve ter até ${FILTER_LIMIT} itens.`);
  return raw.map((item) => {
    if (!isPlainObject(item) || !FILTER_OPS.includes(item.op as Filter['op']))
      throw invalidQuery('Filtro inválido.');
    const field = fieldOf(fields, item.field);
    const { op, value } = item as Filter;
    if (
      (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') &&
      field.type !== 'number' &&
      field.type !== 'date'
    )
      throw invalidQuery(`Operador ${op} só vale para number e date.`);
    if (op === 'contains' && field.type !== 'text')
      throw invalidQuery('Operador contains só vale para text.');
    if (op === 'contains') {
      if (typeof value !== 'string')
        throw invalidQuery('contains exige texto.');
    } else {
      checkValue(field, value);
    }
    return { field: field.name, op, value };
  });
}

function matches(row: Row, f: Filter): boolean {
  const a = row[f.field];
  if (f.op === 'contains')
    return (
      typeof a === 'string' &&
      a.toLowerCase().includes(String(f.value).toLowerCase())
    );
  if (f.op === 'eq') return a === f.value;
  if (f.op === 'neq') return a !== f.value;
  if (a === undefined || a === null) return false;
  const left = a as number | string;
  const right = f.value as number | string;
  switch (f.op) {
    case 'gt':
      return left > right;
    case 'gte':
      return left >= right;
    case 'lt':
      return left < right;
    case 'lte':
      return left <= right;
  }
  return false;
}

const round = (n: number) => Number(n.toFixed(6));

function aggregateOf(rows: Row[], op: Aggregate['op'], field?: string) {
  if (op === 'count') return rows.length;
  const values = rows
    .map((r) => r[field as string])
    .filter((v): v is number => typeof v === 'number');
  if (values.length === 0) return op === 'sum' ? 0 : null;
  switch (op) {
    case 'sum':
      return round(values.reduce((s, v) => s + v, 0));
    case 'avg':
      return round(values.reduce((s, v) => s + v, 0) / values.length);
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
  }
  return null;
}

export async function queryRecords(
  db: Db,
  actor: RecordsActor,
  input: Row & { collection: unknown },
) {
  const collection = await loadCollection(
    db,
    actor,
    checkName(input.collection),
  );
  const fields = collection.fields;
  const filters = parseFilters(fields, input.filters);

  let dateField: string | null = null;
  let from: string | null = null;
  let to: string | null = null;
  if (
    input.dateField !== undefined ||
    input.from !== undefined ||
    input.to !== undefined
  ) {
    if (typeof input.dateField !== 'string')
      throw invalidQuery('dateField é obrigatório com from ou to.');
    const df = fieldOf(fields, input.dateField);
    if (df.type !== 'date')
      throw invalidQuery('dateField deve ser do tipo date.');
    dateField = df.name;
    if (input.from !== undefined) from = checkValue(df, input.from) as string;
    if (input.to !== undefined) to = checkValue(df, input.to) as string;
  }

  let orderBy: string | null = null;
  const dir = input.dir ?? 'asc';
  if (dir !== 'asc' && dir !== 'desc')
    throw invalidQuery('dir deve ser asc ou desc.');
  if (input.orderBy !== undefined)
    orderBy = fieldOf(fields, input.orderBy).name;

  let limit = QUERY_DEFAULT_LIMIT;
  if (input.limit !== undefined) {
    if (
      !Number.isInteger(input.limit) ||
      (input.limit as number) < 1 ||
      (input.limit as number) > QUERY_MAX_LIMIT
    )
      throw invalidQuery(`limit deve ser de 1 a ${QUERY_MAX_LIMIT}.`);
    limit = input.limit as number;
  }

  let aggregate: Aggregate | null = null;
  if (input.aggregate !== undefined) {
    const a = input.aggregate;
    if (!isPlainObject(a) || !AGG_OPS.includes(a.op as Aggregate['op']))
      throw invalidQuery('aggregate.op inválido.');
    const op = a.op as Aggregate['op'];
    let field: string | undefined;
    if (op !== 'count') {
      const f = fieldOf(fields, a.field);
      if (f.type !== 'number') throw invalidQuery(`${op} exige campo number.`);
      field = f.name;
    }
    let groupBy: string | undefined;
    if (a.groupBy !== undefined) {
      const g = fieldOf(fields, a.groupBy);
      if (g.type === 'number') throw invalidQuery('groupBy não aceita number.');
      groupBy = g.name;
    }
    aggregate = { op, field, groupBy };
  }

  const stored = await db
    .select()
    .from(schema.agentRecords)
    .where(
      and(
        eq(schema.agentRecords.agentId, actor.agentId),
        eq(schema.agentRecords.collectionId, collection.id),
        isNull(schema.agentRecords.deletedAt),
      ),
    )
    .orderBy(schema.agentRecords.createdAt, schema.agentRecords.id)
    .limit(SCAN_LIMIT);
  let rows = stored.map((r) => ({ row: r, data: r.data as Row }));
  rows = rows.filter(({ data }) => {
    if (dateField) {
      const d = data[dateField];
      if (typeof d !== 'string') return false;
      if (from !== null && d < from) return false;
      if (to !== null && d > to) return false;
    }
    return filters.every((f) => matches(data, f));
  });

  if (aggregate) {
    const agg = aggregate;
    const datas = rows.map((r) => r.data);
    if (!agg.groupBy) return { value: aggregateOf(datas, agg.op, agg.field) };
    const groupBy = agg.groupBy;
    const groups = new Map<string, Row[]>();
    for (const data of datas) {
      const key = String(data[groupBy] ?? '');
      groups.set(key, [...(groups.get(key) ?? []), data]);
    }
    return {
      groups: [...groups.entries()].map(([key, group]) => ({
        key,
        value: aggregateOf(group, agg.op, agg.field),
      })),
    };
  }

  if (orderBy) {
    const sortBy: string = orderBy;
    const dirSign = dir === 'asc' ? 1 : -1;
    rows.sort((x, y) => {
      const a = x.data[sortBy] as number | string | undefined;
      const b = y.data[sortBy] as number | string | undefined;
      if (a === undefined && b === undefined) return 0;
      if (a === undefined) return 1;
      if (b === undefined) return -1;
      return a === b ? 0 : (a < b ? -1 : 1) * dirSign;
    });
  } else {
    rows.reverse();
  }
  return { rows: rows.slice(0, limit).map(({ row }) => toRecordDTO(row)) };
}

const TOOL_NAMES = [
  'records_define',
  'records_insert',
  'records_update',
  'records_delete',
  'records_query',
] as const;
export type RecordsToolName = (typeof TOOL_NAMES)[number];
export const isRecordsTool = (name: string): name is RecordsToolName =>
  (TOOL_NAMES as readonly string[]).includes(name);

/**
 * Executa uma tool `records_*` e devolve o texto que volta ao modelo. Erros de entrada viram
 * `isError: true` com mensagem; nunca lançam para o gateway.
 */
export async function runRecordsTool(
  db: Db,
  actor: RecordsActor,
  name: RecordsToolName,
  input: unknown,
): Promise<{ content: string; isError: boolean }> {
  if (!isPlainObject(input))
    return { content: 'Entrada inválida: envie um objeto.', isError: true };
  try {
    let result: unknown;
    switch (name) {
      case 'records_define':
        result = await defineCollection(db, actor, input as never);
        break;
      case 'records_insert':
        result = await insertRecord(db, actor, input as never);
        break;
      case 'records_update':
        result = await updateRecord(db, actor, input as never);
        break;
      case 'records_delete':
        result = await deleteRecord(db, actor, input as never);
        break;
      case 'records_query':
        result = await queryRecords(db, actor, input as never);
        break;
    }
    return { content: JSON.stringify(result), isError: false };
  } catch (error) {
    if (error instanceof TeamError)
      return { content: `${error.message} (${error.code})`, isError: true };
    throw error;
  }
}
