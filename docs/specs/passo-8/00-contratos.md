# Passo 8 — Contratos

Fonte única para MCP, CLI e time dev, separados do passo 7 conforme
`docs/passos/passo-8.md`. O passo 7 mantém o protocolo v7 para filesystem, `cwd`,
`addDirs` e skills. O passo 8 eleva o protocolo para v9 e acrescenta `mcpServers`,
credenciais de CLI e Git. As decisões complementares resolvem as perguntas anteriormente abertas:
máquina canônica por organização, preservação de legado com sufixo `-legado`, credenciais de
repo privado por CLI cadastrada, alteração de repo/branch somente para tarefas novas, tipo de time
imutável e env secreto disponível apenas ao processo da CLI.

## §1 Dados

Migração `0023_*` ou posterior (`0021` foi usada pela fatia 01):

- `teams`:
  - `kind text not null default 'general'` com valores `general` e `dev`. É definido na criação e
    imutável depois;
  - `env_instructions text not null default ''`;
  - `repo_url text null`, `base_branch text null`; obrigatórios para rodar raiz de tarefa `dev`;
  - `git_credential_cli_id text null` referencia uma CLI da mesma organização e seleciona a
    credencial usada por clone/fetch de repo privado. Não aceita URL com token embutido. Para repo
    público pode ficar nulo.
  - Times existentes migram como `general`, sem alterar líder, membros ou tarefas.
- `mcp_servers` (por organização): `id,org_id,name,transport ('http'|'stdio'),trusted,auth
  ('none'|'header'|'oauth'),created_at,updated_at`. Nome é único por organização.
  - HTTP armazena `url` e `headers_ciphertext`. `auth='header'` exige ao menos um cabeçalho
    secreto; `none` não envia credencial; `oauth` só vale para HTTP.
  - Nome MCP usa somente letras ASCII, dígitos, ponto e hífen, começa por letra/dígito,
    não contém `__` nem vírgula e não pode ser `yard` (reservado para a ponte interna).
    URL HTTP aceita somente os esquemas `http` e `https`.
  - stdio armazena `command`, `args` e `env_ciphertext`, com `auth='none'`. Valores cifrados
    são JSON, nunca texto em claro.
  - OAuth armazena `oauth_status ('disconnected'|'pending'|'connected'|'expired')`,
    `oauth_client_id`, `oauth_client_secret_ciphertext`, access/refresh tokens cifrados,
    `oauth_expires_at`, issuer/resource e timestamps. IDs, estado e expiração não são segredos.
  - DTOs contêm somente nomes de segredos, `hasCredentials` e estado; nunca valores.
- `mcp_oauth_attempts`: `id,org_id,mcp_server_id,member_id,state_hash,pkce_verifier_ciphertext,
  redirect_uri,expires_at,consumed_at,created_at`. `state_hash` é único; state e verifier não
  são persistidos em claro.
- `cli_tools` (por organização): `id,org_id,name,command,description,env_ciphertext,trusted,
  created_at,updated_at`. Nome único; `command` é executável sem argumentos e vars/valores são
  cifrados juntos.
- `cli_tool_machine_status`: chave `(cli_tool_id,machine_id)`, availability
  `installed|missing` e `checked_at`. Configuração alterada/inexistente ou runner sem resposta
  significa `unknown`.
- `agent_mcp_servers` e `agent_cli_tools`: vínculos N:N com FKs e PK composta. Cada agente
  recebe somente configs vinculadas; trocar conjunto é transação substitutiva.
- `git_worktree_cleanups`: pendências duráveis por `(org_id,team_id,root_task_id)`, vinculadas à
  máquina canônica e com tentativas/próxima data de retry.

## §2 Time dev e ambiente compartilhado

- A máquina canônica da organização mantém `RUNNER_HOME/orgs/<orgId>/teams/<teamId>/`. Uma tarefa
  `general` usa essa pasta como ambiente persistente compartilhado e admite tarefas simultâneas;
  instruções do líder recomendam dividir trabalho por arquivo/pasta.
- `teams/<teamId>/.cache/` contém caches. Em turnos de time o runner aponta
  `npm_config_cache`, `PIP_CACHE_DIR`, `BUN_INSTALL_CACHE_DIR` e equivalentes para lá.
- O time `dev` mantém um clone único em `teams/<teamId>/repo`, separado do cache. Cada tarefa raiz
  atribuída ao time recebe `teams/<teamId>/worktrees/<rootTaskId-12>` na branch
  `yard/<rootTaskId-12>`. Subtarefas, inclusive atribuídas a agente, usam o mesmo cwd/worktree.
