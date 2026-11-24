# Fatia 10 — wrappers CLI acessíveis no sandbox

## Objetivo

Permitir que Bash encontre e execute o wrapper CLI do turno e conecte ao proxy local, mantendo
secreto todo o restante de `RUNNER_HOME/run` e impedindo alterações aos artefatos do wrapper.

## Requisitos

- **R1** `sandbox.filesystem.allowRead` reabre somente o diretório aleatório do turno atual, embora
  `RUNNER_HOME/run` permaneça em `denyRead`.
- **R2** `sandbox.filesystem.denyWrite` cobre o diretório do turno atual; wrappers permanecem
  executáveis e o agente não pode modificá-los.
- **R3** `sandbox.network.allowUnixSockets` contém apenas o socket do turno atual.
- **R4** O caminho do socket, wrapper e arquivo de ambiente continuam aleatórios, privados e são
  removidos ao fechar o turno. Outros diretórios de turno seguem inacessíveis.
- **R5** Os testes cobrem as settings e o isolamento dos artefatos por turno. Teste com `sandbox-exec`
  deve ser incluído quando for possível reproduzir nele a política gerada pelo Claude Code.

## Fora de escopo

Alterar autorização das chamadas CLI, protocolo do proxy ou acesso de rede externa do sandbox.
