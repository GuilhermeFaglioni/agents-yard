import { ApiError, type ChatApi, type TaskInput } from './api';
import type {
  AgentActivity,
  AgentDTO,
  ServerEvent,
  TaskAssignee,
  TaskDTO,
  TaskEventDTO,
  TaskStatus,
  TeamDTO,
} from './types';
import { DEFAULT_TOOLS } from './types';

/**
 * Workspace falso (agentes, times e tarefas do wireframe 02/03) para `bun run dev` com VITE_FAKE=1 e para os
 * testes. Guarda estado em memória e emite os mesmos eventos do servidor (`task.updated`, `team.updated`,
 * `agent.activity`...). Não é o servidor: só reproduz o contrato de `docs/specs/passo-5/00-contratos.md`.
 */
const ME = { id: 'm1', name: 'Ana' };
const iso = (minsAgo: number) =>
  new Date(Date.now() - minsAgo * 60_000).toISOString();

type Seed = {
  id: string;
  handle: string;
  name: string;
  description: string;
  role: AgentDTO['role'];
  model: string | null;
  activity: AgentActivity;
};
const SEED_AGENTS: Seed[] = [
  {
    id: 'a1',
    handle: 'yardie',
    name: 'Yardie',
    description:
      'Conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo.',
    role: 'workspace_bot',
    model: 'claude-sonnet-5-5',
    activity: { state: 'working', taskId: 't4', runId: 'r-seed-1' },
  },
  {
    id: 'a2',
    handle: 'revisor',
    name: 'Revisor',
    description: 'Revisa textos e código, aponta problemas e sugere melhorias.',
    role: 'agent',
    model: 'claude-opus-5-5',
    activity: { state: 'working', taskId: 't3', runId: 'r-seed-3' },
  },
  {
    id: 'a3',
    handle: 'teste',
    name: 'Renato Augusto',
    description:
      'Cuida dos testes para que cada entrega chegue ao Dev com a verificação feita antes.',
    role: 'agent',
    model: 'claude-sonnet-5-5',
    activity: { state: 'waiting', taskId: 't1', runId: 'r-seed-2' },
  },
  {
    id: 'a4',
    handle: 'bia',
    name: 'Bia',
    description: 'Cria Reels e carrosséis e agenda as publicações.',
    role: 'agent',
    model: 'claude-sonnet-5-5',
    activity: { state: 'offline' },
  },
  {
    id: 'a5',
    handle: 'leo',
    name: 'Léo',
    description: 'Escreve roteiros e legendas a partir dos temas definidos.',
    role: 'agent',
    model: 'claude-haiku-5-5',
    activity: { state: 'idle' },
  },
];