- Antes de nova raiz, atualiza a referência de `base_branch` no clone e cria worktree da branch
  da tarefa sem reclonar. Ao concluir/cancelar raiz, remove worktree e poda metadados, mantém branch.
  Subtarefas e rejeições de verificação não removem o worktree. Clone, worktree create/remove são
  idempotentes; desconexão deixa ação pendente persistida e vinculada à máquina canônica para retry
  com backoff, sem marcar limpeza concluída.
- O workspace aceita o caminho existente `orgs/<org>/teams/<team>/worktrees/<root12>` sem criá-lo;
  somente `git.worktree.create` pode criar worktrees. Escrita de turnos dev é liberada no worktree,
  em `tasks/<root12>`, no diretório do agente, no workspace e em `teams/<team>/.cache`.
- Configuração de `repo_url` ou `base_branch` alterada enquanto tarefas estão ativas só vale para
  tarefas novas. Worktrees ativos mantêm a configuração/código-base capturado ao iniciar.
- Repo privado usa uma CLI cadastrada na organização selecionada em `git_credential_cli_id`
  (por exemplo `gh` para GitHub). O runner usa a CLI como credential helper apenas nos subprocessos
  Git de clone/fetch; segredo não entra em `repo_url`, argumentos, prompt ou Bash do agente. Sem
  CLI/credencial válida, preflight retorna `git_credentials_required` antes de criar worktree.
- `base_branch` é uma ref Git estrita e `repo_url` aceita somente `http`, `https`, `ssh` e `git`;
  esquemas `ext`/`fd`, hosts iniciados por hífen e credenciais embutidas são recusados. Clone é
  preparado em diretório temporário irmão e renomeado ao concluir, evitando `repo/` parcial.
- `kind` não pode ser alterado depois de criado. Time `dev` sem repo/branch válidos não inicia
  tarefa: retorna `409 team_repository_required`.

## §3 Protocolo v9 (servidor ↔ runner)

- `PROTOCOL_VERSION = 9`. `hello` aceita v9; versões anteriores, inclusive v8, são recusadas
  para novas execuções após a implantação do passo 8. `welcome.protocolVersion` é 9. A union do
  protocolo retém os frames v7 de `fs.*` e campos `cwd`, `addDirs` e `skills[]`.
- `turn` acrescenta os campos:
  - `mcpServers[]` com `{id,name,transport,...config}` já decifrado no servidor: HTTP (`url`,
    `headers`) e stdio (`command,args,env`). O runner junta a configuração ao arquivo MCP
    temporário junto da ponte local `yard`, sem substituí-la;
  - `env` como `Record<cliToolId,Record<envName,value>>`, contendo somente credenciais das CLIs
    vinculadas. Credenciais chegam pelo canal autenticado, ficam em memória no runner e nunca entram
    em log, evento, erro, transcript ou prompt;
  - `cliTools[]` com `{id,name,command,description,presetKey?}` para prompt, preflight e políticas do catálogo; sem valores de env;
  - `trustedTools` como allow-list explícita `{mcpServerIds:string[],cliCommands:string[]}`.
    O runner/gateway não aceita confiança que não veio do cadastro.
- Credenciais de CLI nunca entram no sandbox nem no processo Bash. Para CLIs vinculadas, o runner
  instala um wrapper efêmero no `PATH`; ele envia ao socket local apenas `{id,argv,cwd}`. O servidor
  do socket (fora do sandbox) pede autorização ao servidor via WebSocket e, após autorização, executa
  o binário real fora do sandbox, repassando stdin/stdout/stderr e exit code. O wrapper não recebe
  segredo algum. O socket não retorna segredos. O env do binário real é uma allowlist mínima mais a
  credencial cadastrada ou de host. stdin interativo pode não ser suportado pelo proxy; documentar
  comportamento. O cwd informado deve resolver para dentro do workdir do turno, inclusive após symlinks.
- `cli.authorize {id,runId,turnSeq,cliToolId,argv,cwd}` e `cli.authorized {id,allow}` autorizam cada
  chamada do wrapper; o hub exige que o socket seja dono do turno ativo e não responde após fechar.
  Grants one-shot incluem o cwd físico, são consumidos uma vez e limpos ao fim do turno. Comandos
  com expansão de shell (`$`) não geram grants. Recusas aparecem no stderr.
