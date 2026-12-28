import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq, sql } from 'drizzle-orm';
import {
  sampleGif,
  sampleJpeg,
  samplePdf,
  samplePng,
  sampleWebp,
} from './attachment-samples';
import { inspectAttachment, loadAttachment } from './attachments';
import { createModelProvider, updateModelSettings } from './model-providers';
import { createEngineFixture } from './test-utils';
import type { BrainTurn } from './types';

// Passo 15 · 03 (docs/specs/passo-15/03-logo-e-anexos.md)
type Fixture = Awaited<ReturnType<typeof createEngineFixture>>;
let f: Fixture;
let turns: BrainTurn[];
let previous: string | undefined;
beforeEach(async () => {
  previous = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
  turns = [];
  f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push(structuredClone(turn));
      yield { type: 'session', sessionId: `s${turns.length}` };
      yield { type: 'done', text: 'Oi.', sessionId: `s${turns.length}` };
    },
  }));
});
afterEach(async () => {
  await f.close();
  if (previous === undefined) delete process.env.SECRETS_KEY;
  else process.env.SECRETS_KEY = previous;
});
const code = (run: () => unknown) =>
  Promise.resolve()
    .then(run)
    .then(
      () => 'ok',
      (error: { code?: string }) => error.code ?? String(error),
    );
const post = (
  body: string,
  attachments: { name: string; content: Uint8Array }[] = [],
  clientId?: string,
) =>
  f.engine.postMessage({
    orgId: f.orgId,
    channelId: f.channelId,
    author: { kind: 'member', memberId: f.memberId },
    body,
    attachments,
    ...(clientId ? { clientId } : {}),
  });
const runAll = async (result: { runs: { id: string }[] }) => {
  for (const { id } of result.runs) await f.engine.executeRun(id);
};
const sent = (turn: BrainTurn | undefined) =>
  (turn?.attachments ?? []).map(({ name, inline }) => [name, inline]);

