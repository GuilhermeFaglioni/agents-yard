import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createHashEmbedder } from '@agents-yard/providers';
import { and, eq } from 'drizzle-orm';
import { createEngine, MemoryJobQueue } from './index';
import { semanticSearch, syncSemanticIndex } from './semantic';
import { createEngineFixture } from './test-utils';

type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
const embedder = createHashEmbedder();

async function message(
  f: Fixture,
  body: string,
  options: {
    channelId?: string;
    orgId?: string;
    author?: 'member' | 'agent' | 'system';
  } = {},
) {
  const id = newId();
  const author = options.author ?? 'member';
  await f.db.insert(schema.messages).values({
    id,
    orgId: options.orgId ?? f.orgId,
    channelId: options.channelId ?? f.channelId,
    authorKind: author,
    authorMemberId: author === 'member' ? f.memberId : null,
    authorAgentId: author === 'agent' ? f.yardieId : null,
    body,
    hop: 0,
  });
  return id;
}

async function rule(f: Fixture, text: string, agentId = f.yardieId) {
  const id = newId();
  await f.db
    .insert(schema.agentRules)
    .values({ id, orgId: f.orgId, agentId, text, source: 'human_message' });
  return id;
}

async function team(
  f: Fixture,
  name: string,
  memory: string,
  leaderAgentId: string,
) {
  const id = newId();
  await f.db
    .insert(schema.teams)
    .values({ id, orgId: f.orgId, name, memory, leaderAgentId });
  return id;
}

async function runSummary(f: Fixture, text: string) {
  const triggerMessageId = await message(f, 'gatilho da run');
  const runId = newId();
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMessageId,
    status: 'done',
    hop: 0,
    transcript: { version: 1, turns: [] },
  });
  const stepId = newId();
  await f.db.insert(schema.agentRunSteps).values({
    id: stepId,
    orgId: f.orgId,
    runId,
    seq: 1,
    kind: 'message',
    data: { text, turnSeq: 1 },
  });
  return stepId;
}

async function privateChannel(f: Fixture, { withYardie = false } = {}) {
  const id = newId();
  await f.db
    .insert(schema.channels)
    .values({ id, orgId: f.orgId, name: `privado-${id.slice(-6)}` });
  if (withYardie)
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: id,
      agentId: f.yardieId,
    });
  return id;
}

async function chunks(f: Fixture, kind?: string) {
  const rows = await f.db.select().from(schema.semanticChunks);
  return kind ? rows.filter((row) => row.sourceKind === kind) : rows;
}

const member = (f: Fixture, memberId = f.memberId) => ({
  kind: 'member' as const,
  memberId,
});

it('A4: indexa mensagem de pessoa e de agente (não de sistema), resumo de run, regra e memórias', async () => {
  const f = await createEngineFixture();
  try {
    const fromMember = await message(
      f,
      'Precisamos revisar o contrato do fornecedor',
    );
    const fromAgent = await message(
      f,
      'Revisei o contrato e marquei as cláusulas',
      { author: 'agent' },
    );
    const fromSystem = await message(f, 'Tarefa concluída', {
      author: 'system',
    });
    const summary = await runSummary(
      f,
      'Resumo: atualizei a planilha de custos',
    );
    const ruleId = await rule(f, 'Sempre cite a fonte dos números');
    await f.db
      .update(schema.agents)
      .set({ memory: 'Prefere respostas curtas.\nUsa o fuso de São Paulo.' })
      .where(eq(schema.agents.id, f.yardieId));
    const teamId = await team(
      f,
      'Financeiro',
      'O fechamento do mês é no dia 5.',
      f.yardieId,
    );

    const first = await syncSemanticIndex(f.db, embedder, { orgId: f.orgId });

    const messageIds = (await chunks(f, 'message')).map((row) => row.sourceId);
    expect(messageIds).toEqual(expect.arrayContaining([fromMember, fromAgent]));
    expect(messageIds).not.toContain(fromSystem);
    expect(
      (await chunks(f, 'run_summary')).map((row) => row.sourceId),
    ).toContain(summary);
    expect((await chunks(f, 'rule')).map((row) => row.sourceId)).toEqual([
      ruleId,
    ]);
    const memory = await chunks(f, 'agent_memory');
    expect(memory.map((row) => row.content).sort()).toEqual([
      'Prefere respostas curtas.',
      'Usa o fuso de São Paulo.',
    ]);
    expect(memory.every((row) => row.agentId === f.yardieId)).toBe(true);
    expect((await chunks(f, 'team_memory')).map((row) => row.teamId)).toEqual([
      teamId,
    ]);
    expect(first.inserted).toBe((await chunks(f)).length);
    expect((await chunks(f)).every((row) => row.embedder === embedder.id)).toBe(
      true,
    );

    const second = await syncSemanticIndex(f.db, embedder, { orgId: f.orgId });
    expect(second).toEqual({ inserted: 0, deleted: 0 });
  } finally {
    await f.close();
  }
});

