import { afterEach, describe, expect, it } from 'bun:test';
import {
  defineCollection,
  deleteRecord,
  deleteRecordById,
  insertRecord,
  listCollections,
  listRecords,
  queryRecords,
  runRecordsTool,
  updateRecord,
} from './records';
import { TeamError } from './team-error';
import { createEngineFixture } from './test-utils';

const fixtures: Awaited<ReturnType<typeof createEngineFixture>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

async function setup() {
  const fixture = await createEngineFixture();
  fixtures.push(fixture);
  const other = await fixture.engine.createAgent(fixture.orgId, {
    handle: 'outro_agente',
    name: 'Outro',
    instructions: 'Outro agente da mesma org',
  });
  const actor = { orgId: fixture.orgId, agentId: fixture.yardieId };
  const otherActor = { orgId: fixture.orgId, agentId: other.id };
  return { fixture, actor, otherActor, db: fixture.db };
}

async function expectTeamError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(TeamError);
  expect((error as TeamError).code).toBe(code);
}

const lancamentosFields = [
  { name: 'data', type: 'date', required: true },
  { name: 'valor', type: 'number', required: true },
  { name: 'categoria', type: 'enum', values: ['transporte', 'alimentacao'] },
  { name: 'descricao', type: 'text' },
  { name: 'pago', type: 'boolean' },
];