export function createFakeWorkspace(emit: (e: ServerEvent) => void) {
  let counter = 500;
  const agents = new Map<string, AgentDTO>();
  const teams = new Map<
    string,
    {
      id: string;
      name: string;
      description: string;
      avatar: unknown;
      leader: string;
      members: string[];
      kind: TeamDTO['kind'];
      envInstructions: string;
      repoUrl: string | null;
      baseBranch: string | null;
      gitCredentialCliId: string | null;
    }
  >();
  const tasks = new Map<string, TaskDTO>();
  const events = new Map<string, TaskEventDTO[]>();

  for (const s of SEED_AGENTS)
    agents.set(s.id, {
      id: s.id,
      handle: s.handle,
      name: s.name,
      description: s.description,
      instructions: `Você é ${s.name}. ${s.description}`,
      model: s.model,
      effort: null,
      role: s.role,
      tools: [...DEFAULT_TOOLS],
      avatar: null,
      machineId: s.activity.state === 'offline' ? null : 'mc1',
      createdAt: iso(10_000),
      teams: [],
      activity: s.activity,
      openTasks: 0,
      mcpServerIds: [],
      cliToolIds: [],
    });
  const addTeam = (
    id: string,
    name: string,
    description: string,
    leader: string,
    members: string[],
    extra: Partial<
      Pick<
        NonNullable<ReturnType<typeof teams.get>>,
        | 'kind'
        | 'envInstructions'
        | 'repoUrl'
        | 'baseBranch'
        | 'gitCredentialCliId'
      >
    > = {},
  ) =>
    teams.set(id, {
      id,
      name,
      description,
      avatar: null,
      leader,
      members,
      kind: 'general',
      envInstructions: '',
      repoUrl: null,
      baseBranch: null,
      gitCredentialCliId: null,
      ...extra,
    });
  addTeam(
    'tm1',
    'Time Dev',
    'Desenvolvimento, revisão e entrega de software.',
    'a1',
    ['a1', 'a2', 'a3'],
    {
      kind: 'dev',
      repoUrl: 'https://github.com/acme/site.git',
      baseBranch: 'main',
      gitCredentialCliId: 'c1',
      envInstructions:
        'Repo em ./repo; rode bun install só se o lockfile mudar.',
    },
  );
  addTeam(
    'tm2',
    'Time Conteúdo',
    'Reels, carrosséis e gestão de redes sociais.',
    'a4',
    ['a4', 'a5'],
  );

  const assigneeOf = (kind: TaskAssignee['kind'], id: string): TaskAssignee => {
    if (kind === 'agent') {
      const a = agents.get(id);
      if (!a) throw new ApiError(400, 'invalid_body');
      return { kind, id, handle: a.handle, name: a.name, avatar: a.avatar };
    }
    if (kind === 'team') {
      const tm = teams.get(id);
      if (!tm) throw new ApiError(400, 'invalid_body');
      return { kind, id, name: tm.name };
    }
    return { kind, id, name: id === ME.id ? ME.name : id };
  };

  const recompute = () => {
    for (const t of tasks.values()) {
      const kids = [...tasks.values()].filter((k) => k.parentTaskId === t.id);
      t.subtasks = kids.map((k) => ({
        id: k.id,
        title: k.title,
        status: k.status,
        assignee: k.assignee,
      }));
      t.progress = {
        done: kids.filter((k) => k.status === 'done').length,
        total: kids.length,
      };
    }
    const blockedUnder = (id: string): boolean =>
      [...tasks.values()].some(
        (k) =>
          k.parentTaskId === id &&
          (k.status === 'blocked' || blockedUnder(k.id)),
      );
    for (const t of tasks.values()) t.hasBlockedChild = blockedUnder(t.id);
    for (const a of agents.values())
      a.openTasks = [...tasks.values()].filter(
        (t) =>
          t.assignee.kind === 'agent' &&
          t.assignee.id === a.id &&
          t.status !== 'done' &&
          t.status !== 'canceled',
      ).length;
    for (const [, tm] of teams) void tm;
  };
  const teamDto = (id: string): TeamDTO => {
    const tm = teams.get(id) as NonNullable<ReturnType<typeof teams.get>>;
    const lead = agents.get(tm.leader) as AgentDTO;
    return {
      id: tm.id,
      kind: tm.kind,
      envInstructions: tm.envInstructions,
      repoUrl: tm.repoUrl,
      baseBranch: tm.baseBranch,
      gitCredentialCliId: tm.gitCredentialCliId,
      name: tm.name,
      description: tm.description,
      avatar: tm.avatar,
      leader: { id: lead.id, handle: lead.handle, name: lead.name },
      members: tm.members.map((m) => {
        const a = agents.get(m) as AgentDTO;
        return { id: a.id, handle: a.handle, name: a.name, avatar: a.avatar };
      }),
      activeTasks: [...tasks.values()].filter(
        (t) =>
          t.assignee.kind === 'team' &&
          t.assignee.id === id &&
          t.status !== 'done' &&
          t.status !== 'canceled',
      ).length,
    };
  };
  const syncAgentTeams = () => {
    for (const a of agents.values())
      a.teams = [...teams.values()]
        .filter((tm) => tm.members.includes(a.id))
        .map((tm) => ({ id: tm.id, name: tm.name }));
  };

  const log = (
    taskId: string,
    kind: TaskEventDTO['kind'],
    actor: TaskEventDTO['actor'],
    data: Record<string, unknown> = {},
    minsAgo = 0,
  ) => {
    const list = events.get(taskId) ?? [];
    const e: TaskEventDTO = {
      id: `ev${++counter}`,
      taskId,
      seq: list.length + 1,
      kind,
      actor,
      data,
      createdAt: iso(minsAgo),
    };
    events.set(taskId, [...list, e]);
    return e;
  };
  const sys = { kind: 'system' } as const;
  const actorOf = (id: string) => {
    const a = agents.get(id);
    return a
      ? ({ kind: 'agent', id: a.id, name: a.name } as const)
      : ({ kind: 'member', id: ME.id, name: ME.name } as const);
  };

  const put = (
    id: string,
    title: string,
    over: {
      status?: TaskStatus;
      assignee: [TaskAssignee['kind'], string];
      parent?: string;
      description?: string;
      criteria: string[];
      verifier?: string;
      origin?: [string, string];
      blocker?: string;
      createdBy?: 'me' | string;
      age: number;
    },
  ) => {
    const assignee = assigneeOf(...over.assignee);
    const ver = agents.get(over.verifier ?? 'a2') as AgentDTO;
    const task: TaskDTO = {
      id,
      channelId: over.origin?.[0] ?? null,
      title,
      description: over.description ?? '',
      criteria: over.criteria.map((text, i) => ({
        id: `${id}-c${i + 1}`,
        text,
      })),
      status: over.status ?? 'in_progress',
      assignee,
      verifier: { id: ver.id, handle: ver.handle, name: ver.name },
      createdBy:
        over.createdBy && over.createdBy !== 'me'
          ? {
              kind: 'agent',
              id: over.createdBy,
              name: agents.get(over.createdBy)?.name ?? '',
            }
          : { kind: 'member', id: ME.id, name: ME.name },
      sourceMessageId: null,
      origin: over.origin
        ? {
            channelId: over.origin[0],
            channelName: over.origin[1],
            messageId: null,
          }
        : null,
      parentTaskId: over.parent ?? null,
      rootTaskId: over.parent
        ? (tasks.get(over.parent)?.rootTaskId ?? over.parent)
        : null,
      blocker: over.blocker
        ? { reason: over.blocker, needs: 'Chave SSH do servidor', by: 'agent' }
        : null,
      attempts: 0,
      createdAt: iso(over.age + 30),
      updatedAt: iso(over.age),
      completedAt: over.status === 'done' ? iso(over.age) : null,
      subtasks: [],
      progress: { done: 0, total: 0 },
      hasBlockedChild: false,
    };
    tasks.set(id, task);
    log(
      id,
      'created',
      actorOf(
        over.createdBy && over.createdBy !== 'me' ? over.createdBy : 'm1',
      ),
      {},
      over.age + 30,
    );
    log(id, 'started', sys, {}, over.age + 29);
    return task;
  };
  const geral: [string, string] = ['c1', 'geral'];
  const site: [string, string] = ['c2', 'dev-time'];
  put('t1', 'Landing do site', {
    assignee: ['agent', 'a3'],
    description:
      'Criar a landing page do Agents Yard e abrir PR com o resultado.',
    criteria: [
      'Página responde em mobile',
      'Lighthouse ≥ 90',
      'PR aberto no GitHub',
    ],
    origin: site,
    age: 5,
  });
  put('t1a', 'Layout mobile', {
    status: 'done',
    assignee: ['agent', 'a3'],
    parent: 't1',
    criteria: ['Breakpoints 360/768/1280'],
    origin: site,
    age: 40,
  });
  put('t1b', 'Otimizar imagens', {
    assignee: ['agent', 'a3'],
    parent: 't1',
    description: 'Comprimir e converter as imagens.',
    criteria: ['Todas em WebP', 'Peso total < 400 KB'],
    origin: site,
    age: 8,
  });
  put('t1b1', 'Converter para WebP', {
    assignee: ['agent', 'a3'],
    parent: 't1b',
    criteria: ['12 imagens convertidas'],
    origin: site,
    age: 9,
  });
  put('t1c', 'Abrir PR', {
    assignee: ['agent', 'a3'],
    parent: 't1',
    criteria: ['PR aberto no GitHub'],
    origin: site,
    age: 10,
  });
  put('t2', 'Refatorar autenticação', {
    assignee: ['agent', 'a1'],
    description: 'Trocar sessão por token curto + refresh.',
    criteria: ['Testes passando', 'PR aberto'],
    origin: geral,
    age: 12,
  });
  put('t8', 'Migrar banco para Postgres 17', {
    assignee: ['team', 'tm1'],
    description:
      'Atualizar o Postgres e validar migrações. O líder do time (Yardie) distribui as subtarefas.',
    criteria: ['Migrações aplicadas', 'Backup validado'],
    origin: geral,
    age: 14,
  });
  put('t8a', 'Backup do banco', {
    status: 'done',
    assignee: ['agent', 'a1'],
    parent: 't8',
    criteria: ['Backup validado'],
    origin: geral,
    age: 30,
  });
  put('t8b', 'Rodar migrações', {
    assignee: ['agent', 'a3'],
    parent: 't8',
    criteria: ['Migrações aplicadas'],
    origin: geral,
    age: 15,
  });
  put('t3', 'PR do checkout', {
    status: 'in_review',
    assignee: ['agent', 'a3'],
    description: 'Fluxo de checkout com Pix.',
    criteria: ['Testes passando', 'PR aberto'],
    origin: site,
    age: 3,
  });
  log(
    't3',
    'submitted',
    actorOf('a3'),
    {
      summary: 'Checkout com Pix pronto.',
      evidence: [
        { criterionId: 't3-c1', text: '42 testes passando em `bun test`.' },
        { criterionId: 't3-c2', text: 'PR #218 aberto.' },
      ],
    },
    3,
  );
  put('t4', 'Deploy em produção', {
    status: 'blocked',
    assignee: ['agent', 'a1'],
    description: 'Publicar a versão 1.4 no servidor.',
    criteria: ['Build ok', 'Deploy feito', 'Healthcheck ok'],
    origin: geral,
    blocker: 'Sem acesso ao servidor: preciso da chave SSH.',
    age: 20,
  });
  put('t4a', 'Build', {
    status: 'done',
    assignee: ['agent', 'a1'],
    parent: 't4',
    criteria: ['Build ok'],
    origin: geral,
    age: 35,
  });
  put('t4b', 'Subir servidor', {
    status: 'blocked',
    assignee: ['agent', 'a1'],
    parent: 't4',
    criteria: ['Deploy feito'],
    origin: geral,
    blocker: 'Sem acesso ao servidor: preciso da chave SSH.',
    age: 21,
  });
  log(
    't4',
    'blocked',
    actorOf('a1'),
    { reason: 'Sem acesso ao servidor: preciso da chave SSH.' },
    20,
  );
  put('t5', 'Checklist de deploy', {
    status: 'done',
    assignee: ['agent', 'a3'],
    criteria: ['Itens revisados', 'Publicado'],
    verifier: 'a1',
    origin: geral,
    age: 120,
  });
  put('t6', 'Enviar relatório ao financeiro', {
    status: 'done',
    assignee: ['agent', 'a3'],
    criteria: ['Enviado'],
    verifier: 'a1',
    origin: geral,
    age: 130,
  });
  put('t7', 'Sugestões para README', {
    status: 'done',
    assignee: ['agent', 'a2'],
    criteria: ['Lista entregue', 'Aprovada'],
    verifier: 'a1',
    origin: ['c3', 'conteudo'],
    age: 140,
  });
  put('t9', 'Aprovar orçamento do trimestre', {
    assignee: ['member', ME.id],
    description: 'Revisar a planilha e aprovar.',
    criteria: ['Planilha revisada', 'Aprovação registrada'],
    createdBy: 'a1',
    verifier: 'a1',
    age: 2,
  });
  put('t10', 'Calendário de posts da semana', {
    assignee: ['team', 'tm2'],
    criteria: ['7 posts agendados'],
    age: 25,
  });
  recompute();
  syncAgentTeams();

  const publish = (t: TaskDTO) => {
    recompute();
    t.updatedAt = new Date().toISOString();
    emit({ type: 'task.updated', task: { ...t } });
  };
  const setActivity = (id: string, activity: AgentActivity) => {
    const a = agents.get(id);
    if (!a) return;
    a.activity = activity;
    emit({ type: 'agent.activity', agentId: id, activity });
  };
  /** Atribuir a agente/time: o agente (ou o líder) passa a trabalhar um tempo e volta a ficar disponível. */
  const startWork = (task: TaskDTO) => {
    const id =
      task.assignee.kind === 'agent'
        ? task.assignee.id
        : task.assignee.kind === 'team'
          ? teams.get(task.assignee.id)?.leader
          : undefined;
    const a = id ? agents.get(id) : undefined;
    if (!id || !a || a.activity.state === 'offline') return;
    const runId = `r${++counter}`;
    setActivity(id, { state: 'working', runId, taskId: task.id });
    setTimeout(() => {
      if (agents.get(id)?.activity.runId === runId)
        setActivity(id, { state: 'idle' });
    }, 8000);
  };

  const filterTasks: ChatApi['tasks'] = async (_o, f = {}) => {
    const mineOk = (t: TaskDTO) =>
      (t.assignee.kind === 'member' && t.assignee.id === ME.id) ||
      (t.createdBy.kind === 'member' &&
        t.createdBy.id === ME.id &&
        (t.status === 'blocked' || t.status === 'in_review'));
    return [...tasks.values()]
      .filter((t) => {
        if (f.channelId && t.origin?.channelId !== f.channelId) return false;
        if (f.status && t.status !== f.status) return false;
        if (f.parentTaskId) {
          if (t.parentTaskId !== f.parentTaskId) return false;
        } else if (!f.includeSubtasks && !f.mine && t.parentTaskId)
          return false;
        if (
          f.assignee &&
          (t.assignee.kind !== f.assignee.kind ||
            t.assignee.id !== f.assignee.id)
        )
          return false;
        if (f.mine && !mineOk(t)) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((t) => ({ ...t }));
  };
  const load = (id: string) => {
    const t = tasks.get(id);
    if (!t) throw new ApiError(404, 'not_found');
    return t;
  };
  const closed = (t: TaskDTO) => t.status === 'done' || t.status === 'canceled';
  const descendants = (id: string): TaskDTO[] =>
    [...tasks.values()]
      .filter((k) => k.parentTaskId === id)
      .flatMap((k) => [k, ...descendants(k.id)]);

  const createTask = (input: TaskInput, parentId?: string): TaskDTO => {
    const title = input.title.trim();
    const criteria = input.criteria.map((c) => c.trim()).filter(Boolean);
    if (!title || criteria.length < 1) throw new ApiError(400, 'invalid_body');
    const id = `t${++counter}`;
    const t = put(id, title, {
      assignee: [input.assignee.kind, input.assignee.id],
      ...(parentId ? { parent: parentId } : {}),
      ...(input.description ? { description: input.description } : {}),
      criteria,
      ...(input.verifierAgentId
        ? { verifier: input.verifierAgentId }
        : { verifier: 'a1' }),
      ...(input.originChannelId
        ? { origin: [input.originChannelId, 'geral'] as [string, string] }
        : {}),
      age: 0,
    });
    t.status = input.assignee.kind === 'member' ? 'in_progress' : 'open';
    startWork(t);
    for (const sub of input.subtasks ?? []) {
      createTask(
        {
          title: sub.title,
          criteria: sub.criteria ?? ['Concluir a subtarefa.'],
          assignee: sub.assignee,
        },
        id,
      );
    }
    publish(t);
    return { ...t };
  };

  const api: Pick<
    ChatApi,
    | 'agents'
    | 'createAgent'
    | 'updateAgent'
    | 'deleteAgent'
    | 'teams'
    | 'createTeam'
    | 'updateTeam'
    | 'deleteTeam'
    | 'addTeamMember'
    | 'removeTeamMember'
    | 'tasks'
    | 'task'
    | 'createTask'
    | 'completeTask'
    | 'reviewTask'
    | 'commentTask'
    | 'cancelTask'
    | 'updateTask'
  > = {
    agents: async () => {
      recompute();
      syncAgentTeams();
      return [...agents.values()].map((a) => ({ ...a }));
    },
    createAgent: async (_o, input) => {
      if ([...agents.values()].some((a) => a.handle === input.handle))
        throw new ApiError(409, 'handle_taken');
      const a: AgentDTO = {
        id: `a${++counter}`,
        handle: input.handle,
        name: input.name,
        description: input.description,
        instructions: input.instructions,
        model: input.model,
        effort: input.effort,
        role: 'agent',
        tools: input.tools ? [...input.tools] : [...DEFAULT_TOOLS],
        avatar: null,
        machineId: 'mc1',
        createdAt: new Date().toISOString(),
        teams: [],
        activity: { state: 'idle' },
        openTasks: 0,
        mcpServerIds: [],
        cliToolIds: [],
      };
      agents.set(a.id, a);
      emit({ type: 'agent.updated', agent: { ...a } });
      return { ...a };
    },
    updateAgent: async (_o, id, input) => {
      const prev = agents.get(id);
      if (!prev) throw new ApiError(404, 'not_found');
      if (
        input.handle &&
        [...agents.values()].some(
          (a) => a.id !== id && a.handle === input.handle,
        )
      )
        throw new ApiError(409, 'handle_taken');
      const next = { ...prev, ...input } as AgentDTO;
      agents.set(id, next);
      emit({ type: 'agent.updated', agent: { ...next } });
      return { ...next };
    },
    deleteAgent: async (_o, id) => {
      const a = agents.get(id);
      if (!a) throw new ApiError(404, 'not_found');
      if (a.role === 'workspace_bot') throw new ApiError(409, 'workspace_bot');
      recompute();
      if (a.openTasks > 0 || [...teams.values()].some((t) => t.leader === id))
        throw new ApiError(409, 'agent_busy');
      agents.delete(id);
      for (const tm of teams.values())
        tm.members = tm.members.filter((m) => m !== id);
      emit({ type: 'agent.deleted', agentId: id });
    },
    teams: async () => [...teams.keys()].map(teamDto),
    createTeam: async (_o, input) => {
      const name = input.name.trim();
      if (!name || !agents.has(input.leaderAgentId))
        throw new ApiError(400, 'invalid_body');
      if ([...teams.values()].some((t) => t.name === name))
        throw new ApiError(409, 'team_name_taken');
      const id = `tm${++counter}`;
      const kind = input.kind ?? 'general';
      if (kind === 'dev' && (!input.repoUrl || !input.baseBranch))
        throw new ApiError(400, 'invalid_body');
      addTeam(
        id,
        name,
        input.description ?? '',
        input.leaderAgentId,
        [input.leaderAgentId],
        {
          kind,
          envInstructions: input.envInstructions ?? '',
          repoUrl: input.repoUrl ?? null,
          baseBranch: input.baseBranch ?? null,
          gitCredentialCliId: input.gitCredentialCliId ?? null,
        },
      );
      syncAgentTeams();
      const dto = teamDto(id);
      emit({ type: 'team.updated', team: dto });
      return dto;
    },
    updateTeam: async (_o, id, patch) => {
      const tm = teams.get(id);
      if (!tm) throw new ApiError(404, 'not_found');
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name) throw new ApiError(400, 'invalid_body');
        if ([...teams.values()].some((t) => t.id !== id && t.name === name))
          throw new ApiError(409, 'team_name_taken');
        tm.name = name;
      }
      if (patch.description !== undefined) tm.description = patch.description;
      if (patch.avatar !== undefined) tm.avatar = patch.avatar;
      if (patch.envInstructions !== undefined)
        tm.envInstructions = patch.envInstructions;
      if (patch.repoUrl !== undefined) tm.repoUrl = patch.repoUrl ?? null;
      if (patch.baseBranch !== undefined)
        tm.baseBranch = patch.baseBranch ?? null;
      if (patch.gitCredentialCliId !== undefined)
        tm.gitCredentialCliId = patch.gitCredentialCliId ?? null;
      if (patch.leaderAgentId) {
        if (!agents.has(patch.leaderAgentId))
          throw new ApiError(400, 'invalid_body');
        tm.leader = patch.leaderAgentId;
        if (!tm.members.includes(tm.leader)) tm.members.push(tm.leader);
      }
      syncAgentTeams();
      const dto = teamDto(id);
      emit({ type: 'team.updated', team: dto });
      return dto;
    },
    deleteTeam: async (_o, id) => {
      if (!teams.delete(id)) throw new ApiError(404, 'not_found');
      syncAgentTeams();
      emit({ type: 'team.deleted', teamId: id });
    },
    addTeamMember: async (_o, id, agentId) => {
      const tm = teams.get(id);
      if (!tm || !agents.has(agentId)) throw new ApiError(404, 'not_found');
      if (!tm.members.includes(agentId)) tm.members.push(agentId);
      syncAgentTeams();
      const dto = teamDto(id);
      emit({ type: 'team.updated', team: dto });
      return dto;
    },
    removeTeamMember: async (_o, id, agentId) => {
      const tm = teams.get(id);
      if (!tm) throw new ApiError(404, 'not_found');
      if (tm.leader === agentId)
        throw new ApiError(409, 'team_leader_required');
      tm.members = tm.members.filter((m) => m !== agentId);
      syncAgentTeams();
      const dto = teamDto(id);
      emit({ type: 'team.updated', team: dto });
      return dto;
    },
    tasks: filterTasks,
    task: async (_o, id) => ({
      task: { ...load(id) },
      events: [...(events.get(id) ?? [])],
    }),
    createTask: async (_o, input) => {
      if (input.parentTaskId) {
        const parent = load(input.parentTaskId);
        if (parent.status === 'in_review')
          throw new ApiError(409, 'task_closed');
        return createTask(input, input.parentTaskId);
      }
      return createTask(input);
    },
    commentTask: async (_o, id, body) => {
      const t = load(id);
      if (closed(t)) throw new ApiError(409, 'task_closed');
      const e = log(
        id,
        'commented',
        { kind: 'member', id: ME.id, name: ME.name },
        { body },
      );
      emit({ type: 'task.event', taskId: id, event: e });
      if (t.status === 'blocked') {
        t.status = 'in_progress';
        t.blocker = null;
        publish(t);
      }
      return { ...t };
    },
    cancelTask: async (_o, id) => {
      const t = load(id);
      if (closed(t)) throw new ApiError(409, 'task_closed');
      for (const x of [t, ...descendants(id)])
        if (!closed(x)) {
          x.status = 'canceled';
          const e = log(x.id, 'canceled', {
            kind: 'member',
            id: ME.id,
            name: ME.name,
          });
          emit({ type: 'task.event', taskId: x.id, event: e });
          publish(x);
        }
      return { ...t };
    },
    updateTask: async (_o, id, patch) => {
      const t = load(id);
      if (closed(t)) throw new ApiError(409, 'task_closed');
      if (patch.title !== undefined) t.title = patch.title;
      if (patch.description !== undefined) t.description = patch.description;
      if (patch.criteria)
        t.criteria = patch.criteria.map((c, i) => ({
          id: c.id ?? `${id}-n${++counter}-${i}`,
          text: c.text,
        }));
      const e = log(id, 'edited', { kind: 'member', id: ME.id, name: ME.name });
      emit({ type: 'task.event', taskId: id, event: e });
      publish(t);
      return { ...t };
    },
    completeTask: async (_o, id, input) => {
      const t = load(id);
      if (closed(t)) throw new ApiError(409, 'task_closed');
      if (t.assignee.kind !== 'member' || t.assignee.id !== ME.id)
        throw new ApiError(403, 'forbidden');
      if (
        !input.summary.trim() ||
        t.criteria.some(
          (c) =>
            !input.evidence.some(
              (e) => e.criterionId === c.id && e.text.trim(),
            ),
        )
      )
        throw new ApiError(400, 'invalid_body');
      const sub = log(
        id,
        'submitted',
        { kind: 'member', id: ME.id, name: ME.name },
        input,
      );
      emit({ type: 'task.event', taskId: id, event: sub });
      const own = t.createdBy.kind === 'member' && t.createdBy.id === ME.id;
      t.status = own ? 'done' : 'in_review';
      if (own) t.completedAt = new Date().toISOString();
      publish(t);
      return { ...t };
    },
    reviewTask: async (_o, id, input) => {
      const t = load(id);
      if (closed(t) || t.status === 'in_review')
        throw new ApiError(409, 'task_closed');
      if (
        !input.summary.trim() ||
        t.criteria.some(
          (c) =>
            !input.evidence.some(
              (e) => e.criterionId === c.id && e.text.trim(),
            ),
        )
      )
        throw new ApiError(400, 'invalid_body');
      const sub = log(
        id,
        'submitted',
        { kind: 'member', id: ME.id, name: ME.name },
        input,
      );
      emit({ type: 'task.event', taskId: id, event: sub });
      for (const x of [t, ...descendants(id)])
        if (!closed(x)) {
          x.status = 'in_review';
          publish(x);
        }
      return { ...t };
    },
  };
  return { api, agents, teams, tasks, setActivity };
}