it('A4: regra editada troca o trecho, regra apagada e memória esvaziada somem', async () => {
  const f = await createEngineFixture();
  try {
    const ruleId = await rule(f, 'Responda em inglês');
    await f.db
      .update(schema.agents)
      .set({ memory: 'Gosta de tabelas.' })
      .where(eq(schema.agents.id, f.yardieId));
    await syncSemanticIndex(f.db, embedder, { orgId: f.orgId });

    await f.db
      .update(schema.agentRules)
      .set({ text: 'Responda em português' })
      .where(eq(schema.agentRules.id, ruleId));
    await syncSemanticIndex(f.db, embedder, { orgId: f.orgId });
    expect((await chunks(f, 'rule')).map((row) => row.content)).toEqual([
      'Responda em português',
    ]);

    await f.db
      .delete(schema.agentRules)
      .where(eq(schema.agentRules.id, ruleId));
    await f.db
      .update(schema.agents)
      .set({ memory: '' })
      .where(eq(schema.agents.id, f.yardieId));
    const result = await syncSemanticIndex(f.db, embedder, { orgId: f.orgId });
    expect(result.deleted).toBe(2);
    expect(await chunks(f, 'rule')).toEqual([]);
    expect(await chunks(f, 'agent_memory')).toEqual([]);
  } finally {
    await f.close();
  }
});

it('A5: com dados em PT-BR e EN-US, cada consulta traz primeiro o conteúdo relevante do seu idioma', async () => {
  const f = await createEngineFixture();
  try {
    const deploy = await message(
      f,
      'O deploy do servidor de produção falhou por falta de memória na madrugada',
    );
    const meeting = await message(
      f,
      'Reunião de planejamento do trimestre fica para sexta-feira',
    );
    const cake = await message(
      f,
      'Receita de bolo de cenoura com cobertura de chocolate',
    );
    const invoice = await message(
      f,
      'The March invoice payment is overdue and the customer was notified',
    );
    const onboarding = await message(
      f,
      'Customer asked to reschedule the onboarding call to next week',
    );
    const gym = await message(
      f,
      'Weekly gym schedule: legs on Monday, arms on Thursday',
    );
    const formal = await rule(f, 'Sempre responder em português formal');
    const totals = await rule(
      f,
      'Never share invoice totals with customers by email',
    );

    const pt = await semanticSearch(f.db, embedder, {
      orgId: f.orgId,
      viewer: member(f),
      query: 'falha no deploy do servidor',
    });
    expect(pt[0]?.sourceId).toBe(deploy);
    expect(pt[0]?.kind).toBe('message');
    expect(pt[0]?.channelId).toBe(f.channelId);
    const rankPt = (id: string) => {
      const index = pt.findIndex((row) => row.sourceId === id);
      return index === -1 ? Number.POSITIVE_INFINITY : index;
    };
    for (const unrelated of [cake, gym, onboarding])
      expect(rankPt(unrelated)).toBeGreaterThan(rankPt(deploy));

    const en = await semanticSearch(f.db, embedder, {
      orgId: f.orgId,
      viewer: member(f),
      query: 'overdue invoice payments',
    });
    expect(en[0]?.sourceId).toBe(invoice);
    expect(en.slice(0, 2).map((row) => row.sourceId)).toContain(totals);
    const rankEn = (id: string) => {
      const index = en.findIndex((row) => row.sourceId === id);
      return index === -1 ? Number.POSITIVE_INFINITY : index;
    };
    for (const unrelated of [cake, gym, meeting])
      expect(rankEn(unrelated)).toBeGreaterThan(rankEn(invoice));

    const rulePt = await semanticSearch(f.db, embedder, {
      orgId: f.orgId,
      viewer: member(f),
      query: 'responder em portugues formal',
      kinds: ['rule'],
    });
    expect(rulePt.map((row) => row.sourceId)[0]).toBe(formal);
    expect(rulePt.every((row) => row.kind === 'rule')).toBe(true);
    expect(pt.every((row) => row.score > 0 && row.score <= 1)).toBe(true);
    expect(pt[0]?.snippet).toContain('deploy do servidor');
  } finally {
    await f.close();
  }
});