- O proxy executa cada CLI em cwd temporário novo, fora do workdir do agente, e usa HOME temporário
  vazio. Git não lê config global/system, prompts ou helpers de credencial e recebe configuração
  explícita que desativa fsmonitor, hooks, sshCommand, pager, helpers, filtros LFS e protocolos
  `ext`/`file`. Credenciais passam apenas por variáveis allowlisted por preset. Comandos que
  dependem de repositório devem passar `-R owner/repo`; o proxy não usa contexto de repo local.
- Cada turno tem diretório/socket aleatório em `<RUNNER_HOME>/run/`; `denyRead` nega todo `run/`,
  com exceção de leitura somente para o diretório do turno atual por `filesystem.allowRead`.
  `filesystem.denyWrite` protege esse diretório. No macOS, `network.allowUnixSockets` libera somente
  o socket atual. No Linux Claude Code ignora `allowUnixSockets`, então o proxy CLI no sandbox exige
  macOS por ora; o wrapper falha fechado com `CLI proxy unavailable in this sandbox` quando não
  consegue conectar. Não habilitar `allowAllUnixSockets`. O shell recebe o socket por
  `YARD_CLI_SOCKET`, não por arquivo de configuração legível fora da exceção do diretório do turno.
  O denyRead dos binários CLI reais é best-effort para evitar fallback acidental, não uma fronteira
  de segurança: no Seatbelt macOS, negar leitura de um Mach-O não impede `execve`. O runner tenta
  negar também todas as ocorrências do comando no `PATH` e, no macOS, `/opt/homebrew/opt/<cmd>` e
  `/opt/homebrew/Cellar/<cmd>`; despachantes mise/asdf/volta/pyenv e caminhos em `shims` são
  ignorados e registrados no log. A fronteira de segurança é negar leitura das credenciais das CLIs
  (como `~/.config/gh`) e não permitir hosts das CLIs vinculadas em `allowedDomains`; tokens de host
  ficam apenas no proxy fora do sandbox. `npx` e `pipx` ainda podem baixar CLIs sem credenciais
  dentro do sandbox. Caminhos `RUNNER_HOME`/turno contendo `*`, `?`, `[` ou `]` são rejeitados.
  O socket
  não valida ancestralidade do PID cliente: `LOCAL_PEERPID`/`SO_PEERCRED` identificam o peer, mas
  não fornecem um teste portátil de ancestralidade compatível com os launchers macOS/Linux. A
  defesa é a capacidade aleatória do caminho, `0700` no pai e artefatos do turno não graváveis pelo
  agente; o diretório é removido ao fechar o turno.
- O proxy cancela autorização e processo ao fechar o wrapper/turno, mata o grupo de processos e
  limita execução a 10 minutos e saída agregada a 2 MiB. Redação ocorre antes do corte de 16 KiB.
  `repo clone` clona no cwd temporário; imediatamente antes da movimentação valida novamente cada
  componente sem symlink, o pai físico dentro do workdir, ausência do destino e colisões sem
  diferenciar maiúsculas/minúsculas com `.claude`/`.git`. Se rename cruzar filesystems, copia apenas
  arquivos regulares e diretórios, recusando symlinks e arquivos especiais.
- `cli.check {id,command}` consulta `exec.LookPath` e responde `cli.result
  {id,availability:'installed'|'missing'}`, sem env. Falha transitória permanece `unknown`.
  O executor repete o preflight e não injeta env de binário ausente. Colisão de nome de variável
  entre CLIs com valores diferentes falha fechado com `cli_env_conflict` sem exibir valores.
- Git é executado exclusivamente no runner:
  - `git.worktree.create {id,orgId,teamId,repoUrl,baseBranch,rootTaskId,credentialCliId?,credentialCliCommand?,credentialEnv?}` garante clone
    base e worktree/branch idempotentes; retorna o mesmo path em retry;
  - `git.worktree.remove {id,teamId,rootTaskId}` remove somente worktree, conserva branch/clone;
  - resposta `git.worktree.result {id,ok,path?}` ou erro tipado. Falhas de Git não apagam clone,
    cache ou outras branches; erros transitórios são retryable.
- Verificação recebe `verify` e `verifyRoots`; roots de worktree são confinadas à organização.
  Links simbólicos versionados são ignorados na cópia temporária do verificador. Erros determinísticos
  (`invalid_repo_url`, `invalid_git_request`, `unsafe_git_path`) não são retryable.
- O runner grava `mcp-config` temporário com modo `0600`, preserva a ponte `yard`, fecha processos
  e remove temporários ao concluir/cancelar. Nenhum segredo vai para prompt, log, evento de
  ferramenta, transcript, passo ou DTO.
