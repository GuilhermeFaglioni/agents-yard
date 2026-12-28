# Protocolo servidor ↔ runner

O contrato v14 está em `schema/frames.schema.json`. Gere os tipos TypeScript com `bun run generate` neste pacote.
Para Go, use `mkdir -p ../../runner/protocol && go run github.com/atombender/go-jsonschema@latest -p protocol schema/frames.schema.json > ../../runner/protocol/frames.go`.
Os tipos Go usados pelo runner são verificados em paridade com o schema e com o artefato gerado em `runner/protocol_test.go`.
`turn.tools` é opcional: ausente, o runner preserva as ferramentas nativas padrão; presente, restringe o CLI
à lista recebida. A ponte MCP permanece habilitada independentemente das ferramentas nativas. O handshake
usa `hello` e `welcome`, com `ping`/`pong` para manter a conexão; runners v12 ou anteriores são recusados.
`turn.orgId` e `turn.cwd` identificam a organização e a pasta de trabalho. `cwd` e `addDirs` são caminhos
relativos ao `RUNNER_HOME`; as pastas `orgs/<orgId>/{workspace,teams/<id>,agents/<id>}` são criadas com modo
`0700`, liberadas ao Claude com `--add-dir`, e recebem escrita extra no sandbox somente em turnos com
ferramentas de escrita. `tasks/<id>` continua como raiz compartilhada de rascunhos. `turn.skills` carrega
instruções e anexos para materialização no runner, fora do prompt. O servidor preserva `cwd`, `addDirs`,
`skills` e `tools` sem serializar metadados internos do engine.

Filesystem usa `fs.list/read/write/delete/mkdir/move` e resposta correlacionada `fs.result`. O hub
envia o `orgId` autenticado em cada operação. Cada raiz é confinada a essa organização; caminhos absolutos, traversal, symlinks e mutações em `.git`,
`node_modules` e `.cache` são recusados. Conteúdo `fs.read`/`fs.write` tem limite de 10 MiB decodificados;
frames comportam até 16 MiB para acomodar base64. Arquivos são escritos atomicamente.
Quando a migração encontra a pasta legada e a nova já existe, o runner envia
`agent.files_migration_conflict` com os caminhos relativos ao `RUNNER_HOME`; o servidor autentica o
aviso pela máquina e o entrega somente aos owners da organização.

`turn.mcpServers` agrega as conexões ligadas ao agente ao config temporário da ponte Yard; `turn.env`
leva env de CLI decifrado pelo servidor no canal autenticado; o runner mantém os valores em memória, indexados por CLI; `turn.cliTools` leva apenas
metadados e o `presetKey` opcional do catálogo (aditivo em v9). `turn.trustedTools` explicita os IDs MCP e comandos CLI confiáveis aprovados pelo servidor.
O runner grava o config MCP com modo `0600`, preserva a ponte Yard e apaga o arquivo no encerramento.
Wrappers CLI efêmeros no `PATH` enviam ao runner somente `{id, argv, cwd}`. O runner autoriza o argv no
servidor via `cli.authorize`/`cli.authorized` e executa o binário real fora do sandbox, com ambiente
mínimo e credencial adicionada apenas ao subprocesso da CLI; nomes cadastrados não podem sobrescrever
PATH, pager ou variáveis de loader dinâmico. A saída é redigida no proxy antes de voltar ao sandbox;
segredos nunca são enviados pelo socket. O cwd é validado após symlink e precisa permanecer no workdir
do turno. stdin não é encaminhado pelo proxy. Aprovações humanas para comandos fora da tabela são
one-shot. O `hello` de versão anterior à atual é recusado. Presets não ampliam `allowedDomains` do sandbox; `denyRead`
das pastas de credenciais continua ativo.

`cli.check {id,command}` produz `cli.result {id,availability}`; o runner consulta `exec.LookPath` e não inclui credenciais nessa verificação.

Times dev usam `git.worktree.create/remove` e resposta `git.worktree.result`. Esses frames carregam
`orgId` para confinar operações ao diretório da organização autenticada; create é idempotente por
time e raiz, remove poda somente o worktree e preserva clone e branch. Erros Git são tipados e não
repetem URL ou saída de subprocesso, que poderia conter dados sensíveis.
`invalid_repo_url`, `invalid_git_request` e `unsafe_git_path` são determinísticos e não retryable;
falhas transitórias de Git são retryable. O servidor persiste remoções pendentes vinculadas à máquina
canônica e usa backoff quando o runner responde `ok:false`.
Quando presente, `credentialEnv` acompanha somente o frame autenticado de criação e é aplicado
somente aos subprocessos Git que chamam o helper CLI; não integra `turn.env` nem o ambiente Bash.

## v11 (passo 10: navegador e desktop)

`PROTOCOL_VERSION=11`: `hello.capabilities` é obrigatório (`browser.installed/version` e `desktop.platform/
supported/hostApp/accessibility/screenRecording`) e `hello` v10 ou anterior é recusado com fechamento 1008.
`turn.browser` e `turn.desktop` acompanham todo turno (o servidor completa `enabled:false`). Frames novos:
`screen.started`, `screen.frame` (`data` ≤ 273068 caracteres base64), `screen.watch`, `screen.control` e
`screen.control.ack`, `screen.input`, `screen.stop`, `screen.ended`, `screen.permissions`, `evidence.upload` e
`evidence.stored` (sempre com `kind`), `browser.help.resolved`, `browser.profile.delete/deleted`. `screen.input`
(`text`, `key`) nunca é persistido, logado nem publicado pelo servidor. `mcp.result.images` (≤ 2 JPEG) existe no
schema; hoje a imagem de evidência chega por `evidence.upload`.

## v12 (passo 15: provedores de IA)

`turn.provider` (opcional) diz com que provedor o turno roda: `anthropic`, `claude_subscription` ou
`anthropic_compatible`, com a chave e, no compatível, o endereço e o modelo. Ausente = login do Claude no computador. A
chave só trafega nesse frame, vira variável de ambiente do CLI e é negada aos comandos do sandbox. Recusa do provedor
(chave, crédito ou modelo) volta como `provider_rejected`. O `hello` v11 ou anterior é recusado com fechamento 1008.

## v13 (passo 15: anexos)

`turn.attachments` leva imagens e PDFs em base64. O runner grava cada um em `anexos/`, na pasta do agente, e cita o
caminho no prompt. Com `inline: true`, o arquivo também entra na mensagem como bloco nativo (`image` ou `document`).
O runner lê quadros de até 32 MB; o engine manda no máximo 15 MB de anexos por turno (20 MB em base64).

## v14 (passo 15: assinatura do ChatGPT)

`turn.provider.kind = "chatgpt_subscription"` seleciona o Codex instalado no runner; `provider.id` identifica a credencial
por organização. `hello.executors.codex` anuncia a disponibilidade do binário. Os quadros `provider.login.start`,
`provider.login.cancel`, `provider.status`, `provider.logout` e `provider.login.update` controlam o login por código.
O `hello` v13 ou anterior é recusado com fechamento 1008.
