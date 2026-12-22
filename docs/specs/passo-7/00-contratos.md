# Passo 7 — Contratos

Fonte única das fatias do passo 7, refletindo as decisões finais em
`docs/passos/passo-7.md` e o comportamento de
`docs/design/README.md` / `docs/design/wireframes/07-arquivos-agente.html`. O passo 7 cobre
arquivos, ferramentas por agente, memórias de agente/time e skills. MCP, CLI e time dev ficam no
`docs/specs/passo-8/00-contratos.md` e usam o protocolo v8.

## §1 Dados

Migração `0015_*` ou posterior:

- `agents.tools` é JSON com nomes únicos de `Read, Glob, Grep, Write, Edit, Bash, WebFetch, WebSearch`.
  Agentes novos e existentes usam `Read, Glob, Grep, Write, Edit, Bash` por padrão.
- `agents.memory` é texto não nulo, padrão vazio, até 8.000 caracteres.
- `teams.memory` é texto não nulo, padrão vazio, até 8.000 caracteres.
- `agent_run_steps.kind` inclui:
  - `memory_updated` com `data={mode:'append'|'replace',chars:number}`;
  - `team_memory_updated` com `data={teamId,mode:'append'|'replace',chars:number}`;
  - `skill_used` com `data={skillId,name}`.
    Nenhum passo armazena texto de memória ou instruções. Os resumos são “Atualizou a memória do
    agente”, “Atualizou a memória do time” e “Usou a skill <nome>”.
- Cadastro de skills por organização:
  - `skills`: `id,org_id,name,when_to_use,instructions_markdown,scope,created_at,updated_at`,
    com `scope in ('workspace','teams','agents')`.
  - `skill_teams` e `skill_agents` guardam as listas de destinos para escopos `teams` e
    `agents`. Escopo `workspace` não usa listas; os outros dois exigem ao menos um destino e
    não podem misturar destinos de tipos diferentes.
  - `skill_files` armazena arquivos de apoio por nome relativo e bytes. Cada arquivo tem no
    máximo 10 MiB. Nomes repetidos na mesma skill e caminhos absolutos, `..` e symlinks são
    inválidos. `SKILL.md` pode ser importado para preencher nome, “quando usar” e instruções.
- Mudanças de cadastro, listas de destinos, ferramentas e memórias são persistidas antes da
  publicação de evento. Arquivos e segredos de skill nunca são incluídos nos DTOs de listagem.

## §2 Pastas, execução e montagem

- Raízes persistentes ficam sob `RUNNER_HOME/orgs/<orgId>/`:
  - `workspace/`: arquivos compartilhados por toda a organização;
  - `teams/<teamId>/`: arquivos do time;
  - `agents/<agentId>/`: arquivos próprios do agente, usando ID completo para sobreviver a
    renomeações.
- `RUNNER_HOME/tasks/<rootTaskId-12>` é scratch da árvore, nunca local canônico de entregáveis.
  Em tarefas de time, entregáveis ficam somente em `orgs/<orgId>/teams/<teamId>`; não se copiam
  para scratch.
- `tasks.verifier_agent_id` pode ser nulo quando não há agente independente; nesse caso, a tarefa
  aguarda revisão humana. A seleção padrão exclui responsável, criador agente e líderes dos times
  na cadeia da tarefa.
  Verificador escolhido por pessoa é respeitado; escolha em cadeia feita por agente é substituída.
- A primeira execução v7 migra `RUNNER_HOME/agents/<handle>-<agentId-8>` para a pasta nova do
  agente, de forma idempotente, preservando arquivos e permissões privadas. O runner não segue
  symlink como raiz. Se origem e destino já existem, preserva os dois: mantém o destino e renomeia
  a origem para `<handle>-<agentId-8>-legado`, sem mesclar nem sobrescrever, e registra aviso
  identificando o agente. Se esse nome já existir, usa o primeiro sufixo livre `-legado-2`,
  `-legado-3` etc. Depois da migração, o caminho novo é o ativo; o diretório legado fica
  disponível para cópia manual.
- Há uma máquina canônica por organização para Arquivos, workspace e pastas compartilhadas de time.
  A sincronização entre máquinas fica fora deste passo. Arquivos e tarefas usam o runner canônico;
  uma máquina sem acesso a essa raiz não é tratada como uma cópia autoritativa.