- Paridade v9 é obrigatória entre `packages/protocol/schema/frames.schema.json`,
  `packages/protocol/src/generated.ts`, `runner/protocol/frames.go`,
  `runner/executor.go`, `apps/server/src/machines/hub.ts` e
  `packages/protocol/README.md`.
- Decisão de segurança da fatia 03: os frames Git incluem também `orgId`, embora os exemplos
  resumidos acima não o mostrem. Sem esse campo o runner não consegue confinar o caminho canônico
  `orgs/<orgId>` nem o hub confirmar a organização autenticada. A credencial não é aceita em URL,
  argumento, prompt ou ambiente geral do Bash; credenciais indisponíveis falham antes de adicionar
  um worktree.
- `credentialEnv` só aparece no frame autenticado de criação quando a CLI selecionada tem env
  cifrado. O runner entrega esses valores aos subprocessos Git que chamam o helper da CLI e os
  descarta depois; eles nunca entram em `turn.env`, no processo Bash, na URL, em logs ou em eventos.

## §4 Motor e gateway

- O motor preserva contexto de mensagem/tarefa/árvore/verificação. Só adiciona dados sem segredo:
  CLIs em `name — description` (e “não instalado” quando aplicável) e instruções de ambiente de
  time na execução atribuída a ele.
- `Bash`, `Edit` e `Write` passam pela decisão do gateway. Ferramentas MCP externas pedem
  aprovação por padrão; `mcpServerId` em `trustedTools` dispensa aprovação apenas daquele servidor.
  Ferramentas nativas `mcp__yard__*` mantêm política atual.
- CLI exige `Bash` habilitado. CLI não confiável segue aprovação Bash normal. A dispensa de
  aprovação de CLI confiável segue a tabela declarativa fechada da fatia 07 (07-A5): só presets do
  catálogo, subcomandos e flags exatos; CLI custom (sem preset) sempre pede aprovação. Bloqueios
  duros da policy (`deny`) nunca viram pedido de aprovação. `repo clone` valida o destino explícito
  ou implícito (último segmento do repo) como escrita segura, e o `ls` seguinte só aceita esse destino.
- `Bash`, `Edit` e `Write` passam pela decisão do gateway. Ferramentas MCP externas pedem aprovação
  por padrão; `mcpServerId` em `trustedTools` dispensa aprovação apenas daquele servidor. Ferramentas
  nativas `mcp__yard__*` mantêm política atual. Para sequência composta, cada segmento precisa ser
  CLI confiável ou utilitário somente-leitura da allowlist (`grep`, `head`, `tail`, `wc`, `sort`,
  `uniq`, `cut`, `jq`, `ls`, `cat`, `echo`). Aceita `&&`, `||`, `;`, `|`, aspas sem expansão e apenas
  redirecionamentos `2>&1`, `>/dev/null`, `2>/dev/null`. `--` em argumentos de CLI confiável, flags
  de escrita de clone (`-u`, `--upload-pack`, `-c`, `--config`, `--template`) e argumentos contendo
  `@caminho` exigem aprovação. Após `gh/glab repo clone`, só se permite `ls` para inspecionar nomes;
  utilitários que leem conteúdo de arquivos não são permitidos na sequência.
- Utilitários usam allowlist estrita de opções completas; abreviações GNU, opções de escrita/execução
  e operandos de escrita exigem aprovação. `grep` precisa padrão explícito e não aceita `-f`,
  `--file`, `-r` ou `-R`. `jq` não aceita carregamento de programas/arquivos (`-f`, `--from-file`,
  `--rawfile`, `--slurpfile`, `-L`, `--args`) nem expressões com `env`, `$ENV`, `input_filename`,
  `import`, `include`, `input`, `inputs`, `debug`, `stderr`, `getpath`, `$__loc__`, `__prog_args`
  ou `@sh`. Argumentos de caminho são avaliados como `Read` e só dispensam aprovação quando a policy
  retorna `allow`; credenciais de CLIs e caminhos externos exigem aprovação ou são negados pela
  policy. A autorização final mantém sandbox ligado.
- `exec.LookPath` confirma binário no runner; missing significa CLI não utilizável e nenhuma
  credencial é injetada.
- `verify` continua read-only: sem Bash, Edit, Write, Web, MCP externo ou CLI; lê somente raízes
  autorizadas e registra veredito pelas ferramentas atuais.

## §5 Segredos e OAuth

- `SECRETS_KEY` é obrigatória para configurar segredos: chave de 256 bits base64; cifragem AES-256-GCM,
  nonce aleatório por valor, associated data por organização/tabela/registro/campo e formato
  versionado. Chave ausente/inválida ou falha de autenticação falha fechado; nunca há fallback em
  texto claro.
