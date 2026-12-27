import { describe, expect, it } from 'bun:test';
import type {
  ApprovalDTO,
  CliToolDTO,
  McpServerDTO,
  TaskDTO,
  TeamDTO,
} from '../chat/types';
import {
  activeWorktrees,
  buildCliBody,
  buildMcpBody,
  cliUsable,
  mcpUsable,
  parseMcpApproval,
  secretsPatch,
  splitArgs,
  validateCliDraft,
  validateGitRepo,
  validateMcpDraft,
} from './model';

const row = (
  over: Partial<Parameters<typeof secretsPatch>[0][number]> = {},
) => ({
  id: 'r1',
  name: 'TOKEN',
  value: '',
  existing: true,
  swapping: false,
  ...over,
});

describe('secretsPatch', () => {
  it('sem mudanças mantém os segredos e nunca envia valor', () => {
    expect(secretsPatch([row()], ['TOKEN'])).toEqual({ kind: 'keep' });
  });
  it('trocar exige o valor novo; com valor envia o registro inteiro', () => {
    expect(secretsPatch([row({ swapping: true })], ['TOKEN'])).toEqual({
      kind: 'error',
      reason: 'value',
    });
    expect(
      secretsPatch([row({ swapping: true, value: 'novo' })], ['TOKEN']),
    ).toEqual({ kind: 'set', env: { TOKEN: 'novo' } });
  });
  it('adicionar variável com outras "definido" pede os valores de todas', () => {
    const rows = [
      row(),
      row({ id: 'r2', name: 'B', existing: false, value: 'x' }),
    ];
    expect(secretsPatch(rows, ['TOKEN'])).toEqual({
      kind: 'error',
      reason: 'value',
    });
  });
  it('remover tudo envia registro vazio', () => {
    expect(secretsPatch([], ['TOKEN'])).toEqual({ kind: 'set', env: {} });
  });
  it('nome inválido ou repetido é erro', () => {
    const bad = row({ existing: false, name: '1ABC', value: 'v' });
    expect(secretsPatch([bad], [])).toEqual({ kind: 'error', reason: 'name' });
    const a = row({ existing: false, value: 'v' });
    const b = row({ id: 'r2', existing: false, value: 'w' });
    expect(secretsPatch([a, b], [])).toEqual({
      kind: 'error',
      reason: 'duplicate',
    });
  });
  it('criação sem variáveis não envia nada', () => {
    expect(secretsPatch([], [])).toEqual({ kind: 'keep' });
  });
});

describe('splitArgs', () => {
  it('separa por espaço respeitando aspas', () => {
    expect(splitArgs('-y @mcp/server "./meu dir" \'a b\'')).toEqual([
      '-y',
      '@mcp/server',
      './meu dir',
      'a b',
    ]);
    expect(splitArgs('  ')).toEqual([]);
  });
});

const baseMcp = {
  name: 'GitHub',
  transport: 'http' as const,
  url: 'https://mcp.exemplo.dev/github',
  auth: 'none' as const,
  trusted: false,
  headerName: 'Authorization',
  headerValue: '',
  headerSwap: false,
  command: '',
  args: '',
  env: [] as ReturnType<typeof row>[],
  clientId: '',
  clientSecret: '',
};

describe('validateMcpDraft', () => {
  it('aceita um HTTP sem autenticação', () => {
    expect(
      validateMcpDraft(baseMcp, { editing: false, headerSet: false }),
    ).toEqual({});
  });
  it('nome: reservado, "__", vírgula e vazio são recusados', () => {
    for (const name of ['', 'yard', 'YARD', 'a__b', 'a,b', '-x', 'a b'])
      expect(
        validateMcpDraft(
          { ...baseMcp, name },
          { editing: false, headerSet: false },
        ).name,
      ).toBe(true);
    expect(
      validateMcpDraft(
        { ...baseMcp, name: 'git.hub-2' },
        { editing: false, headerSet: false },
      ).name,
    ).toBeUndefined();
  });
  it('URL só http/https', () => {
    for (const url of ['', 'file:///x', 'ftp://x.com', 'abc'])
      expect(
        validateMcpDraft(
          { ...baseMcp, url },
          { editing: false, headerSet: false },
        ).url,
      ).toBe(true);
  });
  it('cabeçalho exige nome e valor na criação; na edição o valor "definido" basta', () => {
    const d = { ...baseMcp, auth: 'header' as const };
    expect(
      validateMcpDraft(d, { editing: false, headerSet: false }).header,
    ).toBe(true);
    expect(
      validateMcpDraft(
        { ...d, headerValue: 'Bearer x' },
        { editing: false, headerSet: false },
      ).header,
    ).toBeUndefined();
    expect(validateMcpDraft(d, { editing: true, headerSet: true }).header).toBe(
      undefined,
    );
    expect(
      validateMcpDraft(
        { ...d, headerSwap: true },
        { editing: true, headerSet: true },
      ).header,
    ).toBe(true);
  });
  it('stdio exige comando', () => {
    const d = { ...baseMcp, transport: 'stdio' as const, url: '' };
    expect(
      validateMcpDraft(d, { editing: false, headerSet: false }).command,
    ).toBe(true);
    expect(
      validateMcpDraft(
        { ...d, command: 'npx' },
        { editing: false, headerSet: false },
      ),
    ).toEqual({});
  });
});