- Cada execução inclui o workspace, a pasta própria do agente, as pastas dos times de que ele é
  membro/líder e a pasta de tarefa quando aplicável. O `cwd` e cada `addDirs` são caminhos
  relativos a `RUNNER_HOME`, confinados à organização. Em execução atribuída a time, o `cwd` é
  `orgs/<orgId>/teams/<teamId>`; nos demais casos, inclusive conversa e tarefa atribuída
  diretamente a agente, é `orgs/<orgId>/agents/<agentId>`. Caminhos de skills são adicionados
  como diretórios de leitura. O passo 8 define exceção de cwd para time dev.
- `addDirs` libera as raízes necessárias ao CLI. `verify` recebe cópias descartáveis para executar
  verificações; as raízes persistentes permanecem somente leitura.
- Verify prepara uma cópia descartável das raízes relevantes (time raiz, pasta do responsável e
  scratch da tarefa) no runner. `cwd`, `addDirs` e `TMPDIR` apontam para essa cópia; `allowWrite`
  libera somente esse diretório. A cópia é apagada ao final. `Bash` roda automaticamente no sandbox;
  comandos fora dele são negados sem solicitação humana, e a política de rede permanece a atual.

## §3 Protocolo v7 (servidor ↔ runner)

- `PROTOCOL_VERSION = 7`. `hello` aceita somente versão 7 e `welcome.protocolVersion` também é
  7. Runner v6 ou anterior é recusado e fica incompatível/offline para novas execuções. O schema em
  `packages/protocol/schema/frames.schema.json` é a fonte de tipos TS/Go e fixtures.
- `turn` inclui `orgId`, `cwd`, `addDirs`, `tools` e `skills[]`:
  - `cwd` e `addDirs[]` são caminhos relativos normalizados ao `RUNNER_HOME`; não aceitam
    absoluto, `..` ou escape por symlink;
  - `skills[]` contém os dados necessários para materializar cada skill elegível no runner:
    `{id,name,whenToUse,instructionsMarkdown,files:[{name,contentBase64}]}`. É enviado pelo canal
    autenticado do runner, fora do prompt.
- O runner materializa skills em `orgs/<orgId>/skills/<skillId>/` com `SKILL.md` e arquivos de
  apoio, preserva nomes relativos validados e expõe a pasta como leitura no turno. O agente recebe
  no prompt somente nome e “quando usar”, mais a indicação para ler `skills/<skillId>/SKILL.md`
  com `Read` quando relevante. Instruções e anexos não são incluídos no prompt. Depois de uma
  leitura bem-sucedida do `SKILL.md` principal por `Read`, o engine registra uma única vez por
  skill/execução o passo `skill_used`. Skills não são consideradas usadas por aparecerem no prompt
  nem por leitura de arquivo de apoio.
- O filesystem usa frames correlacionados por `id`. Cada pedido inclui o `orgId` injetado pelo
  hub autenticado: `fs.list {id,orgId,root,path}`, `fs.read {id,orgId,root,path}`,
  `fs.write {id,orgId,root,path,contentBase64}`, `fs.delete {id,orgId,root,path}`,
  `fs.mkdir {id,orgId,root,path}`, `fs.move {id,orgId,root,from,to}`; resposta
  `fs.result {id,ok,result?}` ou erro
  `{id,ok:false,error:{code,message}}`.
  `root` é `{kind:'workspace'}` ou `{kind:'team'|'agent',id}`; caminhos são relativos à raiz.
- O runner autentica a organização pela conexão, valida a raiz, cada segmento e o caminho resolvido.
  Rejeita absoluto, `..`, symlinks percorridos, escape da raiz e move entre raízes. Symlinks podem
  aparecer em listagem com `kind:'symlink'`, mas não são lidos nem percorridos. `.git`,
  `node_modules` e `.cache` podem ser listados/lidos; write/delete/mkdir/move neles retorna
  `read_only`. Remover uma pasta apaga descendentes somente dentro da raiz.
- `fs.read` e `fs.write` limitam conteúdo decodificado a 10 MiB. Excesso retorna `too_large` sem
  truncar nem gravar parcialmente. Códigos mínimos: `machine_offline, invalid_path, not_found,
  already_exists, read_only, too_large, permission_denied, internal`.
- `packages/protocol/schema/frames.schema.json`, `packages/protocol/src/generated.ts`,
  `runner/protocol/frames.go`, `runner/executor.go`,
  `apps/server/src/machines/hub.ts` e `packages/protocol/README.md` devem manter paridade
  em v7.

## §4 Motor, ferramentas e memórias

