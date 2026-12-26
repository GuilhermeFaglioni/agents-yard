import { expect, it } from 'bun:test';
import { readFile } from 'node:fs/promises';
import {
  type AgentFilesMigrationConflict,
  type BrainEvent,
  type BrainTurnWire,
  type CliAuthorize,
  type FsResult,
  type ModelProviderWire,
  PROTOCOL_VERSION,
  type ProviderLoginCancel,
  type ProviderLoginStart,
  type ProviderLoginUpdate,
  type ProviderLogout,
  type ProviderStatus,
} from './index';

it('A1: v14 anuncia Codex e valida os quadros de login por provedor', async () => {
  const provider: ModelProviderWire = {
    kind: 'chatgpt_subscription',
    id: 'provider-1',
  };
  const start: ProviderLoginStart = {
    type: 'provider.login.start',
    id: 'login-1',
    orgId: 'org-1',
    providerId: provider.id ?? '',
  };
  const cancel: ProviderLoginCancel = {
    type: 'provider.login.cancel',
    id: start.id,
  };
  const logout: ProviderLogout = {
    type: 'provider.logout',
    id: 'logout-1',
    orgId: start.orgId,
    providerId: start.providerId,
  };
  const status: ProviderStatus = {
    type: 'provider.status',
    id: 'status-1',
    orgId: start.orgId,
    providerId: start.providerId,
  };
  const update: ProviderLoginUpdate = {
    type: 'provider.login.update',
    id: start.id,
    orgId: start.orgId,
    providerId: start.providerId,
    status: 'pending',
    verificationUrl: 'https://auth.example.test/device',
    userCode: 'ABCD-EFGH',
  };
  expect(PROTOCOL_VERSION).toBe(14);
  expect(provider.kind).toBe('chatgpt_subscription');
  expect(start.type).toBe('provider.login.start');
  expect(cancel.type).toBe('provider.login.cancel');
  expect(logout.type).toBe('provider.logout');
  expect(status.type).toBe('provider.status');
  expect(update.status).toBe('pending');

  const schema = JSON.parse(
    await readFile(
      new URL('../schema/frames.schema.json', import.meta.url),
      'utf8',
    ),
  ) as {
    $defs: {
      modelProviderWire: {
        allOf: { then: { required: string[] } }[];
      };
      hello: { properties: { executors: { properties: { codex: unknown } } } };
      providerLoginStart: unknown;
      providerLoginCancel: unknown;
      providerLogout: unknown;
      providerStatus: unknown;
      providerLoginUpdate: unknown;
    };
  };
  expect(schema.$defs.modelProviderWire.allOf[0]?.then.required).toContain(
    'id',
  );
  expect(
    schema.$defs.hello.properties.executors.properties.codex,
  ).toBeDefined();
  expect(schema.$defs.providerLoginStart).toBeDefined();
  expect(schema.$defs.providerLoginCancel).toBeDefined();
  expect(schema.$defs.providerLogout).toBeDefined();
  expect(schema.$defs.providerStatus).toBeDefined();
  expect(schema.$defs.providerLoginUpdate).toBeDefined();
});

