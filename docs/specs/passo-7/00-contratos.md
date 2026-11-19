# Passo 7 — Contratos

Fonte única das fatias do passo 7. As decisões aprovadas em
`docs/passos/passo-7.md` prevalecem; este arquivo fixa os contratos necessários para implementá-las.
Se a implementação exigir mudar uma decisão, atualizar primeiro este arquivo e registrar a questão
para o dono. O wireframe ainda será escrito em `docs/design/wireframes/07-arquivos-agente.html`.

## §1 Dados (migração `0015_*` ou posterior)

- `teams`:
  - `kind text not null default 'general'`, check `in ('general','dev')`;
  - `env_instructions text not null default ''`;
  - `repo_url text null` e `base_branch text null`; ambos são necessários para executar uma tarefa
    cuja raiz pertence a um time `dev`. Um time sem repositório configurado continua editável, mas
    iniciar sua tarefa retorna `409 team_repository_required`.
  - Migração mantém os times existentes como `general` e não altera líder, membros nem tarefas.
- `agents`:
  - `tools jsonb not null default '["Read","Glob","Grep","Write","Edit","Bash"]'`; só aceita
    nomes únicos do conjunto `Read, Glob, Grep, Write, Edit, Bash, WebFetch, WebSearch`;
  - `memory text not null default ''`, máximo de 8.000 caracteres;
  - agentes existentes recebem o conjunto padrão acima. A verificação de tarefa ignora `tools` e
    continua limitada a `Read, Glob, Grep`.
- `mcp_servers` (novo, por organização):
  - `id`, `org_id`, `name`, `transport ('http'|'stdio')`, `trusted boolean not null default false`,
    `auth ('none'|'header'|'oauth')`, `created_at`, `updated_at`;
  - HTTP: `url`; cabeçalhos de autenticação/configuração ficam em `headers_ciphertext`. `auth='header'`
    exige ao menos um cabeçalho secreto; `none` não envia credencial; `oauth` só vale para HTTP;
  - stdio: `command`, `args jsonb`, ambiente em `env_ciphertext`, com `auth='none'`; não inicia OAuth.
    Os valores de `headers_ciphertext` e `env_ciphertext` são JSON cifrado, não JSON em claro;
  - `oauth_status ('disconnected'|'pending'|'connected'|'expired') default 'disconnected'`, `oauth_client_id`,
    `oauth_client_secret_ciphertext`, `oauth_access_token_ciphertext`,
    `oauth_refresh_token_ciphertext`, `oauth_expires_at`, `oauth_issuer`, `oauth_resource` e
    timestamps de atualização. IDs, estado e expiração não são segredos; tokens e client secret são.
    Credenciais de OAuth obtidas por registro dinâmico também são guardadas cifradas quando secretas.
  - Nome é único por organização. A API devolve apenas `hasCredentials`, nomes de variáveis/cabeçalhos
    e `oauth_status`; nunca devolve qualquer valor cifrado ou decifrado.
- `mcp_oauth_attempts` (novo): tentativa de autorização de uso único, com `id`, `org_id`,
  `mcp_server_id`, `member_id`, `state_hash`, `pkce_verifier_ciphertext`, `redirect_uri`,
  `expires_at`, `consumed_at` e `created_at`; `state_hash` é único. Não persiste `state` nem verifier
  em claro.
- `cli_tools` (novo, por organização): `id`, `org_id`, `name`, `command`, `description`,
  `env_ciphertext`, `trusted boolean not null default false`, `created_at`, `updated_at`.
  `command` é um executável, sem argumentos; as variáveis e seus valores são cifrados juntos.
  `name` é único por organização. A resposta inclui nomes de variáveis e `availability` (`installed`,
  `missing` ou `unknown`), nunca valores de ambiente.
- `cli_tool_machine_status` (novo): PK `(cli_tool_id,machine_id)`,
  `availability ('installed'|'missing')`, `checked_at`, FKs para CLI e máquina. Configuração
  alterada/inexistente ou máquina sem resposta é `unknown`; estado é por máquina porque `exec.LookPath`
  é local ao runner.
- `agent_mcp_servers` e `agent_cli_tools` (novos): vínculos N:N com PK composta pelos IDs e FKs com
  cascade ao remover o vínculo ou a configuração. Cada agente recebe somente as configurações
  vinculadas a ele. A atualização do conjunto de vínculos substitui o conjunto inteiro numa transação.