- Em árvore atribuída a time, o prompt de sistema do líder instrui divisão por arquivo/área,
  ordenação de dependências, criação de subtarefa de revisão, criação de subtarefas de correção e
  nova revisão até aprovação e uso exclusivo da pasta do time para entregáveis. `tasks/<raiz>` é
  scratch sem cópias. Prompts de membros incluem a regra de pasta e instrução para reportar
  bloqueios. O sistema publica o cartão da tarefa raiz ao concluir, bloquear ou cancelar; `send_message`
  continua disponível para comunicações pedidas pela tarefa.
- Uma subtarefa de revisão chama `submit_review` com `verdict=approved|changes_requested` e
  apontamentos. `changes_requested` registra evento na raiz e acorda o responsável pai. A raiz
  não pode ser enviada enquanto o último veredito pedir mudanças ou houver ciclo de correção aberto.
  `approved` também acorda o responsável. Os eventos `review_verdict` e `fix_round` aparecem na
  Atividade em PT-BR e EN-US, com veredito, apontamentos e rodada. Depois de três ciclos, a raiz é
  bloqueada com `by=agent` para decisão humana.
- O verificador padrão exclui responsável, criador agente e líderes de todos os times na cadeia
  de tarefas. Escolhe agente ativo fora dessa cadeia; sem opção, `verifier` fica nulo e a tarefa
  aguarda revisão humana. Verificador explicitamente escolhido por pessoa é mantido. Escolha em
  cadeia feita por agente é substituída e a justificativa fica no evento `created`.

- O prompt inclui memória não vazia do agente como `Sua memória: <texto>`. Em toda execução
  diferente de `verify`, inclui a memória não vazia de cada time do qual o agente é membro ou
  líder no formato `Memória do time <nome>: <texto>`. O time ativo aparece primeiro; os demais
  aparecem em ordem determinística pelo nome. Agentes que não pertencem a um time não recebem
  memória de time. Memória não é enviada para `verify`.
- `update_memory` é ferramenta da ponte Yard em turnos normais e task, não em `verify`:
  `{mode:'append'|'replace',text}`. `append` separa textos não vazios com uma quebra de
  linha. Resultado final acima de 8.000 caracteres, agente inexistente ou execução inativa retorna
  `isError` sem mutação. Atualização e passo `memory_updated` são atômicos; evento de passo
  só é publicado após commit. Membros da organização podem ler a memória do agente; só owner pode
  editar pela API/web.
- `update_team_memory` é ferramenta da ponte Yard, disponível em toda execução diferente de
  `verify` para agente que pertença a pelo menos um time. Recebe
  `{mode:'append'|'replace',text,team?:string}`, onde `team` é nome ou ID. Se omitido, usa o time
  ativo; sem time ativo, usa o único time do agente; se houver mais de um, retorna `isError`
  listando os times do agente. Solicitação de time ao qual o agente não pertença como membro ou
  líder retorna `isError`. A ferramenta escreve somente no time resolvido. Qualquer membro pode
  atualizá-la por execução, sem exigir papel owner. Mesmas regras de append/limite/atomicidade se
  aplicam. Gera `team_memory_updated` sem conteúdo da memória. Na tela do time, qualquer membro
  também pode editar manualmente.
- `agents.tools` limita as ferramentas nativas passadas ao CLI. `WebFetch` e `WebSearch` só
  aparecem quando selecionadas e não pedem aprovação. `Bash`, `Edit` e `Write` passam pelo
  gateway conforme a política atual. `Read`, `Glob` e `Grep` não pedem aprovação quando
  confinados às raízes montadas. `NotebookEdit` não faz parte da lista configurável. `verify`
  ignora a seleção e usa `Read, Glob, Grep, Bash`; o Bash roda sem aprovação dentro da cópia e
  é negado fora dela. A cópia é removida ao final e as raízes persistentes não recebem escrita.
- Skills elegíveis são listadas no prompt com somente nome e “quando usar”. Workspace vale para
  todo agente da organização; `agents` vale para o agente selecionado; `teams` vale em toda execução
  diferente de `verify` para agente que pertença ou lidere um dos times selecionados. Em mensagem
  humana com `/<nome-da-skill>`, o prompt de turno instrui o agente elegível a ler `SKILL.md` com
  `Read` primeiro; para skill inelegível, informa que ela está indisponível para o agente. O agente
  lê instruções/arquivos pela
  ferramenta `Read` sob demanda; se `Read` estiver desativado, skills
  continuam visíveis mas indisponíveis, e a UI informa “Read desligado”. Uma remoção de destino ou
  skill aplica à próxima execução; nenhuma execução nova usa dados removidos.