- Cabeçalhos HTTP, env de MCP stdio, env de CLI, client secret e tokens OAuth são cifrados em repouso.
  DTOs, logs, eventos e erros nunca devolvem valores. CLI recebe credenciais apenas pelo processo
  específico da CLI, como descrito em §3.
- OAuth usa OAuth 2.1 Authorization Code + PKCE S256. O servidor descobre metadados MCP/authorization
  server e tenta registro dinâmico; se não suportado, owner fornece `client_id` e `client_secret`.
  O registro escolhe entre os métodos de autenticação do token endpoint anunciados pelo provedor
  (`none`, `client_secret_basic` ou `client_secret_post`). Não há implicit flow nem redirect URI arbitrário.
- Toda URL de recurso MCP e endpoint OAuth deve usar `http` ou `https`. Antes de chamar endpoints,
  o servidor resolve DNS e rejeita destinos loopback, privados, link-local ou reservados; redirects
  são recusados e chamadas têm timeout. `MCP_ALLOW_PRIVATE_NETWORK=1` desativa o bloqueio para
  provedores self-hosted/desenvolvimento, e deve ser habilitado somente em redes confiáveis.
- `POST .../mcp-servers/:id/connect` cria state aleatório de uso único, verifier PKCE, vínculo
  org/owner/servidor e validade de 10 minutos; persiste hash do state e verifier cifrado. Redirect
  usa `BETTER_AUTH_URL` e callback fixo `/api/mcp-oauth/callback`. Callback valida state em
  comparação constante, servidor, expiração, consumo e redirect; consome antes de trocar code.
  CSRF/state ausente, reutilizado ou expirado não altera tokens.
- Access/refresh token ficam cifrados. Renova antes de expirar quando possível; `invalid_grant`,
  revogação ou refresh vencido marca `expired` e exige reconexão. Access token só é enviado em
  execução vinculada; status exposto é `connected|expired|pending|disconnected`.
- Decisão da fatia 02: o `client_id` e `client_secret` de fallback são configurados somente por
  owner no cadastro/edição OAuth; se o provedor não publicar endpoint de registro (ou o registro
  falhar), a conexão falha sem tentar adivinhar credenciais. Callback consome a tentativa antes de
  qualquer chamada de rede e falha fechado em qualquer erro de troca; erros são genéricos e não
  refletem valores recebidos.

## §6 DTOs, rotas, permissões e eventos

Rotas sob sessão em `/api/orgs/:orgId` validam organização e usam
`{error:{code,message}}`. Owner configura conexões; membros consultam metadados seguros.

DTOs:

```ts
TeamDTO += {
  kind:'general'|'dev', envInstructions:string,
  repoUrl:string|null, baseBranch:string|null, gitCredentialCliId:string|null
}
McpServerDTO = {
  id,name,transport:'http'|'stdio',auth:'none'|'header'|'oauth',trusted,
  url?,command?,args?,secretNames:string[],hasCredentials:boolean,
  oauthStatus:'disconnected'|'pending'|'connected'|'expired',oauthExpiresAt:string|null,
  linkedAgentIds:string[]
}
CliToolDTO = {
  id,name,command,description,trusted,envNames:string[],
  availability:'installed'|'missing'|'unknown',linkedAgentIds:string[]
}
```

- Times: rotas `GET/POST /teams` e `PATCH/DELETE /teams/:teamId` existentes. GET exige
  membro; alteração owner-only. Create escolhe `kind`; PATCH rejeita mudança de `kind` e permite
  URL/branch/instruções/CLI de credencial para tarefas novas. `dev` exige URL e branch antes de
  iniciar tarefa. `envInstructions` e campos novos entram em `team.updated`.
- MCP: `GET/POST /mcp-servers`, `PATCH/DELETE /mcp-servers/:id`,
  `POST /mcp-servers/:id/connect`; escrita/conectar owner-only, leitura de metadados por membro.
  Callback público `GET /api/mcp-oauth/callback` protegido por state/PKCE.
- CLI: `GET/POST /cli-tools`, `PATCH/DELETE /cli-tools/:id` e
  `POST /cli-tools/:id/check` `{agentId}` (owner-only) retornam metadados/availability, nunca
  env. Lista pode receber `agentId` para disponibilidade na máquina do agente.
- Vínculos: `PUT /agents/:agentId/mcp-servers` `{serverIds:string[]}` e
  `PUT /agents/:agentId/cli-tools` `{cliToolIds:string[]}` substituem conjunto em transação;
  owner-only. IDs de outra org/inexistentes → `400 invalid_body`.