- `agent_run_steps.kind` ganha `memory_updated`, com `data={mode:'append'|'replace', chars:number}`.
  Não grava o texto da memória no passo. O resumo visível é “Atualizou a memória do agente”.
- `task_events.kind` não ganha evento só para mudança de memória; mudanças de arquivos/configuração
  são eventos em tempo real (§6), não histórico da tarefa. Se outra fatia precisar de histórico
  persistente, altera esta decisão antes de implementar.
- Eventos em tempo real novos: `file.changed {orgId, root, path, action}`;
  `mcp_server.updated/deleted {orgId, mcpServerId}`; `mcp_oauth.updated {orgId, mcpServerId}`;
  `cli_tool.updated/deleted {orgId, cliToolId}`. São referências para hidratação no servidor, nunca
  contêm credenciais. `team.updated` e `agent.updated` existentes passam a hidratar os novos campos
  seguros. `agent_run_steps.memory_updated` usa o fluxo atual `run.step`.

## §2 Layout de pastas e execução

- Todas as raízes persistentes ficam sob `RUNNER_HOME/orgs/<orgId>/`:
  - `workspace/`: compartilhada por todos os agentes da organização;
  - `teams/<teamId>/`: ambiente persistente de cada time;
  - `agents/<agentId>/`: pasta persistente própria do agente. Usa o ID completo, não handle, para
    sobreviver a renomeações.
- A pasta de rascunhos de tarefa aprovada no passo continua em
  `RUNNER_HOME/tasks/<rootTaskId-12>`, separada dos três escopos. Ela é montada nas execuções task e
  verify da árvore correspondente.
- Migração legada: na primeira execução v7 de cada agente, o runner move de forma idempotente
  `RUNNER_HOME/agents/<handle>-<agentId-8>` para
  `RUNNER_HOME/orgs/<orgId>/agents/<agentId>`, preservando arquivos e permissões privadas. Depois
  disso, só o caminho novo é usado. O runner nunca segue symlink como raiz. Se os dois diretórios já
  existirem, não sobrescreve dados nem escolhe silenciosamente um lado: retorna erro de migração
  identificado para resolução manual.
- Toda execução recebe `cwd` e `addDirs` como caminhos relativos ao `RUNNER_HOME`; o runner resolve
  os caminhos e exige que permaneçam dentro da organização da execução. Monta workspace, pasta
  própria, pastas dos times em que o agente é membro/líder e, quando aplicável, pasta da tarefa e
  pasta do time responsável pela raiz da árvore. O `cwd` é:
  - tarefa atribuída a time `general`: `teams/<teamId>`;
  - árvore cuja tarefa raiz pertence a time `dev`: worktree dessa árvore;
  - demais execuções, inclusive conversa e tarefa atribuída diretamente a agente: `agents/<agentId>`.
- `addDirs` libera as raízes para o CLI (`--add-dir`). O runner usa as mesmas raízes para
  `sandbox.filesystem.allowWrite` quando o turno tem ferramentas de escrita. `verify` monta as raízes
  necessárias à leitura, mas não recebe `allowWrite` e mantém `Read, Glob, Grep` como única lista de
  ferramentas, mesmo que o agente tenha outras ferramentas habilitadas. O `cwd` é gravável pelo
  sandbox conforme a política atual do Claude Code.
- Ambiente compartilhado do time: `teams/<teamId>/.cache/` contém caches de dependências; no turno
  de time o runner injeta `npm_config_cache`, `PIP_CACHE_DIR`, `BUN_INSTALL_CACHE_DIR` e equivalentes
  aplicáveis apontando para esse diretório. `general` permite tarefas simultâneas no mesmo ambiente;
  o prompt do líder pede divisão por arquivo/pasta. O time `dev` mantém um único clone em
  `teams/<teamId>/repo`, separado do cache.
- Time `dev`: o runner clona o repositório uma vez; cada tarefa raiz atribuída ao time recebe
  `teams/<teamId>/worktrees/<rootTaskId-12>` na branch `yard/<rootTaskId-12>`. Subtarefas da árvore
  recebem o mesmo `cwd` e worktree, inclusive quando atribuídas diretamente a um agente. Ao concluir
  ou cancelar a tarefa raiz, o runner remove o worktree e poda os metadados do worktree, mas mantém a
  branch. Em cada nova raiz, atualiza a referência do branch base antes de criar a branch da tarefa;
  não reclona. Criar, reutilizar e remover são operações idempotentes; desconexão do runner mantém a
  operação pendente para repetição, sem marcar a limpeza como concluída.