describe('conferência do arquivo', () => {
  it('A3: reconhece os tipos pelo conteúdo e acerta a extensão do nome', () => {
    const cases = [
      ['a.png', samplePng(5, 7), 'image/png', 'a.png'],
      ['a.png', sampleJpeg(5, 7), 'image/jpeg', 'a.jpg'],
      ['a.JPEG', sampleJpeg(5, 7), 'image/jpeg', 'a.JPEG'],
      ['a', sampleGif(5, 7), 'image/gif', 'a.gif'],
      ['a.webp', sampleWebp(5, 7), 'image/webp', 'a.webp'],
    ] as const;
    for (const [name, content, mediaType, saved] of cases)
      expect(inspectAttachment({ name, content })).toMatchObject({
        name: saved,
        mediaType,
        width: 5,
        height: 7,
      });
    expect(
      inspectAttachment({ name: 'x.pdf', content: samplePdf() }),
    ).toMatchObject({ mediaType: 'application/pdf', locked: false });
    expect(
      inspectAttachment({ name: 'x.pdf', content: samplePdf(true) }).locked,
    ).toBe(true);
  });

  it('A3: recusa arquivo cortado e não confunde texto com PDF protegido', async () => {
    for (const content of [
      samplePng(5, 7),
      sampleJpeg(5, 7),
      sampleGif(5, 7),
      sampleWebp(5, 7),
      samplePdf(),
    ])
      for (let end = 0; end < content.byteLength; end += 1) {
        const cut = content.subarray(0, end);
        const result = await code(() =>
          inspectAttachment({ name: 'a', content: cut }),
        );
        if (result !== 'attachment_type')
          throw new Error(`aceitou ${end} de ${content.byteLength}`);
      }
    // a miniatura inteira dentro do EXIF não vale pelo fim da foto
    const thumb = sampleJpeg(1, 1);
    const photo = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, thumb.byteLength + 2]),
      thumb,
      sampleJpeg(5, 7).subarray(2),
    ]);
    const type = (content: Uint8Array) =>
      code(() => inspectAttachment({ name: 'a', content }));
    expect(inspectAttachment({ name: 'a', content: photo }).width).toBe(5);
    expect(await type(photo.subarray(0, -2))).toBe('attachment_type');
    expect(await type(photo.subarray(0, -13))).toBe('attachment_type');
    // FF D9 dentro do cabeçalho dos dados não é o fim
    expect(
      await type(
        Buffer.concat([
          sampleJpeg(5, 7).subarray(0, -13),
          Buffer.from([0xff, 0xda, 0, 12, 0xff, 0xd9]),
        ]),
      ),
    ).toBe('attachment_type');
    // nem a revisão anterior do PDF vale pelo fim da atual
    const update =
      '\n2 0 obj\n<< >>\nendobj\nxref\n0 1\ntrailer\nstartxref\n9\n';
    for (let end = 2; end <= update.length; end += 1)
      expect(
        await type(
          Buffer.concat([samplePdf(), Buffer.from(update.slice(0, end))]),
        ),
      ).toBe('attachment_type');
    const revised = (tail: string) =>
      Buffer.concat([samplePdf(), Buffer.from(`\n2 0 obj\n<< >>\n${tail}`)]);
    expect(await type(revised('endobj\n'))).toBe('attachment_type');
    expect(await type(revised('endobj\nstartxref\n9\n%%EOF\n'))).toBe('ok');
    // conteúdo hostil não prende o servidor
    const started = performance.now();
    for (const filler of ['1', ' ', '1 ', '/Encrypt ', '\xff'])
      for (const base of [samplePdf(), sampleJpeg(), sampleGif()])
        await type(Buffer.concat([base, Buffer.alloc(2 << 20, filler)]));
    expect(performance.now() - started).toBeLessThan(2000);
    const text = Buffer.from(
      samplePdf().toString('latin1').replace('/Catalog', '/Catalog % /Encrypt'),
      'latin1',
    );
    expect(inspectAttachment({ name: 'a.pdf', content: text }).locked).toBe(
      false,
    );
  });

  it('A8: o nome guardado não tem caminho, controle nem quebra de linha', () => {
    const name = (value: string) =>
      inspectAttachment({ name: value, content: samplePng() }).name;
    expect(name('../../etc/pass\nwd.png')).toBe('.._.._etc_passwd.png');
    expect(name('C:\\x\\foto da área.png')).toBe('C_x_foto da área.png');
    expect(name('...')).toBe('anexo.png');
    expect(name(`${'a'.repeat(300)}.png`).length).toBeLessThanOrEqual(100);
  });

  it('A3: recusa tipo, dimensão e tamanho fora do limite com código próprio', async () => {
    const check = (content: Uint8Array) =>
      code(() => inspectAttachment({ name: 'a.png', content }));
    expect(await check(Buffer.from('\0\0\0 ftypmp42'))).toBe('attachment_type');
    expect(await check(Buffer.alloc(0))).toBe('attachment_type');
    expect(await check(samplePng(2001, 10))).toBe('attachment_dimensions');
    expect(await check(samplePng(0, 10))).toBe('attachment_type');
    expect(await check(samplePng(2, 2, 3_932_160))).toBe(
      'attachment_too_large',
    );
    expect(await check(samplePdf(false, 10 * 1024 * 1024))).toBe(
      'attachment_too_large',
    );
  });
});

describe('mensagem', () => {
  it('A2: volta com os anexos na ordem, sem o conteúdo; só com anexo vale', async () => {
    const { message } = await post('', [
      { name: 'planta.png', content: samplePng(5, 7) },
      { name: 'contrato.pdf', content: samplePdf() },
    ]);
    expect(message.body).toBe('');
    expect(message.attachments).toEqual([
      {
        id: expect.any(String),
        name: 'planta.png',
        mediaType: 'image/png',
        size: samplePng(5, 7).byteLength,
        width: 5,
        height: 7,
      },
      {
        id: expect.any(String),
        name: 'contrato.pdf',
        mediaType: 'application/pdf',
        size: samplePdf().byteLength,
        width: null,
        height: null,
      },
    ]);
    const text = await post('oi');
    expect('attachments' in text.message).toBe(false);
    expect(await code(() => post('  '))).toBe('ValidationError');
  });

  it('A3: recusa mais de cinco e soma acima de 15 MB sem gravar nada', async () => {
    const png = { name: 'a.png', content: samplePng() };
    expect(await code(() => post('oi', new Array(6).fill(png)))).toBe(
      'attachment_count',
    );
    const big = { name: 'a.pdf', content: samplePdf(false, 8 * 1024 * 1024) };
    expect(await code(() => post('oi', [big, big]))).toBe('attachment_total');
    expect(await f.db.select().from(schema.messages)).toEqual([]);
  });

  it('A4: repetir o clientId não duplica mensagem nem anexos', async () => {
    const files = [{ name: 'a.png', content: samplePng() }];
    const first = await post('', files, 'c1');
    const again = await post('', files, 'c1');
    expect(again.created).toBe(false);
    expect(again.message).toEqual(first.message);
    expect(await f.db.select().from(schema.messageAttachments)).toHaveLength(1);
  });

  it('A5: o conteúdo só sai com a organização e o canal certos', async () => {
    const { message } = await post('', [
      { name: 'a.png', content: samplePng() },
    ]);
    const id = message.attachments?.[0]?.id ?? '';
    const load = (orgId: string, channelId: string, attachmentId: string) =>
      loadAttachment(f.db, { orgId, channelId, attachmentId });
    expect(
      Buffer.from((await load(f.orgId, f.channelId, id))?.content ?? []).equals(
        samplePng(),
      ),
    ).toBe(true);
    expect(await load(f.orgId, f.otherChannelId, id)).toBeNull();
    expect(await load(f.otherOrgId, f.channelId, id)).toBeNull();
    expect(await load(f.orgId, f.channelId, 'x')).toBeNull();
  });
});