- Eventos após commit: `mcp_server.updated/deleted {orgId,mcpServerId}`,
  `mcp_oauth.updated {orgId,mcpServerId}`, `cli_tool.updated/deleted {orgId,cliToolId}`.
  `team.updated` e `agent.updated` hidratam DTO seguro; troca de vínculo publica
  `agent.updated`. Eventos não levam credenciais. Evento de Git informa estado sem URL com segredo,
  headers ou env.

## §7 Web (resumo)

- Configurações → MCPs / CLIs: cadastro/edição pelo painel e criação por modal. Segredos mostram
  “•••• definido” e botão Trocar; nunca são preenchidos no formulário. MCP OAuth mostra Conectar,
  conectado/expirado e Reconectar. CLI verifica binário durante digitação mas permite salvar quando
  ausente; mostra instalada/não instalado.
- Painel de agente expõe Conexões para selecionar MCPs/CLIs. MCP/CLI expirado/ausente fica desativado
  com ação orientada; CLI ligada com Bash desligado mostra aviso. Confiável explica a política de
  aprovação.
- Time: Novo time escolhe Geral/Dev; tipo fica imutável após criar. Ambos aceitam instruções do
  ambiente. Dev exige URL/branch base e mostra clone único, worktrees ativos e branch por tarefa.
  Campo credencial seleciona CLI cadastrada para Git privado. Alteração de URL/branch afeta só tarefas
  novas.
- PT-BR/EN-US, estados e responsividade seguem o wireframe 07.

## §8 Fatias, dependências e aceite

Passo 7 está na master (arquivos, ferramentas, memórias, skills e ciclo de tarefas). As fatias
abaixo são só do passo 8. Branch de integração `passo-8`; uma worktree/branch por fatia
(`passo-8-<fatia>`), commits `test:` antes de `feat:`/`fix:`.

### 01 — segredos + MCP/CLI (back + runner, protocolo v8)

Depende só da master. Cobre §1 (exceto campos de time), §3, §4, §5 (cifragem; OAuth fica na 02) e
§6 de MCP/CLI/vínculos.

- **01-A1** Owner gerencia MCP/CLI/vínculos; membro sem owner recebe 403 em escrita; API, logs,
  erros, eventos e transcripts nunca contêm segredo. `SECRETS_KEY` ausente falha fechado.
- **01-A2** Runner combina MCP HTTP/stdio à ponte Yard e fecha/remove config ao terminar/cancelar;
  servidor sem vínculo não aparece no turno. v7 é recusado.
- **01-A3** MCP não confiável pede aprovação, confiável dispensa só para suas ferramentas; CLI recebe
  env somente no processo do executável vinculado (wrapper), `printenv` no Bash não vê; missing não
  recebe env; CLI confiável aceita apenas segmentos seguros do contrato §4.

### 02 — OAuth de MCP (back)

Depende de 01. §5 OAuth e rota `connect`/callback.

- **02-A1** Descoberta/registro dinâmico ou fallback client id/secret, PKCE S256, callback validado,
  refresh e estados aprovados; state ausente/expirado/reutilizado não troca token.

### 07 — CLI confiável (back)

- **07-A1** Instalação do preset aceita `agentIds` opcionais, valida agentes únicos da organização
  com erro 400 e grava vínculos junto com o conector na mesma transação.
- **07-A2** DTOs MCP/CLI expõem `linkedAgentIds`; instalação `gh` com agente informado vincula-o.
- **07-A3** Os comandos compostos reais com `gh` são liberados somente com `gh` confiável e
  vinculado e utilitários aprovados; expansão, escrita e segmentos perigosos seguem para aprovação.
- **07-A4** Instruções do turno explicam chamada direta de CLI confiável e preservação do sandbox
  salvo necessidade de rede ou escrita fora da pasta.
- **07-A5** A liberação de CLI usa tabela declarativa fechada por preset e subcomando exato,
  com flags e posições explicitamente permitidas; o subcomando vem imediatamente após o executável.
  Flags desconhecidas, clusters, `--`, opções globais antes do subcomando, argumentos com `@` e
  operações não listadas pedem aprovação por desenho. Clone aceita apenas referência `owner/repo`
  validada, destino relativo dentro do cwd sem `.claude`/`.git`, seguido apenas de `&& ls` seguro e
  utilitários de stdin em pipes sem operandos. URLs em argumentos são avaliadas como caminhos, não
  liberadas automaticamente.

### 03 — time dev (back + runner)

Depende de 01 (protocolo v8 e CLIs). §1 campos de time, §2 e frames `git.*`.