it('A13: protocol carries rules, skills, follow-up, and filesystem frames', async () => {
  const event: BrainEvent = { type: 'session', sessionId: 'session-1' };
  const done: BrainEvent = { type: 'done', text: 'complete', sessionId: null };
  const brainError: BrainEvent = {
    type: 'error',
    code: 'unknown',
    message: 'failure',
    retryable: false,
  };
  const toolCall: BrainEvent = {
    type: 'tool_call',
    toolUseId: 'toolu-1',
    name: 'Write',
    input: {},
    origin: 'cli',
  };
  const toolResult: BrainEvent = {
    type: 'tool_result',
    toolUseId: 'toolu-1',
    ok: true,
    output: 'created',
  };
  const migrationConflict: AgentFilesMigrationConflict = {
    type: 'agent.files_migration_conflict',
    agentId: 'agent-1',
    legacyPath: 'agents/helper-agent1-legado',
    activePath: 'orgs/org-1/agents/agent-1',
  };
  const turn: BrainTurnWire = {
    orgId: 'org-1',
    runId: 'run-1',
    agent: {
      id: 'agent-1',
      handle: 'helper',
      name: 'Helper',
      model: null,
      effort: 'low',
    },
    sessionKey: 'agent-1:channel-1',
    resumeSessionId: null,
    systemPrompt: 'Stable instructions',
    prompt: 'Turn prompt',
    toolToken: 'turn-secret',
    cwd: 'orgs/org-1/agents/agent-1',
    tools: ['Read', 'Glob', 'Grep'],
    addDirs: ['orgs/org-1/workspace', 'tasks/0193abcd1234'],
    rules: [{ id: 'rule-1', text: 'Evite ações destrutivas' }],
    skills: [
      {
        id: 'skill-1',
        name: 'review',
        whenToUse: 'Revisões',
        files: [{ path: 'SKILL.md', content: '# Review' }],
      },
    ],
    followUp: { mode: 'checkups', intervalMinutes: 15 },
  };
  const fsList = {
    type: 'fs.list',
    id: 'fs-1',
    orgId: 'org-1',
    root: { kind: 'workspace' },
    path: '',
  };
  const fsResult: FsResult = {
    type: 'fs.result',
    id: 'fs-1',
    ok: true,
    result: { entries: [] },
  };
  const cliAuthorize: CliAuthorize = {
    type: 'cli.authorize',
    id: 'cli-1',
    runId: 'run-1',
    turnSeq: 0,
    cliToolId: 'gh',
    argv: ['repo', 'list'],
    cwd: '/work',
    home: '/runner/home',
  };
  expect(PROTOCOL_VERSION).toBe(14);
  expect(event.type).toBe('session');
  expect(done.type).toBe('done');
  expect(brainError.type).toBe('error');
  expect(toolCall.type).toBe('tool_call');
  expect(toolResult.type).toBe('tool_result');
  expect(migrationConflict.type).toBe('agent.files_migration_conflict');
  expect(turn.prompt).toBe('Turn prompt');
  expect(turn.addDirs).toEqual(['orgs/org-1/workspace', 'tasks/0193abcd1234']);
  expect(turn.followUp).toEqual({ mode: 'checkups', intervalMinutes: 15 });
  expect(fsList.root).toEqual({ kind: 'workspace' });
  expect(fsList.orgId).toBe('org-1');
  expect(fsResult.ok).toBe(true);
  expect(cliAuthorize.home).toBe('/runner/home');

  const schema = JSON.parse(
    await readFile(
      new URL('../schema/frames.schema.json', import.meta.url),
      'utf8',
    ),
  ) as {
    title: string;
    $defs: {
      hello: { properties: { protocolVersion: { const: number } } };
      welcome: { properties: { protocolVersion: { const: number } } };
      fsList: { properties: { orgId: { type: string } }; required: string[] };
      agentFilesMigrationConflict: {
        properties: { type: { const: string } };
      };
      cliAuthorize: {
        properties: { home: { type: string } };
        required: string[];
      };
      brainTurnWire: {
        properties: {
          orgId: { type: string };
          cwd: { type: string };
          tools: { type: string; items: { type: string } };
          addDirs: { type: string; items: { type: string } };
          agent: {
            properties: {
              effort: { enum: Array<string | null>; type: string[] };
            };
            required: string[];
          };
        };
        required: string[];
      };
    };
  };
  expect(schema.title).toBe('Agents Yard runner protocol v14');
  expect(schema.$defs.hello.properties.protocolVersion.const).toBe(14);
  expect(schema.$defs.welcome.properties.protocolVersion.const).toBe(14);
  expect(schema.$defs.fsList.properties.orgId.type).toBe('string');
  expect(schema.$defs.fsList.required).toContain('orgId');
  expect(schema.$defs.cliAuthorize.properties.home.type).toBe('string');
  expect(schema.$defs.cliAuthorize.required).toContain('home');
  expect(schema.$defs.agentFilesMigrationConflict.properties.type.const).toBe(
    'agent.files_migration_conflict',
  );
  expect(schema.$defs.brainTurnWire.properties.orgId.type).toBe('string');
  expect(schema.$defs.brainTurnWire.properties.cwd.type).toBe('string');
  expect(schema.$defs.brainTurnWire.properties.agent.properties.effort).toEqual(
    {
      type: ['string', 'null'],
      enum: ['low', 'medium', 'high', 'xhigh', 'max', null],
    },
  );
  expect(schema.$defs.brainTurnWire.properties.agent.required).toContain(
    'effort',
  );
  expect(schema.$defs.brainTurnWire.properties.tools).toEqual({
    type: 'array',
    items: { type: 'string' },
  });
  expect(schema.$defs.brainTurnWire.properties.addDirs).toEqual({
    type: 'array',
    items: { type: 'string' },
  });
  expect(schema.$defs.brainTurnWire.required).not.toContain('tools');
  expect(schema.$defs.brainTurnWire.required).not.toContain('addDirs');
  expect(turn.tools).toEqual(['Read', 'Glob', 'Grep']);
});