describe('turno', () => {
  const png = { name: 'planta.png', content: samplePng() };
  const pdf = { name: 'contrato.pdf', content: samplePdf() };

  it('A6: a mensagem atual vai embutida; no contexto seguinte vai só o arquivo', async () => {
    await runAll(await post('@yardie veja', [png, pdf]));
    expect(sent(turns[0])).toEqual([
      ['planta.png', true],
      ['contrato.pdf', true],
    ]);
    expect(turns[0]?.attachments?.[0]?.contentBase64).toBe(
      samplePng().toString('base64'),
    );
    expect(turns[0]?.prompt).toContain(
      '@yardie veja (anexos: planta.png, contrato.pdf)',
    );
    // no Postgres o horário tem microssegundos, que o Date do JavaScript perde
    await f.db.execute(
      sql`update messages set created_at = date_trunc('milliseconds', created_at) + interval '7 microseconds'`,
    );
    // sessão retomada: a mensagem já vista não volta
    await runAll(await post('@yardie e agora?'));
    expect(turns[1]?.resumeSessionId).toBe('s1');
    expect(sent(turns[1])).toEqual([]);
    expect(turns[1]?.prompt).not.toContain('@yardie veja');
    // mensagem de pessoa sem acionar ninguém: entra no contexto, só como arquivo
    await post('olhem isto', [png]);
    await runAll(await post('@yardie viu?'));
    expect(sent(turns[2])).toEqual([['planta.png', false]]);
    expect(turns[2]?.prompt).toContain('olhem isto (anexos: planta.png)');
  });

  it('A6: a continuação do mesmo turno não reenvia', async () => {
    const result = await post('@yardie veja', [png]);
    await f.db
      .update(schema.agentRuns)
      .set({ turnSeq: 2, brainSessionId: 'anterior' })
      .where(eq(schema.agentRuns.id, result.runs[0]?.id ?? ''));
    // sem o hash da sessão o engine recomeça a conversa; aí o anexo precisa voltar
    await runAll(result);
    expect(turns[0]?.resumeSessionId).toBeNull();
    expect(sent(turns[0])).toEqual([['planta.png', true]]);
    const [row] = await f.db.select().from(schema.agentRuns);
    await f.db.update(schema.agentRuns).set({
      status: 'queued',
      turnSeq: 3,
      brainSessionId: row?.brainSessionId,
      brainSessionPromptHash: row?.brainSessionPromptHash,
    });
    await f.engine.executeRun(row?.id ?? '');
    expect(turns[1]?.resumeSessionId).toBe('s1');
    expect(sent(turns[1])).toEqual([]);
  });

  it('A6: a tentativa que caiu antes de o agente responder reenvia', async () => {
    await f.close();
    f = await createEngineFixture(() => ({
      kind: 'claude_code',
      async *run(turn) {
        turns.push(structuredClone(turn));
        yield { type: 'session', sessionId: 's1' };
        if (turns.length === 1) {
          yield { type: 'limit', resetsAt: null };
          yield {
            type: 'error',
            code: 'crashed',
            message: 'caiu',
            retryable: true,
          };
        } else yield { type: 'done', text: 'Oi.', sessionId: 's1' };
      },
    }));
    const result = await post('@yardie veja', [png]);
    await runAll(result);
    await runAll(result);
    expect(turns[1]?.resumeSessionId).toBe('s1');
    expect(sent(turns[1])).toEqual([['planta.png', true]]);
  });

  it('A6: provedor compatível e PDF com senha vão só como arquivo', async () => {
    await runAll(
      await post('@yardie veja', [
        png,
        { name: 'senha.pdf', content: samplePdf(true) },
      ]),
    );
    expect(sent(turns[0])).toEqual([
      ['planta.png', true],
      ['senha.pdf', false],
    ]);
    const provider = await createModelProvider(f.db, f.orgId, {
      name: 'DeepSeek',
      kind: 'anthropic_compatible',
      key: 'k',
      baseUrl: 'https://api.deepseek.com/anthropic',
      model: 'm',
    });
    await updateModelSettings(f.db, f.orgId, { agentProviderId: provider.id });
    await runAll(await post('@yardie veja', [png]));
    expect(sent(turns[1]).at(0)).toEqual(['planta.png', false]);
  });

  it('A11: assinatura ChatGPT embute imagem e envia PDF só como arquivo', async () => {
    const provider = await createModelProvider(f.db, f.orgId, {
      name: 'Assinatura ChatGPT',
      kind: 'chatgpt_subscription' as never,
    });
    await updateModelSettings(f.db, f.orgId, {
      agentProviderId: provider.id,
    });
    const [agent] = await f.db
      .select({ machineId: schema.agents.machineId })
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    if (!agent?.machineId) throw new Error('A11: agent has no machine');
    await f.db.insert(schema.modelProviderLogins).values({
      providerId: provider.id,
      machineId: agent.machineId,
      orgId: f.orgId,
      status: 'connected',
    });

    await runAll(
      await post('@yardie veja', [
        png,
        { name: 'contrato.pdf', content: samplePdf() },
      ]),
    );
    expect(sent(turns[0])).toEqual([
      ['planta.png', true],
      ['contrato.pdf', false],
    ]);
  });

  it('A16: assinatura ChatGPT não recebe CLI ligado e recebe aviso curto', async () => {
    const provider = await createModelProvider(f.db, f.orgId, {
      name: 'Assinatura ChatGPT',
      kind: 'chatgpt_subscription' as never,
    });
    await updateModelSettings(f.db, f.orgId, {
      agentProviderId: provider.id,
    });
    const [agent] = await f.db
      .select({ machineId: schema.agents.machineId })
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    if (!agent?.machineId) throw new Error('A16: agent has no machine');
    await f.db.insert(schema.modelProviderLogins).values({
      providerId: provider.id,
      machineId: agent.machineId,
      orgId: f.orgId,
      status: 'connected',
    });
    const cliToolId = newId();
    await f.db.insert(schema.cliTools).values({
      id: cliToolId,
      orgId: f.orgId,
      name: 'CLI ligado',
      command: 'example-cli',
      description: 'Texto privado da CLI',
      trusted: true,
    });
    await f.db.insert(schema.agentCliTools).values({
      agentId: f.yardieId,
      cliToolId,
    });

    await runAll(await post('@yardie faça a tarefa'));
    expect(turns[0]?.cliTools).toBeUndefined();
    expect(turns[0]?.systemPrompt).toContain(
      'CLIs conectados não funcionam neste motor.',
    );
    expect(turns[0]?.systemPrompt).not.toContain('CLI ligado');
    expect(turns[0]?.systemPrompt).not.toContain('Texto privado da CLI');
  });

  it('A6: acima de 15 MB no turno, os mais antigos são citados como omitidos', async () => {
    const big = (name: string) => ({
      name,
      content: samplePdf(false, 7 * 1024 * 1024),
    });
    await post('um', [big('antigo.pdf')]);
    await post('dois', [big('novo.pdf')]);
    await runAll(await post('@yardie veja', [big('atual.pdf')]));
    expect(sent(turns[0])).toEqual([
      ['atual.pdf', true],
      ['novo.pdf', false],
    ]);
    expect(turns[0]?.prompt).toMatch(/omitidos[^\n]*antigo\.pdf/);
  });

  it('A7: a tarefa leva os anexos da mensagem de origem', async () => {
    const { message } = await post('revisar contrato', [pdf]);
    await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      originMessageId: message.id,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Revisar',
      criteria: ['Lido'],
      assignee: { kind: 'agent', id: f.yardieId },
    });
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.reason, 'task'));
    await f.engine.executeRun(run?.id ?? newId());
    expect(sent(turns[0])).toEqual([['contrato.pdf', false]]);
  });
});
