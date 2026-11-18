# Protocolo servidor ↔ runner

O contrato v6 está em `schema/frames.schema.json`. Gere os tipos TypeScript com `bun run generate` neste pacote.
Para Go, use `mkdir -p ../../runner/protocol && go run github.com/atombender/go-jsonschema@latest -p protocol schema/frames.schema.json > ../../runner/protocol/frames.go`.
Os tipos Go usados pelo runner são verificados em paridade com o schema e com o artefato gerado em `runner/protocol_test.go`.
`turn.tools` é opcional: ausente, o runner preserva as ferramentas nativas padrão; presente, restringe o CLI
à lista recebida. A ponte MCP permanece habilitada independentemente das ferramentas nativas. O handshake
usa `hello` e `welcome`, com `ping`/`pong` para manter a conexão; `hello` v5 ou anterior é recusado.
`turn.addDirs` é opcional e só aceita pastas relativas `tasks/<id>`; elas são criadas com modo `0700`, liberadas
ao Claude com `--add-dir`, e recebem escrita extra do sandbox via `sandbox.filesystem.allowWrite` apenas em turnos
que disponibilizam ferramentas de escrita. O servidor deve preservar `addDirs` e `tools` ao encaminhar o frame sem
expor metadados internos do engine. O runner resolve os diretórios contra `RUNNER_HOME` (ou
`~/.agents-yard-runner` quando não definido) e acrescenta o caminho absoluto ao prompt de tarefa e verificação.