describe('buildMcpBody', () => {
  it('HTTP sem auth não leva segredo', () => {
    expect(buildMcpBody(baseMcp, { editing: false, original: null })).toEqual({
      name: 'GitHub',
      transport: 'http',
      auth: 'none',
      trusted: false,
      url: 'https://mcp.exemplo.dev/github',
    });
  });
  it('cabeçalho novo vira headers {nome: valor}', () => {
    const body = buildMcpBody(
      { ...baseMcp, auth: 'header', headerValue: 'Bearer abc' },
      { editing: false, original: null },
    );
    expect(body).toMatchObject({
      auth: 'header',
      headers: { Authorization: 'Bearer abc' },
    });
  });
  it('edição sem trocar o cabeçalho não reenvia headers', () => {
    const body = buildMcpBody(
      { ...baseMcp, auth: 'header' },
      {
        editing: true,
        original: { secretNames: ['Authorization'] } as McpServerDTO,
      },
    );
    expect('headers' in body).toBe(false);
  });
  it('OAuth leva client id/secret só quando preenchidos', () => {
    const none = buildMcpBody(
      { ...baseMcp, auth: 'oauth' },
      { editing: false, original: null },
    );
    expect('oauthClientId' in none).toBe(false);
    const adv = buildMcpBody(
      { ...baseMcp, auth: 'oauth', clientId: 'cid', clientSecret: 'sec' },
      { editing: false, original: null },
    );
    expect(adv).toMatchObject({
      oauthClientId: 'cid',
      oauthClientSecret: 'sec',
    });
  });
  it('stdio: comando, args separados e env só quando mudou', () => {
    const d = {
      ...baseMcp,
      transport: 'stdio' as const,
      url: '',
      command: 'npx',
      args: '-y pkg',
      env: [row({ existing: false, name: 'LOG', value: 'debug' })],
    };
    expect(buildMcpBody(d, { editing: false, original: null })).toEqual({
      name: 'GitHub',
      transport: 'stdio',
      auth: 'none',
      trusted: false,
      command: 'npx',
      args: ['-y', 'pkg'],
      env: { LOG: 'debug' },
    });
    const edit = buildMcpBody(
      { ...d, env: [row({ name: 'LOG' })] },
      { editing: true, original: { secretNames: ['LOG'] } as McpServerDTO },
    );
    expect('env' in edit).toBe(false);
  });
});

describe('validateCliDraft / buildCliBody', () => {
  const draft = {
    name: 'GitHub CLI',
    command: 'gh',
    description: 'Issues e PRs',
    trusted: false,
    env: [row({ existing: false, name: 'GH_TOKEN', value: 'tok' })],
  };
  it('nome e comando obrigatórios; comando sem espaços/operadores', () => {
    expect(validateCliDraft(draft)).toEqual({});
    expect(validateCliDraft({ ...draft, name: '' }).name).toBe(true);
    for (const command of ['', 'gh pr', 'gh&&ls', 'a;b'])
      expect(validateCliDraft({ ...draft, command }).command).toBe(true);
  });
  it('corpo na criação leva env; na edição só se mudou', () => {
    expect(buildCliBody(draft, { original: null })).toEqual({
      name: 'GitHub CLI',
      command: 'gh',
      description: 'Issues e PRs',
      trusted: false,
      env: { GH_TOKEN: 'tok' },
    });
    const same = buildCliBody(
      { ...draft, env: [row({ name: 'GH_TOKEN' })] },
      { original: { envNames: ['GH_TOKEN'] } as CliToolDTO },
    );
    expect('env' in same).toBe(false);
  });
});