**Pergunta ao dono**

- Agentes podem apontar para máquinas diferentes (`agents.machine_id` já existe), mas essas pastas
  ficam no disco local do runner. Qual máquina é a fonte do workspace/time compartilhado da org, ou
  a org deve sincronizar essas raízes entre máquinas? Até essa decisão, os contratos assumem uma
  máquina canônica por organização para Arquivos e ambientes compartilhados.
- Repositórios privados: qual credencial o runner usa para `git clone` (credential helper da máquina,
  chave instalada ou credencial administrada pela org)? `repo_url` não deve conter token embutido.
- A migração é interrompida quando origem e destino legados existem ao mesmo tempo. Qual ferramenta
  ou procedimento de reconciliação será oferecido ao dono para esse conflito raro?
- Alterar `repo_url`/`base_branch` enquanto há tarefas/worktrees ativos deve ser bloqueado ou aplicado
  só a novas tarefas? A spec não escolhe a política.

## §3 Protocolo v7 (servidor ↔ runner)

- `PROTOCOL_VERSION = 7`; `hello` aceita somente versão 7. `hello` v6 (ou anterior) é fechado e a
  máquina aparece incompatível/offline para novas execuções. `welcome.protocolVersion` também é 7.
  `packages/protocol/schema/frames.schema.json` é a fonte dos tipos TS e Go; os dois artefatos e
  fixtures de protocolo precisam representar a mesma união de mensagens.
- `turn` acrescenta `orgId`, `cwd`, `mcpServers[]`, `env`, `trustedTools` e metadados não secretos
  `cliTools[]`, além de preservar `tools` e `addDirs` existentes:
  - `cwd` e cada `addDirs[]` são caminhos relativos normalizados ao `RUNNER_HOME`, sem `..`, raiz
    absoluta nem escape por symlink;
  - `mcpServers[]` leva `{id,name,transport,...config}` já decifrado pelo servidor: HTTP (`url`,
    `headers`) e stdio (`command`, `args`, `env`). O runner os combina no `mcp-config` temporário
    junto da ponte `yard`, sem substituir a ponte;
  - `env` tem formato `Record<cliToolId,Record<envName,value>>` com somente as variáveis das CLIs
    vinculadas ao agente. O runner usa `cliTools[]` para omitir env de binário ausente e aplica as
    variáveis das CLIs instaladas ao processo do turno/Bash; nunca as devolve em evento ou erro.
    Colisão de nome com valores diferentes falha fechado com `cli_env_conflict` sem exibir valores;
  - `cliTools[]` contém apenas `{id,name,command,description}` para compor o prompt e testar
    `exec.LookPath`; valores de ambiente não entram nesse array;
  - `trustedTools` é allow-list explícita `{mcpServerIds:string[], cliCommands:string[]}`. MCP
    confiável libera chamadas apenas do servidor listado; CLI confiável libera apenas comando cujo
    executável é exatamente o `command` cadastrado. O gateway continua sendo a autoridade para
    aprovações; a lista recebida pelo runner não permite inventar confiança.
- `cli.check {id,command}` permite ao servidor consultar `exec.LookPath` no runner; a resposta
  `cli.result {id,availability:'installed'|'missing'}` não contém env. O motor consulta o hub antes
  de compor o prompt e atualiza `cli_tool_machine_status`; preflight no executor repete a checagem
  como defesa e omite env de binário ausente. Falha transitória mantém `unknown`.
- O runner grava arquivos temporários do turno com modo `0600`, combina o `mcp-config` externo com
  `yard`, e os remove ao terminar/cancelar. O `hub.ts` encaminha os novos campos sem descartar nem
  serializar metadados internos de engine; segredos não entram em prompt, log, evento de ferramenta,
  transcript ou resposta da API.
