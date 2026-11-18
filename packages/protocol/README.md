# Protocolo servidor ↔ runner

O contrato v5 está em `schema/frames.schema.json`. Gere os tipos TypeScript com `bun run generate` neste pacote.
Para Go, use `mkdir -p ../../runner/protocol && go run github.com/atombender/go-jsonschema@latest -p protocol schema/frames.schema.json > ../../runner/protocol/frames.go`.
Os tipos Go usados pelo runner são verificados em paridade com o schema e com o artefato gerado em `runner/protocol_test.go`.
`turn.tools` é opcional: ausente, o runner preserva as ferramentas nativas padrão; presente, restringe o CLI
à lista recebida. A ponte MCP permanece habilitada independentemente das ferramentas nativas. O handshake
usa `hello` e `welcome`, com `ping`/`pong` para manter a conexão; `hello` de protocolo v4 é recusado.