- **03-A1** Times existentes migram como general; dev exige repo/branch antes de rodar; tipo não muda
  após criação; repo/branch alterados só afetam tarefas novas.
- **03-A2** Clone único + worktree/branch exclusiva por raiz; subtarefa reutiliza worktree; raízes
  concorrentes não interferem; privados usam CLI de credencial selecionada sem expor env a Bash.
- **03-A3** Conclusão/cancelamento remove só worktree, mantém branch/clone/cache; retries são
  idempotentes. Verify reutiliza cwd/worktree em read-only.
- **03-A4** Caches e env_instructions são aplicados ao time correto; erros sem credencial não criam
  worktree parcial.

### 04 — web conexões e time dev

Depende de 01–03. §7, seguindo `docs/design/wireframes/07-arquivos-agente.html` (Config → MCPs/CLIs,
Conexões do agente, aprovação MCP no chat, Novo time Geral/Dev, aba Time dev). Ajuste de texto do
wireframe: credenciais de CLI **não** entram no ambiente do Bash, só no processo da CLI.

## §9 Catálogo de conectores (presets)

Pedido do usuário em 2026-11-20: MCPs e CLIs comuns já vêm pré-configurados; o owner só instala
(quando CLI) e conecta. O cadastro manual atual vira "Conector personalizado".

- **Catálogo estático versionado no código** (`packages/engine/src/connectors/catalog.ts`), sem tabela
  própria. Cada item: `key` (slug estável), `kind:'mcp'|'cli'`, `name`, `description` PT-BR/EN-US,
  `iconKey`, `homepage`, `docsUrl`.
  - MCP: `transport`, `url` ou `command/args`, `auth`, `secretFields[]`
    (`{name,label,help,optional?}` — ex.: header `Authorization` com prefixo `Bearer `), `trustedDefault:false`.
  - CLI: `command`, `install` por plataforma (`macos`/`linux`: texto de comando sugerido, nunca
    executado pelo servidor), `auth` = `envFields[]` (ex.: `GH_TOKEN`) e/ou `loginHint`
    (ex.: `gh auth login` já feito na máquina), `gitCredential:boolean` (pode servir de credencial Git).
- **Itens iniciais:**
  - CLIs: `gh` (GitHub, gitCredential), `glab` (GitLab, gitCredential), `vercel`, `supabase`,
    `stripe`, `fly`.
  - MCPs: GitHub (`https://api.githubcopilot.com/mcp/`, OAuth ou header PAT), Linear
    (`https://mcp.linear.app/mcp`, OAuth), Notion (`https://mcp.notion.com/mcp`, OAuth),
    Sentry (`https://mcp.sentry.dev/mcp`, OAuth), Context7 (http, header opcional).
    (Playwright removido no passo 10: o navegador nativo do agente o substitui.)
  - URLs/comandos são conferidos na implementação contra a documentação oficial; item sem
    confirmação fica fora do catálogo em vez de chutado.
- **Dados:** `mcp_servers.preset_key text null` e `cli_tools.preset_key text null` (migração nova), com índice único parcial `(org_id,preset_key)` quando não nulo.
  Instalar um preset cria um registro normal (mesma cifragem, vínculos, confiança, OAuth) com
  `preset_key` preenchido; campos fixos do preset (url/command/args/transport) não são editáveis
  pela UI — só segredos, nome exibido, confiável. Um preset pode ser instalado uma vez por org
  (`409 preset_already_installed`); personalizados continuam livres.
- **Rotas:** `GET /api/orgs/:orgId/connectors/catalog` (membro; `?agentId=` opcional) → `{connectors}` com os presets, `installed:{id}|null`, `oauthStatus` em MCP e `availability` em CLI quando agentId tem máquina canônica;
  `POST /api/orgs/:orgId/connectors/catalog/:key/install` (owner) `{authMode?, secrets?, trusted?, name?, agentIds?:string[]}` → `McpServerDTO|CliToolDTO`
  (201). Segredos aceitam somente nomes declarados no preset. OAuth: após instalar, o front chama o `connect` existente. Atualizar o catálogo no código
  não altera registros já instalados. `agentIds`, quando informado, deve conter IDs únicos de
  agentes da mesma organização; IDs inválidos ou externos retornam 400 (`invalid_agent_ids`).
  Instalação e vínculos ocorrem na mesma transação. DTOs MCP/CLI expõem `linkedAgentIds:string[]`.