- A sessão resumível do CLI e o hash SHA-256 do prompt de sistema, das ferramentas selecionadas e
  das skills elegíveis ficam persistidos juntos em `agent_runs`. Se qualquer uma dessas entradas
  mudar, a próxima execução inicia uma sessão nova e registra `resumedSession: false` e
  `promptChanged: true` no passo `context`. Sem retomada, o construtor inclui as 20 mensagens
  recentes anteriores ao gatilho para manter a continuidade da conversa.

## §5 DTOs, rotas, permissões e eventos

Todas as rotas de recurso ficam em sessão sob `/api/orgs/:orgId`, verificam associação à
organização e respondem erros `{error:{code,message}}`.

DTOs principais:

```ts
AgentDTO += {tools: ToolName[]}
AgentMemoryDTO = {agentId:string,memory:string} // leitura de membro; escrita de owner
TeamMemoryDTO = {teamId:string,memory:string} // membro do time
FileRoot = {kind:'workspace'} | {kind:'team'|'agent',id:string}
FileEntry = {name:string,kind:'file'|'directory'|'symlink',size:number,modifiedAt:string}
SkillDTO = {
  id:string,name:string,whenToUse:string,scope:'workspace'|'teams'|'agents',
  teamIds:string[],agentIds:string[],fileNames:string[],hasInstructions:boolean
} // metadados; nunca inclui instruções ou bytes dos anexos
StepDTO.kind += 'memory_updated'|'team_memory_updated'|'skill_used'
```

### Chat de tarefas (passo 7.15)

`MessageDTO` do canal acrescenta `taskRef: {id:string,status:'done'|'blocked'|'canceled}|null`.
Mensagens comuns e âncoras de tarefa têm `taskRef: null`. Ao fechar uma tarefa raiz, o servidor
insere no canal de origem uma mensagem `author:{kind:'system'}`, `taskId:<id da raiz>` e
`taskRef:{id:<id da raiz>,status}`. O corpo é `Tarefa concluída: <title>`, `Tarefa bloqueada:
<title>` ou `Tarefa cancelada: <title>`. A mensagem entra na ordem normal do canal e é entregue
por `message.created {type,message}` após commit.

```ts
type TaskRefDTO = { id: string; status: 'done' | 'blocked' | 'canceled' };
type BrainErrorCode =
  | 'machine_offline'
  | 'cli_missing'
  | 'cli_not_logged_in'
  | 'plan_limit'
  | 'session_lost'
  | 'timeout'
  | 'crashed'
  | 'canceled'
  | 'protocol'
  | 'empty_reply'
  | 'unknown';
type RunDTO = {
  id: string;
  agentId: string;
  channelId: string | null;
  triggerMessageId: string;
  status:
    | 'queued'
    | 'running'
    | 'waiting_approval'
    | 'waiting_input'
    | 'waiting_agents'
    | 'done'
    | 'failed'
    | 'canceled';
  errorCode: BrainErrorCode | 'stale' | null;
  reason:
    | 'mention'
    | 'chief'
    | 'handoff'
    | 'task'
    | 'verify'
    | 'dm'
    | 'message'
    | `child_${string}`;
  taskId: string | null;
  parentRunId: string | null;
  task: string | null;
  updatedAt: string;
};
type StepDTO = {
  runId: string;
  channelId: string | null;
  taskId: string | null;
  seq: number;
  kind:
    | 'tool_call'
    | 'tool_result'
    | 'delegate'
    | 'message_sent'
    | 'final'
    | 'memory_updated'
    | 'team_memory_updated'
    | 'skill_used';
  to?: string;
  targetChannelId?: string;
  messageId?: string;
  toolUseId: string | null;
  name: string | null;
  agent: string | null;
  task: string | null;
  summary: string;
  data?: unknown;
  ok: boolean | null;
  createdAt: string;
};
type TaskRunDTO = RunDTO & { steps: StepDTO[] };
type TaskRunsDTO = { rootTaskId: string; runs: TaskRunDTO[] };
```

- `GET /api/orgs/:orgId/tasks/:taskId/runs` → `TaskRunsDTO`. `taskId` pode identificar a raiz
  ou uma subtarefa; a resposta sempre contém a árvore inteira, com cada `RunDTO` e até 50 passos
  visíveis por execução em ordem de sequência. Requer sessão, associação à organização e acesso
  à tarefa pedida e à raiz.