- Filesystem usa frames `fs.*` server→runner e resposta `fs.result`, correlacionadas por `id`:
  Cada frame leva `id` e os campos listados abaixo; o runner só aceita operação para a organização
  da conexão autenticada.
  - `fs.list {id,root,path}` → entradas `{name,kind:'file'|'directory'|'symlink',size,modifiedAt}`;
  - `fs.read {id,root,path}` → conteúdo binário em base64 e tamanho;
  - `fs.write {id,root,path,contentBase64}` → cria ou substitui atomicamente;
  - `fs.delete {id,root,path}` → remove arquivo ou pasta dentro da raiz;
  - `fs.mkdir {id,root,path}` → cria pasta;
  - `fs.move {id,root,from,to}` → renomeia/move dentro da mesma raiz.
  `root` é `{kind:'workspace'}` ou `{kind:'team'|'agent',id}`; `path` é relativo a essa raiz.
  O runner valida organização, raiz, cada segmento e caminho resolvido; rejeita caminho absoluto,
  `..`, symlink em caminho percorrido, destino fora da raiz e move entre raízes. `.git`,
  `node_modules` e `.cache` podem ser listados/lidos, mas write/delete/mkdir/move dentro deles retorna
  `read_only`. Symlinks aparecem como `kind:'symlink'`, mas não podem ser abertos nem percorridos.
  Delete de pasta remove seus descendentes, sempre dentro da raiz selecionada.
- Limite de conteúdo de `fs.read` e `fs.write`: 10 MiB em bytes após decodificar base64; acima disso
  retorna `too_large` sem truncar nem gravar parcialmente. `fs.result` tem `{id,ok,result?}` ou
  `{id,ok:false,error:{code,message}}`. Códigos mínimos: `machine_offline`, `invalid_path`,
  `not_found`, `already_exists`, `read_only`, `too_large`, `permission_denied`, `internal`.
- Git do time `dev` roda exclusivamente no runner por operações correlacionadas
  `git.worktree.create {id,teamId,repoUrl,baseBranch,rootTaskId}` e
  `git.worktree.remove {id,teamId,rootTaskId}`; respostas são `git.worktree.result {id,ok,path?}` ou
  erro tipado. `create` garante o clone-base e o worktree/branch da raiz; repetição retorna o mesmo
  caminho. `remove` apaga somente o worktree e conserva a branch. Erros de git não apagam o
  clone/cache nem outra branch e são reportados à tarefa como erro retryable quando transitórios.
- Paridade é obrigatória entre `packages/protocol/schema/frames.schema.json`,
  `packages/protocol/src/generated.ts`, `runner/protocol/frames.go`, `runner/executor.go`,
  `apps/server/src/machines/hub.ts` e a descrição em `packages/protocol/README.md`.

## §4 Motor e gateway

- O motor preserva a montagem de contexto já existente (mensagens recentes, tarefa, árvore e
  verificação) e acrescenta no prompt, sem credenciais:
  - memória do agente: `Sua memória: <texto>` quando não vazia;
  - `team.env_instructions` em execuções no ambiente de um time;
  - lista de CLIs do agente em `name — description`, acompanhada de “não instalado” quando o runner
    indicar que o binário não existe;
  - raízes `workspace`, agente, times e pasta compartilhada de tarefa, com caminhos relativos que o
    runner também recebe. O prompt não é fonte de autorização: o gateway e o sandbox validam cada
    operação.
- `update_memory` é ferramenta da ponte Yard, disponível em turnos normais e de tarefa, não em
  `verify`:
  ```ts
  { mode: 'append' | 'replace', text: string } // texto ≤ 8.000 caracteres
  ```
  `append` acrescenta uma quebra de linha entre textos não vazios; `replace` substitui. O resultado
  final nunca pode exceder 8.000 caracteres. Excesso, agente inexistente ou execução não ativa
  retorna `isError` sem alterar memória. Atualização e passo `memory_updated` são atômicos; publicar
  o passo somente após commit.
- `agents.tools` limita as ferramentas nativas passadas ao CLI. Novo agente e agentes migrados usam
  `Read, Glob, Grep, Write, Edit, Bash`. `WebFetch` e `WebSearch` só aparecem quando selecionadas;
  não pedem aprovação humana. A verificação continua explicitamente `Read, Glob, Grep`, sem exceção
  pela lista do agente.
- `Bash`, `Edit` e `Write` sempre passam pela decisão do gateway; ações que a política existente
  não permite automaticamente geram cartão de aprovação. Comandos Bash e caminhos dentro do escopo
  atual do sandbox continuam auto-permitidos pela política existente. `Read`, `Glob` e `Grep`
  permanecem sem aprovação quando confinados às raízes montadas. `NotebookEdit` não faz parte da
  lista configurável deste passo.