it('A20: protocolo v11 exige hello.capabilities e carrega os frames de tela', async () => {
  expect(PROTOCOL_VERSION).toBe(14);
  const schema = JSON.parse(
    await readFile(
      new URL('../schema/frames.schema.json', import.meta.url),
      'utf8',
    ),
  );
  const defs = schema.$defs;
  expect(defs.hello.required).toContain('capabilities');
  expect(defs.hello.properties.protocolVersion.const).toBe(14);
  expect(defs.welcome.properties.protocolVersion.const).toBe(14);
  for (const name of [
    'screenStarted',
    'screenFrame',
    'screenWatch',
    'screenControl',
    'screenControlAck',
    'screenInput',
    'screenStop',
    'screenEnded',
    'screenPermissions',
    'evidenceUpload',
    'evidenceStored',
    'browserHelpResolved',
    'browserProfileDelete',
    'browserProfileDeleted',
  ])
    expect(defs[name]).toBeDefined();
  expect(defs.screenInput.required).toContain('sessionKind');
  expect(defs.capabilitiesRefresh).toBeDefined();
  expect(defs.capabilitiesUpdated).toBeDefined();
  expect(defs.screenFrame.properties.data.maxLength).toBe(273068);
  expect(defs.evidenceStored.required).toEqual(
    expect.arrayContaining(['runId', 'seq', 'kind', 'evidenceId', 'ok']),
  );
  expect(defs.brainTurnWire.properties.browser).toBeDefined();
  expect(defs.brainTurnWire.properties.desktop).toBeDefined();
  const hello: import('./index').Hello = {
    type: 'hello',
    token: 't',
    protocolVersion: 14,
    os: 'darwin',
    arch: 'arm64',
    runnerVersion: 'x',
    executors: {
      claude: { available: true, version: '1' },
      codex: { available: false, version: null },
    },
    capabilities: {
      browser: { installed: true, version: '1.57.0' },
      desktop: {
        platform: 'darwin',
        supported: true,
        accessibility: 'granted',
        screenRecording: 'denied',
      },
    },
  };
  expect(hello.capabilities.desktop.screenRecording).toBe('denied');
});

it('A1: v14 declara o Codex e os quadros de login por código', async () => {
  const schema = await Bun.file(
    new URL('../schema/frames.schema.json', import.meta.url),
  ).json();
  const defs = schema.$defs;
  expect(defs.hello.properties.executors.properties.codex).toEqual({
    type: 'object',
    properties: {
      available: { type: 'boolean' },
      version: { type: ['string', 'null'] },
    },
    required: ['available', 'version'],
    additionalProperties: false,
  });
  expect(defs.modelProviderWire.properties.kind.enum).toContain(
    'chatgpt_subscription',
  );
  expect(defs.modelProviderWire.properties.id.type).toBe('string');
  for (const name of [
    'providerLoginStart',
    'providerLoginCancel',
    'providerLogout',
    'providerStatus',
    'providerLoginUpdate',
  ]) {
    expect(defs[name]).toBeDefined();
    expect(
      schema.oneOf.some(
        (entry: { $ref?: string }) => entry.$ref === `#/$defs/${name}`,
      ),
    ).toBe(true);
  }
  expect(defs.providerLoginUpdate.properties.status.enum).toEqual([
    'pending',
    'connected',
    'disconnected',
    'failed',
  ]);
});

// Passo 15 · 02 (docs/specs/passo-15/02-provedores-de-ia.md)
it('A10: turn.provider existe no schema e provider_rejected é um código de erro', async () => {
  const schema = await Bun.file(
    new URL('../schema/frames.schema.json', import.meta.url),
  ).json();
  expect(schema.$defs.brainTurnWire.properties.provider).toEqual({
    $ref: '#/$defs/modelProviderWire',
  });
  expect(schema.$defs.modelProviderWire.additionalProperties).toBe(false);
  expect(schema.$defs.brainErrorCode.enum).toContain('provider_rejected');
});