- Quando instalado, o item MCP da galeria também retorna `auth` do registro (`none|header|oauth`), pois o modo escolhido para GitHub pode diferir do padrão do catálogo. Presets com header opcional podem ser instalados sem chave (`auth:'none'`) e depois alternar `none`/`header` sem segredo; se houver chave, permanece cifrada. PATCH de preset só aceita headers/env declarados pelo preset; MCP HTTP não aceita `env`. `args` é comparado por conteúdo ao validar campos fixos.
- Valores de segredo obrigatórios precisam conter pelo menos um caractere não branco após `trim`; segredos em branco enviados na instalação retornam `400 invalid_secrets`. Colisões concorrentes no índice de preset retornam `409 preset_already_installed`; colisões de nome retornam `409 name_taken`.
- **DTOs:** `McpServerDTO`/`CliToolDTO` += `presetKey:string|null`.
- **Web:** Configurações → Conexões passa a mostrar primeiro a galeria "Disponíveis" (cartões com
  ícone, descrição, estado instalado/conectado/não instalado na máquina, botão Conectar/Instalar)
  e abaixo "Conectores personalizados" (o cadastro manual atual). CLI mostra o comando de instalação
  copiável e "Verificar de novo". Segue wireframe `09-catalogo-conectores.html`.
- **Presets confirmados até esta implementação:** CLIs `gh`, `glab`, `vercel`, `supabase`, `stripe`, `fly`; MCPs GitHub, Linear e Context7 (o preset Playwright foi removido no passo 10). Notion e Sentry ficaram fora porque não foi possível confirmar os respectivos endpoints/autenticação na documentação oficial consultada. `MCP_ALLOW_PRIVATE_NETWORK=1` altera a política de rede para servidores privados configurados manualmente; não altera nem é necessário para os endpoints públicos fixos dos presets.

### 06 — catálogo de conectores (back + web)

- **06-A1** Catálogo listado com estado por org; instalar preset cria registro com segredos cifrados
  e `preset_key`; segunda instalação → 409; campos fixos não editáveis.
- **06-A2** Preset MCP OAuth instala e conecta pelo fluxo existente; preset CLI mostra instalação,
  verifica binário e pode ser credencial Git de time dev.
- **06-A3** Galeria e personalizados seguem o wireframe 09, PT-BR/EN-US, owner/membro.

### 08 — proxy seguro de CLI, credenciais locais e flags de leitura

- **08-A1** Protocolo v9 acrescenta `cli.authorize {id,runId,turnSeq,cliToolId,argv,cwd}` e `cli.authorized {id,allow}`. O runner recusa v8. O gateway aplica a tabela fechada da fatia 07 diretamente ao argv (fonte única TypeScript); também pode consumir uma aprovação humana correspondente, exata e ainda não usada no turno e cwd físico. Aprovação one-shot é consumida antes de executar e removida ao fim do turno. Wrapper imprime orientação clara no stderr e retorna não-zero quando recusado.
- **08-A2** O wrapper não recebe nem devolve segredos: transmite `{id,argv,cwd}` e faz proxy de saída/código de saída. Servidor fora do sandbox só executa após autorização, em cwd e HOME temporários novos, com ambiente allowlist e config Git neutralizada. Token `gh auth token` é obtido fora do sandbox com timeout de 5 s, falha fechada, mantido em memória e redigido junto a todas as credenciais cadastradas. Hostile env do chamador não é propagado; env cadastrado não pode sobrescrever variáveis do runtime, pager, config de execução ou loader dinâmico. Comandos que precisam de repositório usam `-R owner/repo`; stdin interativo não é suportado.
- **08-A3** Só preparar proxy/obter credencial quando Bash estiver habilitado, fora de verify, e houver CLI vinculada; CLIs não confiáveis passam pelo mesmo proxy e exigem aprovação one-shot. Sem wrappers, não criar socket. Presets não acrescentam `allowedDomains` ao sandbox; manter `denyRead` das pastas de credencial e de todo `<RUNNER_HOME>/run`, com exceção restrita ao diretório e socket do turno atual conforme §3. Redigir antes de truncar e manter sobreposição entre lotes de texto para evitar segredo partido.
- **08-A4** A tabela gateway valida flags por subcomando. Testes negativos incluem `--limit 0/1001`, `--json` inválido, `--jq 'env.X'` e `--owner` inválido.
- **08-A5** Testes Go com CLI falsa comprovam: segredo nunca cruza socket ao sandbox; argv não autorizado não executa; argv autorizado recebe env mínimo e credencial sem herdar GH_PAGER do chamador; cwd externo é negado; falha/timeout de `gh auth token` falha fechado; verify/sem Bash/sem vínculo não cria wrapper.