- Ferramentas de MCP externo pedem aprovação por padrão; um `mcpServerId` em `trustedTools` dispensa
  essa aprovação. Ferramentas nativas `mcp__yard__*` mantêm a política atual do gateway e não se
  tornam MCP externo por acidente.
- CLIs rodam por `Bash` e exigem `Bash` habilitado. Um comando confiável dispensa aprovação apenas
  quando o executável invocado corresponde exatamente ao `command` registrado; comandos não
  confiáveis seguem a aprovação normal de Bash. A confiança não desativa o sandbox nem libera
  ferramentas Bash não selecionadas. O runner valida a existência do executável com `exec.LookPath`;
  resultado missing não injeta uma CLI utilizável e aparece como “não instalado”.
- `verify` segue read-only: sem `update_memory`, Bash, Edit, Write, Web, MCP externo ou CLI; só lê as
  raízes permitidas e registra o veredito pelas ferramentas de tarefa atuais.

**Pergunta ao dono**

- Para `Bash` confiável, a implementação restringe a chamada a um comando simples sem operadores de
  shell, redirecionamentos ou encadeamento. Confirma-se essa interpretação de “`<cmd> …`” para que
  `gh ...` confiável não aprove também comandos adicionais na mesma linha?

## §5 Segurança e OAuth

- `SECRETS_KEY` é obrigatório para iniciar ou alterar configurações com segredos. É uma chave de 256
  bits codificada em base64; cifrar/decifrar usa AES-256-GCM com nonce aleatório por valor e
  autenticação associada a organização, tabela, registro e campo. Formato persistido versionado para
  permitir rotação futura. Chave ausente/inválida ou falha de autenticação de cifra falha fechado;
  não faz fallback para texto em claro.
- Cabeçalhos HTTP, env de MCP stdio, env de CLI, client secret e tokens OAuth ficam cifrados em
  repouso. Valores nunca são devolvidos por GET/PATCH, log, evento, erro, prompt, transcript, passo,
  arquivo de configuração em claro na API ou DTO. Para executar, o servidor decifra somente as
  configurações vinculadas ao agente e envia pelo canal autenticado do runner; o runner mantém os
  valores apenas na memória/ambiente do processo e apaga os arquivos temporários ao fechar o turno.
- OAuth usa OAuth 2.1 com Authorization Code + PKCE S256. O servidor descobre metadados do servidor
  MCP e do authorization server, registra cliente dinamicamente quando suportado; se não houver
  registro dinâmico, exige `client_id` e `client_secret` configurados pelo owner. Nunca rebaixa para
  fluxo implícito nem aceita redirect URI arbitrária.
- `POST .../mcp-servers/:id/connect` cria tentativa com state aleatório de uso único, verifier PKCE,
  vínculo a org/owner/servidor e validade de 10 minutos; persiste hash de state e verifier cifrado.
  Redireciona ao authorization endpoint com `redirect_uri` baseado em `BETTER_AUTH_URL` e callback
  fixo `/api/mcp-oauth/callback`. Callback valida state em comparação constante, servidor, expiração,
  tentativa não consumida e origem/callback; consome state antes de trocar o code. Falha de CSRF,
  state ausente/reutilizado ou tentativa expirada não altera conexão nem tokens.
- Tokens access/refresh são cifrados. O servidor renova access token antes de expirar quando o
  provider permite; `invalid_grant`, revogação ou ausência de refresh token vencido muda o status
  para `expired` e exige “Conectar” novamente. Access token é enviado ao runner só durante execução
  vinculada; não é salvo no transcript. `oauth_status` publicado é `connected`, `expired`,
  `pending` ou `disconnected`, sem material secreto.
- O runner escreve `mcp-config` temporário com permissão `0600`, inclui os servidores do agente e a
  ponte local `yard`, usa configuração estrita e remove o arquivo e fecha a ponte ao concluir ou
  cancelar. `turn.env` e arquivos temporários não são logados.

**Pergunta ao dono**

- As variáveis de CLI precisam estar no ambiente do Bash conforme o passo aprovado; um comando Bash
  pode imprimi-las e o respectivo `tool_result` chegaria ao agente. A proteção aprovada significa
  nunca expor credenciais na web/API, ou também impedir que comandos arbitrários leiam essas
  variáveis (injetando-as somente no processo do executável CLI)?

## §6 API, DTOs, permissões e eventos

