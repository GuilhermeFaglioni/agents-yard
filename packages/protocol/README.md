# Protocolo servidor ↔ runner

O contrato v7 está em `schema/frames.schema.json`. Gere os tipos TypeScript com `bun run generate` neste pacote.
Para Go, use `mkdir -p ../../runner/protocol && go run github.com/atombender/go-jsonschema@latest -p protocol schema/frames.schema.json > ../../runner/protocol/frames.go`.
Os tipos Go usados pelo runner são verificados em paridade com o schema e com o artefato gerado em `runner/protocol_test.go`.
`turn.tools` é opcional: ausente, o runner preserva as ferramentas nativas padrão; presente, restringe o CLI
à lista recebida. A ponte MCP permanece habilitada independentemente das ferramentas nativas. O handshake
usa `hello` e `welcome`, com `ping`/`pong` para manter a conexão; runners v6 ou anteriores são recusados.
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