describe('usabilidade nas Conexões do agente', () => {
  const mcp = (over: Partial<McpServerDTO>): McpServerDTO => ({
    id: 'm',
    name: 'M',
    transport: 'http',
    auth: 'none',
    trusted: false,
    secretNames: [],
    hasCredentials: false,
    oauthStatus: 'disconnected',
    oauthExpiresAt: null,
    ...over,
  });
  it('só OAuth não conectado é bloqueado', () => {
    expect(mcpUsable(mcp({}))).toBe(true);
    expect(mcpUsable(mcp({ auth: 'header' }))).toBe(true);
    expect(mcpUsable(mcp({ auth: 'oauth', oauthStatus: 'connected' }))).toBe(
      true,
    );
    for (const oauthStatus of ['expired', 'pending', 'disconnected'] as const)
      expect(mcpUsable(mcp({ auth: 'oauth', oauthStatus }))).toBe(false);
  });
  it('CLI ausente é bloqueada; unknown segue utilizável', () => {
    const cli = (availability: CliToolDTO['availability']) =>
      ({ availability }) as CliToolDTO;
    expect(cliUsable(cli('installed'))).toBe(true);
    expect(cliUsable(cli('unknown'))).toBe(true);
    expect(cliUsable(cli('missing'))).toBe(false);
  });
});

describe('validateGitRepo', () => {
  it('dev exige URL e branch; esquemas e credenciais embutidas recusados', () => {
    expect(validateGitRepo('', 'main')).toEqual({ repoUrl: true });
    expect(validateGitRepo('https://github.com/a/b.git', '')).toEqual({
      baseBranch: true,
    });
    for (const url of [
      'ext::sh -c x',
      'file:///x',
      'https://user:tok@github.com/a/b.git',
      'https://-evil.com/x',
      'github.com/a/b',
    ])
      expect(validateGitRepo(url, 'main').repoUrl).toBe(true);
    for (const url of [
      'https://github.com/a/b.git',
      'ssh://git@github.com/a/b.git',
      'git://host/a/b.git',
    ])
      expect(validateGitRepo(url, 'main')).toEqual({});
    expect(
      validateGitRepo('https://github.com/a/b.git', 'a..b').baseBranch,
    ).toBe(true);
    expect(
      validateGitRepo('https://github.com/a/b.git', 'feat/x-1').baseBranch,
    ).toBe(undefined);
  });
});

describe('activeWorktrees', () => {
  const task = (over: Partial<TaskDTO>): TaskDTO =>
    ({
      id: 't',
      title: 'T',
      status: 'in_progress',
      parentTaskId: null,
      rootTaskId: null,
      assignee: { kind: 'team', id: 'tm1', name: 'Dev' },
      ...over,
    }) as unknown as TaskDTO;
  const team = { id: 'tm1' } as TeamDTO;
  it('uma por tarefa raiz ativa do time, com pasta e branch de 12 caracteres', () => {
    const list = activeWorktrees(team, [
      task({ id: 'a1b2c3d4e5f6a7b8', title: 'Deploy' }),
      task({ id: 'zzzzzzzzzzzzzzzz', status: 'done' }),
      task({ id: 'sub0000000000000', parentTaskId: 'a1b2c3d4e5f6a7b8' }),
      task({
        id: 'other00000000000',
        assignee: { kind: 'team', id: 'tm2', name: 'x' },
      }),
      task({
        id: 'agent0000000000',
        assignee: {
          kind: 'agent',
          id: 'a1',
          handle: 'x',
          name: 'x',
          avatar: null,
        },
      }),
    ]);
    expect(list).toEqual([
      {
        id: 'a1b2c3d4e5f6',
        taskId: 'a1b2c3d4e5f6a7b8',
        title: 'Deploy',
        branch: 'yard/a1b2c3d4e5f6',
      },
    ]);
  });
});

describe('parseMcpApproval', () => {
  const appr = (detail: string): ApprovalDTO =>
    ({ detail, title: 'x' }) as ApprovalDTO;
  it('extrai servidor e ferramenta de mcp__servidor__ferramenta', () => {
    expect(parseMcpApproval(appr('mcp__github__create_issue'))).toEqual({
      server: 'github',
      tool: 'create_issue',
      elicitation: false,
    });
    expect(parseMcpApproval(appr('mcp__git.hub-2__a__b'))).toEqual({
      server: 'git.hub-2',
      tool: 'a__b',
      elicitation: false,
    });
  });
  it('outras aprovações não são MCP', () => {
    expect(parseMcpApproval(appr('Bash: ls'))).toBeNull();
    expect(parseMcpApproval(appr('mcp__yard__send_message'))).toBeNull();
  });
});