Todas as rotas de recurso ficam sob sessão em `/api/orgs/:orgId/...`, validam associação à org e usam
erros no formato atual `{error:{code,message}}`. `owner` pode criar/alterar configurações; qualquer
membro pode consultar listas e estados sem segredos. A única exceção é o callback OAuth, protegido
pelo state de uso único e PKCE (§5). Rotas existentes de agentes e times estendem seus DTOs, sem
criar uma segunda fonte de dados.

DTOs:

```ts
AgentDTO += {
  tools: ('Read'|'Glob'|'Grep'|'Write'|'Edit'|'Bash'|'WebFetch'|'WebSearch')[]
}
AgentMemoryDTO = {agentId:string, memory:string} // owner-only enquanto a visibilidade aguarda decisão
TeamDTO += {
  kind: 'general'|'dev', envInstructions: string,
  repoUrl: string|null, baseBranch: string|null
}
FileRoot = {kind:'workspace'} | {kind:'team'|'agent', id:string}
FileEntry = {name:string, kind:'file'|'directory'|'symlink', size:number, modifiedAt:string}
McpServerDTO = {
  id, name, transport:'http'|'stdio', auth:'none'|'header'|'oauth', trusted,
  url?, command?, args?, secretNames:string[], hasCredentials:boolean,
  oauthStatus:'disconnected'|'pending'|'connected'|'expired', oauthExpiresAt:string|null
} // nunca contém valores secretos
CliToolDTO = {
  id, name, command, description, trusted, envNames:string[],
  availability:'installed'|'missing'|'unknown'
} // nunca contém valores secretos
StepDTO.kind += 'memory_updated' // mode e chars na data; resumo sem o texto
```

Rotas de arquivos:

- `GET /files?root=workspace|team:<id>|agent:<id>&path=<relativo>` → `{entries}`.
- `GET /files/content?root=...&path=...` → `{contentBase64,size}`; acima de 10 MiB → `413 too_large`.
- `PUT /files/content` `{root,path,contentBase64}` → `{file}`; máximo de 10 MiB decodificados.
- `POST /files/directories` `{root,path}` → `{entry}`; `POST /files/move` `{root,from,to}` → `{entry}`.
- `DELETE /files?root=...&path=...` → 204. Toda operação depende do runner canônico online;
  indisponibilidade retorna `503 machine_offline` (“computador desconectado”), sem gravar estado
  parcial. Caminho inválido retorna `400 invalid_path`; raiz de outra org retorna `404 not_found`.

Rotas de configuração:

- Agentes: `GET/POST /agents`, `PATCH/DELETE /agents/:agentId` atuais. `tools` entra no DTO;
  `GET/PATCH /agents/:agentId/memory` devolve/atualiza `{agentId,memory}` e é owner-only até decisão
  do dono sobre leitura. `tools` valida contra o enum de §1; memória ≤ 8.000. A ferramenta do agente
  não usa PATCH para se atualizar: chama `update_memory` (§4).
- Times: `GET/POST /teams`, `PATCH/DELETE /teams/:teamId` e membros existentes. GET é membro;
  escrita é owner. Create/PATCH valida `kind`, `envInstructions`, `repoUrl`, `baseBranch`; `dev`
  precisa de URL e branch antes de rodar tarefa. Respostas `{team}`/`{teams}` preservam os campos
  atuais de membros/líder/tarefas.
- MCP: `GET/POST /mcp-servers`, `PATCH/DELETE /mcp-servers/:id` e
  `POST /mcp-servers/:id/connect` (owner para escrita/conectar; lista visível a membros sem segredos).
  DTO devolve metadados e status apenas. Callback público autenticado por state em
  `GET /api/mcp-oauth/callback`.
- CLI: `GET/POST /cli-tools`, `PATCH/DELETE /cli-tools/:id` (owner para escrita; leitura sem
  segredos). `POST /cli-tools/:id/check` `{agentId}` consulta o runner associado ao agente e devolve
  `{availability:'installed'|'missing'|'unknown'}`; atualiza `cli_tool_machine_status` e nunca
  retorna env; é owner-only. A lista pode receber `agentId` para devolver disponibilidade daquela
  máquina.
- Vínculos: `PUT /agents/:agentId/mcp-servers` `{serverIds:string[]}` e
  `PUT /agents/:agentId/cli-tools` `{cliToolIds:string[]}` substituem cada conjunto numa transação;
  owner-only. IDs de outra org/inexistentes → `400 invalid_body`.
