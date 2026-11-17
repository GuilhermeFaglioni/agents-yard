# Protocolo servidor ↔ runner

O contrato está em `schema/frames.schema.json`. Gere os tipos TypeScript com `bun run generate` neste pacote.
Para Go, use a ferramenta open source `github.com/atombender/go-jsonschema`: `mkdir -p ../../runner/protocol && go run github.com/atombender/go-jsonschema@latest -p protocol schema/frames.schema.json > ../../runner/protocol/frames.go`.
O protocolo inicia em versão inteira 1; o handshake tem `hello` e `welcome`, com `ping`/`pong` para manter a conexão.
