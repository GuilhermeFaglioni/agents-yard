import { ApiError, type ChatApi, type SkillFileRef } from './api';
import { MEMORY_LIMIT, type SkillDTO } from './types';

type Ws = {
  agents: Map<string, { id: string }>;
  teams: Map<string, { id: string; members: string[] }>;
};
type Api = Pick<
  ChatApi,
  | 'agentMemory'
  | 'setAgentMemory'
  | 'teamMemory'
  | 'setTeamMemory'
  | 'skills'
  | 'agentSkills'
  | 'teamSkills'
  | 'skillContent'
  | 'skillFiles'
  | 'createSkill'
  | 'updateSkill'
  | 'setSkillTargets'
  | 'setSkillAgents'
  | 'importSkillZip'
  | 'importSkillDirectory'
  | 'deleteSkill'
  | 'addSkillFile'
  | 'deleteSkillFile'
>;

/** Memórias e skills falsas (passo 7) para `VITE_FAKE=1` e testes: mesmo contrato das rotas do servidor. */
export function createFakePasso7(ws: Ws): { api: Api } {
  let counter = 900;
  const agentMem = new Map<string, string>([
    ['a3', 'Prefere respostas curtas.'],
  ]);
  const teamMem = new Map<string, string>([['tm1', 'Repo em ./app']]);
  type Row = SkillDTO & { body: string; files: SkillFileRef[] };
  const rows: Row[] = [
    skill('s1', 'revisao-pr', 'Revisar pull requests', 'workspace', [], []),
    skill('s2', 'deploy', 'Publicar em produção', 'agents', [], ['a3']),
    skill(
      's3',
      'qa-checklist',
      'Antes de entregar ao Dev',
      'teams',
      ['tm1'],
      [],
    ),
    skill('s4', 'copy-reels', 'Legendas de Reels', 'teams', ['tm2'], []),
  ];
  function skill(
    id: string,
    name: string,
    whenToUse: string,
    scope: SkillDTO['scope'],
    teamIds: string[],
    agentIds: string[],
  ): Row {
    return {
      id,
      name,
      whenToUse,
      scope,
      teamIds,
      agentIds,
      fileNames: [],
      hasInstructions: true,
      body: `# ${name}\n1. Siga o passo a passo.`,
      files: [],
    };
  }
  const dto = (r: Row): SkillDTO => ({
    id: r.id,
    name: r.name,
    whenToUse: r.whenToUse,
    scope: r.scope,
    teamIds: [...r.teamIds],
    agentIds: [...r.agentIds],
    fileNames: r.files.map((f) => f.name),
    hasInstructions: r.body.length > 0,
  });
  const find = (id: string) => {
    const r = rows.find((x) => x.id === id);
    if (!r) throw new ApiError(404, 'not_found');
    return r;
  };
  const checkMemory = (m: string) => {
    if (Array.from(m).length > MEMORY_LIMIT)
      throw new ApiError(400, 'invalid_body');
    return m;
  };
  const teamsOf = (agentId: string) =>
    [...ws.teams.values()]
      .filter((t) => t.members.includes(agentId))
      .map((t) => t.id);
  return {
    api: {
      agentMemory: async (_o, id) => agentMem.get(id) ?? '',
      setAgentMemory: async (_o, id, m) => {
        agentMem.set(id, checkMemory(m));
        return m;
      },
      teamMemory: async (_o, id) => teamMem.get(id) ?? '',
      setTeamMemory: async (_o, id, m) => {
        teamMem.set(id, checkMemory(m));
        return m;
      },
      skills: async () => rows.map(dto),
      agentSkills: async (_o, agentId) => {
        const mine = teamsOf(agentId);
        return rows
          .filter(
            (r) =>
              r.scope === 'workspace' ||
              (r.scope === 'agents' && r.agentIds.includes(agentId)) ||
              (r.scope === 'teams' && r.teamIds.some((t) => mine.includes(t))),
          )
          .map(dto);
      },
      teamSkills: async (_o, teamId) =>
        rows
          .filter(
            (r) =>
              r.scope === 'workspace' ||
              (r.scope === 'teams' && r.teamIds.includes(teamId)),
          )
          .map(dto),
      skillContent: async (_o, id) => find(id).body,
      skillFiles: async (_o, id) => find(id).files.map((f) => ({ ...f })),
      createSkill: async (_o, input) => {
        if (
          input.scope !== 'workspace' &&
          !input.teamIds.length &&
          !input.agentIds.length
        )
          throw new ApiError(400, 'invalid_body');
        const r: Row = {
          ...skill(
            `s${++counter}`,
            input.name,
            input.whenToUse,
            input.scope,
            input.teamIds,
            input.agentIds,
          ),
          body: input.instructionsMarkdown,
        };
        rows.push(r);
        return dto(r);
      },
      updateSkill: async (_o, id, patch) => {
        const r = find(id);
        if (patch.name !== undefined) r.name = patch.name;
        if (patch.whenToUse !== undefined) r.whenToUse = patch.whenToUse;
        if (patch.instructionsMarkdown !== undefined)
          r.body = patch.instructionsMarkdown;
        return dto(r);
      },
      setSkillTargets: async (_o, id, t) => {
        const r = find(id);
        // como o servidor: o escopo exige ao menos um destino
        if (
          (t.scope === 'agents' && t.agentIds.length === 0) ||
          (t.scope === 'teams' && t.teamIds.length === 0)
        )
          throw new ApiError(400, 'invalid_body');
        r.scope = t.scope;
        r.teamIds = t.scope === 'teams' ? [...t.teamIds] : [];
        r.agentIds = t.scope === 'agents' ? [...t.agentIds] : [];
        return dto(r);
      },
      setSkillAgents: async (_o, id, agentIds) => {
        const r = find(id);
        if (r.scope !== 'agents') throw new ApiError(404, 'not_found');
        // como o servidor: o escopo "agentes" exige ao menos um destino
        if (agentIds.length === 0) throw new ApiError(400, 'invalid_body');
        r.agentIds = [...agentIds];
        return dto(r);
      },
      importSkillZip: async (_o, file, agentIds) => {
        const r: Row = {
          ...skill(
            `s${++counter}`,
            file.name.replace(/\.zip$/i, ''),
            'Importada de ZIP',
            'agents',
            [],
            agentIds,
          ),
          body: '',
        };
        rows.push(r);
        return dto(r);
      },
      importSkillDirectory: async (_o, entries, agentIds) => {
        const name = entries[0]?.path.split('/')[0] ?? 'pasta';
        const r: Row = {
          ...skill(
            `s${++counter}`,
            name,
            'Importada de pasta',
            'agents',
            [],
            agentIds,
          ),
          body: '',
        };
        rows.push(r);
        return dto(r);
      },
      deleteSkill: async (_o, id) => {
        rows.splice(rows.indexOf(find(id)), 1);
      },
      addSkillFile: async (_o, id, name) => {
        const r = find(id);
        if (r.files.some((f) => f.name === name))
          throw new ApiError(409, 'already_exists');
        const f = { id: `f${++counter}`, name };
        r.files.push(f);
        return f;
      },
      deleteSkillFile: async (_o, id, fileId) => {
        const r = find(id);
        r.files = r.files.filter((f) => f.id !== fileId);
      },
    },
  };
}