- A tela Arquivos segue uma política conservadora até decisão do dono: GET/list/read são para
  qualquer membro e write/move/delete/mkdir são owner-only. A permissão é aplicada no servidor antes
  de encaminhar `fs.*` ao runner.

**Pergunta ao dono**

- Membros comuns podem escrever, mover, criar e apagar arquivos nos escopos Workspace/Times/Agentes?
  Até a resposta, só owner pode mutar arquivos.
- A memória aparece apenas em `GET/PATCH /agents/:id/memory` owner-only nesta spec. Membros também
  podem ler memória, ou ela permanece privada para owner?

Eventos após commit:

- `file.changed` para mudanças concluídas em arquivo; nenhum evento em falha/rollback.
- `team.updated`/`agent.updated` existentes passam a hidratar os novos campos sem segredos;
  `mcp_server.updated/deleted`, `mcp_oauth.updated` e `cli_tool.updated/deleted` hidratam seus DTOs
  seguros. Atualização de vínculo também publica `agent.updated`.
- Passo persistente `memory_updated` é publicado por `run.step`; `data` contém só modo e tamanho.
- Evento de OAuth nunca inclui state, code, verifier ou token. Exclusão de MCP/CLI remove vínculos
  na mesma transação e publica evento só depois do commit.

## §7 Web (resumo)

- A tela **Arquivos**, abaixo de Tarefas, tem seletor Workspace · Times · Agentes, árvore e
  visualizador de texto/Markdown/imagem, download, upload até 10 MiB, criar pasta, renomear/mover e
  apagar. `.git`, `node_modules` e `.cache` aparecem recolhidos e só leitura. Runner offline mostra
  “computador desconectado”.
- Caminhos do workspace citados no chat (`workspace/...` ou absolutos dentro da raiz) viram links
  que abrem o arquivo correspondente no painel Arquivos.
- Painel do agente ganha abas **Ferramentas**, **MCP · CLI** e **Memória**. Owner altera ferramentas,
  vínculos e memória (até 8.000 caracteres); valores de segredos nunca são preenchidos no formulário,
  só aparece estado “definido”.
- **Configurações → MCPs e CLIs** cadastra e edita servidores HTTP/stdio e CLIs, credenciais,
  confiança e vínculos por agente. OAuth mostra Conectar/Conectado/Expirado — reconectar; CLI sem
  binário mostra “não instalado”.
- O time mostra tipo Geral/Dev, repositório (URL + branch base) e Instruções do ambiente. Time Geral
  permite concorrência no mesmo ambiente; time Dev explica que cada tarefa raiz tem sua branch.
- O detalhamento visual e responsivo segue o futuro
  `docs/design/wireframes/07-arquivos-agente.html`; PT-BR e EN-US seguem o sistema de strings atual.

## §8 Fatias, dependências e critérios de aceite

Critérios usam seams públicas: schema/migrações; protocolo TS↔Go; executor e hub; gateway/engine;
rotas Hono e eventos; componentes web. Cada teste cita o ID do critério (`01-A1`, etc.). Não se
implementa uma fatia antes de seus pré-requisitos e deste contrato.

### 01 — workspace + runner

**Dependências:** esta spec; base `passo-7`. Implementa layout/migração, montagem/cwd, protocolo v7,
`fs.*` e rotas de arquivos. É pré-requisito para 02, 03, 03b e 04.

- **01-A1** Execução v7 monta workspace, pasta do agente, times pertinentes e pasta de tarefa; cwd
  segue a regra por execução. `allowWrite` contém somente as raízes permitidas e verify não escreve.
- **01-A2** Agente legado move seus arquivos à nova pasta sem perda; repetição é idempotente,
  organização diferente não lê/escreve a raiz e conflito origem/destino falha sem sobrescrever.
- **01-A3** `fs.list/read/write/delete/mkdir/move` funciona dentro de cada raiz; traversal, caminho
  absoluto, symlink escape, move para outra raiz e escrita em `.git`, `node_modules` ou `.cache` são
  recusados. Arquivo >10 MiB é rejeitado sem truncamento; runner offline retorna
  `machine_offline`.
- **01-A4** API encaminha operação ao runner autenticado e publica evento só após mutação concluída;
  v6 é recusado no `hello`; esquema TS e Go concordam nos fixtures de v7.

### 02 — ferramentas + memória

**Dependências:** 01. Implementa `agents.tools`, `agents.memory`, `update_memory` e prompt.