describe('records', () => {
  it('A1: defines a collection and refuses invalid definitions', async () => {
    const { actor, db } = await setup();
    const created = await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    expect(created).toMatchObject({ name: 'lancamentos' });
    await expectTeamError(
      defineCollection(db, actor, {
        collection: 'Lançamentos',
        fields: lancamentosFields,
      }),
      'invalid_collection',
    );
    await expectTeamError(
      defineCollection(db, actor, {
        collection: 'x2',
        fields: [
          { name: 'a', type: 'text' },
          { name: 'a', type: 'number' },
        ],
      }),
      'invalid_fields',
    );
    await expectTeamError(
      defineCollection(db, actor, {
        collection: 'x3',
        fields: [{ name: 'cat', type: 'enum' }],
      }),
      'invalid_fields',
    );
    await expectTeamError(
      defineCollection(db, actor, {
        collection: 'lancamentos',
        fields: lancamentosFields,
      }),
      'collection_exists',
    );
  });

  it('A2: validates record data against declared fields', async () => {
    const { actor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    const ok = await insertRecord(db, actor, {
      collection: 'lancamentos',
      data: {
        data: '2026-12-07',
        valor: 11,
        categoria: 'transporte',
        pago: true,
      },
    });
    expect(ok.id).toEqual(expect.any(String));
    await expectTeamError(
      insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { data: '2026-02-30', valor: 1 },
      }),
      'invalid_value',
    );
    await expectTeamError(
      insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { data: '2026-12-07', valor: 'onze' },
      }),
      'invalid_value',
    );
    await expectTeamError(
      insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { data: '2026-12-07', valor: 1, loja: 'Jet' },
      }),
      'unknown_field',
    );
    await expectTeamError(
      insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { valor: 1 },
      }),
      'required_field',
    );
    await expectTeamError(
      insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { data: '2026-12-07', valor: Number.NaN },
      }),
      'invalid_value',
    );
  });

  it('A3: updates merge fields and revalidate; other agents cannot touch the record', async () => {
    const { actor, otherActor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    const { id } = await insertRecord(db, actor, {
      collection: 'lancamentos',
      data: { data: '2026-12-07', valor: 11, descricao: 'Jet' },
    });
    await updateRecord(db, actor, {
      collection: 'lancamentos',
      id,
      data: { categoria: 'transporte' },
    });
    const [row] = await listRecords(
      db,
      actor.orgId,
      actor.agentId,
      'lancamentos',
      10,
    );
    expect(row?.data).toMatchObject({
      data: '2026-12-07',
      valor: 11,
      descricao: 'Jet',
      categoria: 'transporte',
    });
    await expectTeamError(
      updateRecord(db, actor, {
        collection: 'lancamentos',
        id,
        data: { valor: 'x' },
      }),
      'invalid_value',
    );
    await expectTeamError(
      updateRecord(db, otherActor, {
        collection: 'lancamentos',
        id,
        data: { valor: 1 },
      }),
      'collection_not_found',
    );
  });

  it('A4: delete is logical and removes the record from queries', async () => {
    const { actor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    const { id } = await insertRecord(db, actor, {
      collection: 'lancamentos',
      data: { data: '2026-12-07', valor: 11 },
    });
    await deleteRecord(db, actor, { collection: 'lancamentos', id });
    const result = await queryRecords(db, actor, { collection: 'lancamentos' });
    expect(result).toEqual({ rows: [] });
    await expectTeamError(
      deleteRecord(db, actor, { collection: 'lancamentos', id }),
      'not_found',
    );
  });

  it('A5: query applies filters, inclusive date range, ordering and limit', async () => {
    const { actor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    for (const [data, valor, categoria] of [
      ['2026-12-07', 11, 'transporte'],
      ['2026-12-10', 9.34, 'transporte'],
      ['2026-12-10', 70.36, 'alimentacao'],
      ['2026-11-30', 500, 'alimentacao'],
    ] as const) {
      await insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { data, valor, categoria },
      });
    }
    const range = await queryRecords(db, actor, {
      collection: 'lancamentos',
      dateField: 'data',
      from: '2026-12-07',
      to: '2026-12-10',
      filters: [{ field: 'categoria', op: 'eq', value: 'transporte' }],
      orderBy: 'valor',
      dir: 'desc',
    });
    expect(range).toEqual({
      rows: [
        expect.objectContaining({
          data: expect.objectContaining({ valor: 11 }),
        }),
        expect.objectContaining({
          data: expect.objectContaining({ valor: 9.34 }),
        }),
      ],
    });
    const capped = await queryRecords(db, actor, {
      collection: 'lancamentos',
      limit: 2,
    });
    expect((capped as { rows: unknown[] }).rows).toHaveLength(2);
    await expectTeamError(
      queryRecords(db, actor, {
        collection: 'lancamentos',
        filters: [{ field: 'nope', op: 'eq', value: 1 }],
      }),
      'unknown_field',
    );
    await expectTeamError(
      queryRecords(db, actor, { collection: 'lancamentos', limit: 501 }),
      'invalid_query',
    );
  });

  it('A6: aggregates by group and refuses sum over text', async () => {
    const { actor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    for (const [valor, categoria] of [
      [11, 'transporte'],
      [9.34, 'transporte'],
      [70.36, 'alimentacao'],
    ] as const) {
      await insertRecord(db, actor, {
        collection: 'lancamentos',
        data: { data: '2026-12-10', valor, categoria },
      });
    }
    const total = await queryRecords(db, actor, {
      collection: 'lancamentos',
      aggregate: { op: 'sum', field: 'valor' },
    });
    expect(total).toEqual({ value: 90.7 });
    const grouped = await queryRecords(db, actor, {
      collection: 'lancamentos',
      aggregate: { op: 'sum', field: 'valor', groupBy: 'categoria' },
    });
    expect(grouped).toEqual({
      groups: [
        { key: 'transporte', value: 20.34 },
        { key: 'alimentacao', value: 70.36 },
      ],
    });
    const count = await queryRecords(db, actor, {
      collection: 'lancamentos',
      aggregate: { op: 'count' },
    });
    expect(count).toEqual({ value: 3 });
    await expectTeamError(
      queryRecords(db, actor, {
        collection: 'lancamentos',
        aggregate: { op: 'sum', field: 'categoria' },
      }),
      'invalid_query',
    );
  });

  it('A7: records are isolated per agent inside the same org', async () => {
    const { actor, otherActor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    await insertRecord(db, actor, {
      collection: 'lancamentos',
      data: { data: '2026-12-07', valor: 11 },
    });
    await expectTeamError(
      queryRecords(db, otherActor, { collection: 'lancamentos' }),
      'collection_not_found',
    );
    expect(await listCollections(db, actor.orgId, otherActor.agentId)).toEqual(
      [],
    );
  });

  it('A8: enforces the collection and active record limits', async () => {
    const { actor, db } = await setup();
    for (let i = 0; i < 19; i++) {
      await defineCollection(db, actor, {
        collection: `c${i}`,
        fields: [{ name: 'v', type: 'text' }],
      });
    }
    const small = { ...actor, limits: { records: 2 } };
    await defineCollection(db, small, {
      collection: 'pequena',
      fields: [{ name: 'v', type: 'number' }],
    });
    await insertRecord(db, small, { collection: 'pequena', data: { v: 1 } });
    await insertRecord(db, small, { collection: 'pequena', data: { v: 2 } });
    await expectTeamError(
      insertRecord(db, small, { collection: 'pequena', data: { v: 3 } }),
      'record_limit',
    );
    await expectTeamError(
      defineCollection(db, actor, {
        collection: 'extra',
        fields: [{ name: 'v', type: 'text' }],
      }),
      'collection_limit',
    );
  });

  it('A10: owner helpers list collections and records and delete logically', async () => {
    const { actor, db } = await setup();
    await defineCollection(db, actor, {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    const { id } = await insertRecord(db, actor, {
      collection: 'lancamentos',
      data: { data: '2026-12-07', valor: 11 },
    });
    const collections = await listCollections(db, actor.orgId, actor.agentId);
    expect(collections.map((c) => c.name)).toEqual(['lancamentos']);
    expect(
      await listRecords(db, actor.orgId, actor.agentId, 'lancamentos', 200),
    ).toHaveLength(1);
    await deleteRecordById(db, actor.orgId, actor.agentId, id);
    expect(
      await listRecords(db, actor.orgId, actor.agentId, 'lancamentos', 200),
    ).toHaveLength(0);
  });

  it('tool wrapper returns JSON content and marks errors', async () => {
    const { actor, db } = await setup();
    const defined = await runRecordsTool(db, actor, 'records_define', {
      collection: 'lancamentos',
      fields: lancamentosFields,
    });
    expect(defined.isError).toBe(false);
    const inserted = await runRecordsTool(db, actor, 'records_insert', {
      collection: 'lancamentos',
      data: { data: '2026-02-30', valor: 1 },
    });
    expect(inserted.isError).toBe(true);
    expect(inserted.content).toContain('(invalid_value)');
    const queried = await runRecordsTool(db, actor, 'records_query', {
      collection: 'lancamentos',
      aggregate: { op: 'count' },
    });
    expect(JSON.parse(queried.content)).toEqual({ value: 0 });
  });
});