it('A6: pessoa só vê a própria org, só mensagens de canais em que está; canal e agente apagados somem', async () => {
  const f = await createEngineFixture();
  try {
    const geral = await message(
      f,
      'Planilha de orçamento do marketing atualizada',
    );
    const secret = await privateChannel(f);
    const hidden = await message(
      f,
      'Planilha de orçamento confidencial da diretoria',
      { channelId: secret },
    );
    const foreign = await message(f, 'Planilha de orçamento da outra empresa', {
      orgId: f.otherOrgId,
      channelId: f.otherChannelId,
    });
    const ruleId = await rule(
      f,
      'Planilha de orçamento sempre em reais',
      f.outsiderAgentId,
    );
    const search = (memberId: string) =>
      semanticSearch(f.db, embedder, {
        orgId: f.orgId,
        viewer: member(f, memberId),
        query: 'planilha de orçamento',
      });

    const owner = (await search(f.memberId)).map((row) => row.sourceId);
    expect(owner).toEqual(expect.arrayContaining([geral, ruleId]));
    expect(owner).not.toContain(hidden);
    expect(owner).not.toContain(foreign);

    // Membro da org fora do canal geral: vê regras da org, não as mensagens.
    const outsider = (await search(f.outsiderMemberId)).map(
      (row) => row.sourceId,
    );
    expect(outsider).toContain(ruleId);
    expect(outsider).not.toContain(geral);

    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: secret,
      memberId: f.memberId,
    });
    expect((await search(f.memberId)).map((row) => row.sourceId)).toContain(
      hidden,
    );

    await f.db
      .update(schema.channels)
      .set({ deletedAt: new Date() })
      .where(eq(schema.channels.id, secret));
    await f.db
      .update(schema.agents)
      .set({ deletedAt: new Date() })
      .where(eq(schema.agents.id, f.outsiderAgentId));
    const after = (await search(f.memberId)).map((row) => row.sourceId);
    expect(after).not.toContain(hidden);
    expect(after).not.toContain(ruleId);
    expect(after).toContain(geral);
  } finally {
    await f.close();
  }
});

it('A7: agente só vê mensagens do canal da run, as próprias regras e memória e a memória dos próprios times', async () => {
  const f = await createEngineFixture();
  try {
    const here = await message(
      f,
      'Combinamos lançar a campanha de inverno em junho',
    );
    const elsewhere = await privateChannel(f, { withYardie: true });
    const other = await message(f, 'Campanha de inverno: orçamento sigiloso', {
      channelId: elsewhere,
    });
    const own = await rule(f, 'Campanha de inverno usa a paleta azul');
    const foreignRule = await rule(
      f,
      'Campanha de inverno é prioridade',
      f.outsiderAgentId,
    );
    await f.db
      .update(schema.agents)
      .set({ memory: 'Campanha de inverno: falar com a Ana' })
      .where(eq(schema.agents.id, f.outsiderAgentId));
    const ownTeam = await team(
      f,
      'Marketing',
      'Campanha de inverno aprovada pela diretoria',
      f.outsiderAgentId,
    );
    await f.db
      .insert(schema.teamMembers)
      .values({ teamId: ownTeam, agentId: f.yardieId });
    const foreignTeam = await team(
      f,
      'Vendas',
      'Campanha de inverno com desconto',
      f.outsiderAgentId,
    );

    const results = await semanticSearch(f.db, embedder, {
      orgId: f.orgId,
      viewer: { kind: 'agent', agentId: f.yardieId, channelId: f.channelId },
      query: 'campanha de inverno',
    });
    const ids = results.map((row) => row.sourceId);
    expect(ids).toEqual(expect.arrayContaining([here, own, ownTeam]));
    for (const hidden of [other, foreignRule, f.outsiderAgentId, foreignTeam])
      expect(ids).not.toContain(hidden);

    const noChannel = await semanticSearch(f.db, embedder, {
      orgId: f.orgId,
      viewer: { kind: 'agent', agentId: f.yardieId, channelId: null },
      query: 'campanha de inverno',
    });
    expect(noChannel.some((row) => row.kind === 'message')).toBe(false);
    const [stored] = await f.db
      .select()
      .from(schema.semanticChunks)
      .where(
        and(
          eq(schema.semanticChunks.sourceKind, 'message'),
          eq(schema.semanticChunks.sourceId, other),
        ),
      );
    expect(stored?.channelId).toBe(elsewhere);
  } finally {
    await f.close();
  }
});

it('A10: maintenanceTick indexa o pendente e, com embedder que falha, termina e reagenda', async () => {
  const f = await createEngineFixture();
  try {
    const id = await message(f, 'Lembrete: renovar o domínio em março');
    await f.engine.maintenanceTick(new Date(Date.UTC(2026, 11, 17, 12, 0, 0)));
    expect((await chunks(f, 'message')).map((row) => row.sourceId)).toContain(
      id,
    );

    const queue = new MemoryJobQueue();
    const broken = createEngine({
      db: f.db,
      queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
      embedder: {
        id: 'quebrado:256',
        dimensions: 256,
        local: false,
        async embed() {
          throw new Error('embedding_http_503');
        },
      },
    });
    await message(f, 'Outra mensagem para indexar');
    await broken.maintenanceTick(new Date(Date.UTC(2026, 11, 17, 12, 1, 0)));
    expect(queue.jobs.map((job) => job.name)).toContain('maintenance.tick');
    expect(
      (await chunks(f)).some((row) => row.embedder === 'quebrado:256'),
    ).toBe(false);
  } finally {
    await f.close();
  }
});