- **02-A1** Migração dá ferramentas padrão a agentes antigos; create/PATCH recusa nome desconhecido,
  duplicata ou memória acima de 8.000 caracteres; somente owner muda configuração.
- **02-A2** Turno comum recebe apenas ferramentas selecionadas e prompt recebe memória não vazia;
  WebFetch/WebSearch selecionadas não pedem aprovação. Verify permanece Read/Glob/Grep e não recebe
  memória editável/ferramentas de escrita.
- **02-A3** `update_memory` append e replace persistem resultado; append separa textos não vazios por
  newline; tamanho acima de 8.000 retorna erro sem alteração; passo `memory_updated` não contém texto
  e é publicado após commit. Nova conversa recebe a memória persistida.

### 03 — MCP + CLI back + runner

**Dependências:** 01. Implementa cadastro cifrado, OAuth, vínculo, envio de configuração no turno,
aprovação e preflight de CLI.

- **03-A1** Owner cria/edita/exclui MCP/CLI e vincula/desvincula agente; membro comum recebe 403 na
  escrita. GET, evento, erro e transcript nunca contêm segredo; ciphertext muda ao cifrar e decifra
  somente na preparação do turno.
- **03-A2** Runner junta MCP HTTP/stdio configurado ao `mcp-config` temporário `yard`, chama os
  servidores vinculados e fecha/remove configuração ao terminar ou cancelar; sem vínculo, o MCP não
  aparece no turno.
- **03-A3** MCP externo não confiável pede aprovação; marcar o servidor confiável dispensa a
  aprovação apenas para suas ferramentas. CLI recebe só seu env vinculado; `LookPath` missing não
  injeta env e informa “não instalado”; CLI confiável permite a chamada exata registrada, CLI não
  confiável segue aprovação Bash, sem desativar o sandbox.
- **03-A4** OAuth executa descoberta, registro dinâmico ou fallback client id/secret, PKCE S256,
  callback validado, refresh e estados connected/expired; state ausente, expirado ou reutilizado não
  troca token. DTO/evento/log não revela credenciais.

### 03b — time dev

**Dependências:** 01. Implementa campos de time e operações Git executadas pelo runner.

- **03b-A1** Times existentes migram `general`; `dev` persiste repo, branch e instruções; tarefa
  dev sem repositório retorna `team_repository_required` antes de executar.
- **03b-A2** Primeira tarefa dev clona uma vez e cria `worktrees/<rootId12>` na branch
  `yard/<rootId12>`; subtarefa reutiliza cwd/worktree; duas raízes simultâneas têm worktrees/branches
  diferentes e compartilham clone/`.cache`.
- **03b-A3** Conclusão e cancelamento da raiz removem o worktree, preservam branch/clone/cache e
  repetição de create/remove é segura. Verifier usa o mesmo cwd, mas continua read-only.
- **03b-A4** Ambiente do time injeta caminhos de cache e `env_instructions` só entra no prompt de
  execução daquele ambiente.

### 04 — web arquivos

**Dependências:** 01. Implementa tela Arquivos, links no chat e estados de runner.

- **04-A1** Seletor navega Workspace/Times/Agentes e lista, abre, baixa, sobe (limite 10 MiB), cria,
  renomeia/move e apaga nos escopos autorizados; `.git`, `node_modules` e `.cache` aparecem
  recolhidos e sem ação de escrita.
- **04-A2** Runner offline mostra “computador desconectado”; link `workspace/...` e caminho absoluto
  dentro do workspace abrem a raiz/arquivo correto; caminho externo não vira link.

### 05 — web agente/MCP/CLI/time

**Dependências:** 02 e 03 para agente/MCP/CLI; 03b para campos de time dev. Pode ser dividido em
subfatias sem alterar os contratos deste arquivo.

- **05-A1** Owner altera a seleção de ferramentas e edita/limpa memória; membro sem owner não grava;
  novo passo `memory_updated` aparece na execução sem exibir o texto da memória no resumo.
- **05-A2** MCP/CLI podem ser configurados, marcados confiáveis e vinculados a agentes; segredo
  permanece mascarado; OAuth conecta, mostra expirado e oferece reconectar; CLI missing mostra
  “não instalado”.
- **05-A3** Painel do time edita tipo, repo/branch e instruções; dados persistem após recarregar e
  eventos atualizam listas sem expor segredos.