- `GET /api/orgs/:orgId/channels/:channelId/messages` mantém `messages`, `tasks`, `approvals` e
  `questions`; `runs` e `steps` não incluem execuções `reason:'task'|'verify'` nem razões com
  prefixo `child_`. Os cartões de pergunta/aprovação seguem visíveis mesmo quando sua execução
  não aparece como item da timeline. Mensagens produzidas por `send_message` continuam em
  `messages`.
- Evento WebSocket `task.runs.updated {type:'task.runs.updated',rootTaskId,taskId,runId}` é enviado
  após mudança de estado ou passo de uma execução da árvore e autoriza viewers da tarefa raiz.
  Eventos `run.delta`, `run.step` e `run.updated` de execuções com tarefa não são enviados à
  timeline; o cliente busca novamente `GET .../tasks/:rootTaskId/runs` para hidratar a atividade.
- Notificação WebSocket `notification {type:'notification',kind:'task_done'|'task_blocked'|
  'task_cancelled',channelId:string|null,taskId,title}` é privada ao membro destinatário. O
  servidor notifica o criador quando é membro humano. O modelo atual só persiste verificador
  agente (`verifierAgentId`); `null` indica revisão humana sem identificar um membro verificador,
  então não há destinatário humano adicional para notificar.
- Cartão e notificação são criados uma vez em cada transição da raiz para `done`, `blocked` ou
  `canceled`; ambos são persistidos/publicados depois da transação. Fechamento de subtarefa não
  cria cartão de conclusão da raiz.

- Arquivos:
  - `GET /files?root=workspace|team:<id>|agent:<id>&path=<relative>` → `{entries}`;
    `GET /files/content?root=...&path=...` → `{contentBase64,size}`;
  - `PUT /files/content` `{root,path,contentBase64}`; `POST /files/directories`
    `{root,path}`; `POST /files/move` `{root,from,to}`; `DELETE /files`
    `?root=...&path=...` → 204.
    Todas as operações encaminham ao runner canônico online. Qualquer membro da organização pode
    listar, ler, criar, escrever, renomear/mover e apagar nos três escopos; associação inválida ou
    raiz de outra org retorna `404 not_found`. Offline retorna `503 machine_offline`. Caminho
    inválido `400 invalid_path`; conteúdo acima do limite `413 too_large`. Mutação sem sucesso
    não publica evento nem deixa estado parcial.
- Memória do agente:
  `GET/PATCH /agents/:agentId/memory` retorna `{agentId,memory}`; GET exige membro da org e
  PATCH exige owner. Texto acima de 8.000 é `400 invalid_body`. A ferramenta `update_memory`
  não chama PATCH.
- Memória do time:
  `GET/PATCH /teams/:teamId/memory` retorna `{teamId,memory}`; GET e PATCH exigem membro do time.
  A tela de time compartilha o editor de memória e contador `n / 8.000`. PATCH manual publica
  `team.updated` após commit; a ferramenta `update_team_memory` só opera no time ativo e gera
  `team_memory_updated` no run.
- Skills:
  `GET /skills` devolve metadados e listas de destino; `POST/PATCH/DELETE /skills[/:skillId]`
  cadastram/alteram/excluem (owner-only). `POST /skills/:skillId/files` e
  `DELETE /skills/:skillId/files/:fileId` gerenciam anexos, cada um até 10 MiB. Importar
  `SKILL.md` usa o mesmo create/update payload depois de extrair os campos padrão.
  `GET /agents/:agentId/skills` e `GET /teams/:teamId/skills` retornam as skills elegíveis.
  DTOs de listagem nunca retornam `instructionsMarkdown` ou conteúdo de arquivo. Owner-only é
  cadastro/edição; destino é um escopo único com suas listas. Ao remover um destino, efeito na
  composição do próximo turno é imediato. Para atualizar listas usa-se `PUT /skills/:id/targets`
  com `{scope,teamIds,agentIds}`, substituindo listas atomicamente.
- Eventos em tempo real novos: `file.changed {orgId,root,path,action}`, emitido depois de
  mutação concluída; `agent.files_migration_conflict {orgId,agentId,legacyPath,activePath}` avisa
  owner quando a pasta legada foi preservada como `*-legado`; `skill.updated/deleted
  {orgId,skillId}` e `agent.updated` / `team.updated` hidratam metadados seguros após commit.
  PATCH manual de memória atualiza o DTO via `agent.updated`/`team.updated`, sem criar passo de
  execução. Passos de ferramenta `memory_updated`,
  `team_memory_updated` e `skill_used` usam `run.step`; dados de memória contêm somente
  modo, quantidade de caracteres e teamId, nunca o texto.
