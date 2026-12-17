import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createToolGateway } from './gateway/gateway';
import { createEngine } from './index';
import { createEngineFixture } from './test-utils';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;

async function message(f: Fixture, body: string, channelId = f.channelId) {
  await f.db.insert(schema.messages).values({
    id: newId(),
    orgId: f.orgId,
    channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body,
    hop: 0,
    createdAt: new Date(Date.UTC(2026, 0, 1)),
  });
}

async function insertRun(f: Fixture, body: string) {
  const triggerMessageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: triggerMessageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body,
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMessageId,
    status: 'queued',
    hop: 0,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return runId;
}

type RecallCall = { content: string; isError: boolean };

async function runWithRecall(f: Fixture, inputs: unknown[]) {
  const gateway = createToolGateway({
    db: f.db,
    queue: f.queue,
    events: { publish() {} },
  });
  const results: RecallCall[] = [];
  const systemPrompts: string[] = [];
  const toolNames: string[][] = [];
  const engine = createEngine({
    db: f.db,
    queue: f.queue,
    gateway,
    events: { publish() {} },
    brainFor: () => ({
      kind: 'claude_code',
      async *run(turn) {
        systemPrompts.push(turn.systemPrompt);
        if (!turn.turnCtx) throw new Error('missing turnCtx');
        toolNames.push(
          (await gateway.listTools(turn.turnCtx)).map((tool) => tool.name),
        );
        for (const input of inputs)
          results.push(
            (await gateway.call(turn.turnCtx, {
              name: 'mcp__yard__recall',
              input,
            })) as RecallCall,
          );
        yield { type: 'done', text: 'ok', sessionId: null };
      },
    }),
  });
  await engine.executeRun(
    await insertRun(f, '@yardie o que combinamos sobre a campanha?'),
  );
  return { results, systemPrompts, toolNames };
}

it('A8: recall aparece nas ferramentas e devolve só o canal da run, sem histórico no prompt', async () => {
  const f = await createEngineFixture();
  try {
    await message(
      f,
      'Combinamos lançar a campanha de inverno em junho com a paleta azul',
    );
    const elsewhere = newId();
    await f.db
      .insert(schema.channels)
      .values({ id: elsewhere, orgId: f.orgId, name: 'diretoria' });
    await f.db
      .insert(schema.channelMembers)
      .values({
        id: newId(),
        orgId: f.orgId,
        channelId: elsewhere,
        agentId: f.yardieId,
      });
    await message(
      f,
      'Campanha de inverno: orçamento sigiloso de 2 milhões',
      elsewhere,
    );

    const { results, systemPrompts, toolNames } = await runWithRecall(f, [
      { query: 'campanha de inverno' },
    ]);

    expect(toolNames[0]).toContain('recall');
    expect(results[0]?.isError).toBe(false);
    const payload = JSON.parse(results[0]?.content ?? '{}') as {
      results: { kind: string; snippet: string; score: number }[];
    };
    expect(payload.results.map((row) => row.snippet).join('\n')).toContain(
      'paleta azul',
    );
    expect(results[0]?.content).not.toContain('sigiloso');
    expect(systemPrompts[0]).not.toContain('paleta azul');
  } finally {
    await f.close();
  }
});

it('A8: recall respeita o orçamento (limite, trecho de 300 e total de 2000 caracteres) e recusa entrada inválida', async () => {
  const f = await createEngineFixture();
  try {
    for (let i = 0; i < 10; i++)
      await message(
        f,
        `Relatório de vendas número ${i}: ${'as vendas do trimestre cresceram na região sul. '.repeat(20)}`,
      );

    const { results } = await runWithRecall(f, [
      { query: 'relatório de vendas do trimestre', limit: 8 },
      { query: 'relatório de vendas', limit: 2 },
      { query: 'a' },
      { query: 'vendas', extra: true },
      { query: 'vendas', limit: 50 },
    ]);

    const [wide, narrow, short, extra, tooMany] = results;
    expect(wide?.isError).toBe(false);
    expect(wide?.content.length).toBeLessThanOrEqual(2000);
    const wideRows = (
      JSON.parse(wide?.content ?? '{}') as { results: { snippet: string }[] }
    ).results;
    expect(wideRows.length).toBeGreaterThan(0);
    expect(wideRows.length).toBeLessThanOrEqual(8);
    expect(wideRows.every((row) => Array.from(row.snippet).length <= 300)).toBe(
      true,
    );
    expect(
      (JSON.parse(narrow?.content ?? '{}') as { results: unknown[] }).results,
    ).toHaveLength(2);
    for (const invalid of [short, extra, tooMany])
      expect(invalid?.isError).toBe(true);
  } finally {
    await f.close();
  }
});