- A tela Arquivos segue `docs/design/wireframes/07-arquivos-agente.html`: seletor Workspace · Times
  · Agentes, árvore, preview de texto/Markdown/imagem somente leitura, upload/download, nova pasta,
  renomear dentro do painel, apagar com confirmação, painel ampliável; `.git`,
  `node_modules` e `.cache` recolhidos e somente leitura. Arquivos >10 MiB são recusados com
  aviso por arquivo no upload múltiplo. Runner offline mostra “computador desconectado”.
- Agente: abas Perfil · Ferramentas · Conexões · Skills · Memória · Atividade · Configurar.
  Membros leem memória; owner edita/limpa. Time: Visão geral · Membros · Skills · Memória · Configurar.
  Skills do time/agente são habilitadas conforme o escopo e alvos. Skills são cadastradas em
  Configurações → Skills; só owner cria/edita. Só nome e “quando usar” entram no prompt, e Read carrega
  o conteúdo sob demanda. Painel ampliável, PT-BR/EN-US e estados responsivos seguem o wireframe.

## §6 Fatias, dependências e aceite

### 01 — workspace + runner (back)

Pré-requisito das fatias seguintes do passo 7. Implementa layout/migração, montagem/cwd, protocolo
v7, filesystem e rotas de arquivos.

- **01-A1** Workspace, pasta do agente, times pertinentes, pasta de tarefa e skills são montados
  somente na organização correta; cwd segue o escopo da execução; verify executa Bash em cópia
  descartável e mantém as raízes persistentes sem escrita.
- **01-A2** Migração preserva origem/destino em conflito, renomeia origem para `*-legado`,
  avisa e é idempotente; não segue symlink nem lê/escreve outra organização.
- **01-A3** `fs.list/read/write/delete/mkdir/move` valida containment, symlinks, diretórios
  read-only e 10 MiB; falhas não truncam nem publicam evento.
- **01-A4** Rotas servem todos os membros, encaminham ao runner canônico e publicam `file.changed`
  somente após commit; hello v6 é recusado; schema e TS/Go/fixtures v7 concordam.
- **01-A5** TDD cobre cenários positivos, traversal/absoluto/symlink, conteúdo grande, offline,
  papéis e organização cruzada.

### 02 — ferramentas + memórias (back)

Implementa ferramentas, DTOs, rotas, eventos e montagem de prompt de agente/time.

- **02-A1** Ferramentas novas/existentes têm o padrão aprovado; enums inválidos/duplicados e texto
  acima de 8.000 são recusados; membro lê memória de agente, owner edita.
- **02-A2** Memória de agente entra em execução normal; team memory entra apenas no contexto do time;
  verify não recebe ferramentas de memória e seu Bash fica confinado à cópia temporária.
- **02-A3** Append/replace do agente e do time não excedem o limite; agente de time membro pode
  atualizar memória compartilhada; passos não carregam texto e são publicados após commit.
- **02-A4** Ferramentas nativas e aprovação seguem a política existente; WebFetch/WebSearch só
  existem quando selecionadas e verify executa os comandos dos critérios sem aprovação enquanto
  está confinado.

### 03 — skills (back)

Implementa cadastro, arquivos, elegibilidade, materialização no runner, prompt e eventos.

- **03-A1** Owner gerencia nome, quando usar, instruções Markdown, anexos e importação SKILL.md;
  anexos >10 MiB são recusados.
- **03-A2** Scope é exatamente um entre workspace/times/agentes, com listas válidas e sem mistura;
  remoção de alvo tira skill do próximo turno.
- **03-A3** Prompt lista só nome + quando usar; instrução/anexos só são lidos com Read; leitura do
  SKILL.md gera um único passo `skill_used` por execução/skill.
- **03-A4** DTOs, rotas e eventos não devolvem instruções ou bytes quando só metadados são pedidos.

### 04 — web arquivos

Tela Arquivos e links no chat, depois de 01.

### 05 — web agente/time

Abas de Ferramentas, Memória e Skills no painel de agente/time e Configurações → Skills, depois de
02/03. Controles seguem os papéis e os destinos definidos acima.
