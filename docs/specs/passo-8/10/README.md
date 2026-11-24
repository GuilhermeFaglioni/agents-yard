# Fatia 10 — wrappers CLI acessíveis no sandbox

## Objetivo

Permitir que Bash encontre o wrapper CLI do turno e conecte ao proxy local no macOS, mantendo
secreto todo o restante de `RUNNER_HOME/run` e impedindo alterações aos artefatos do wrapper.

## Requisitos

- **R1** `sandbox.filesystem.allowRead` reabre somente o diretório aleatório do turno atual, embora
  `RUNNER_HOME/run` permaneça em `denyRead`.
- **R2** `sandbox.filesystem.denyWrite` cobre o diretório do turno atual; wrappers permanecem
  executáveis e o agente não pode modificá-los.
- **R3** No macOS, `sandbox.network.allowUnixSockets` contém apenas o socket do turno atual. No
  Linux, Claude Code ignora essa configuração; o proxy não está disponível no sandbox e o wrapper
  falha fechado com `CLI proxy unavailable in this sandbox`. Não habilitar `allowAllUnixSockets`.
- **R4** O caminho do socket, wrapper e arquivo de ambiente continuam aleatórios, privados e são
  removidos ao fechar o turno. Outros diretórios de turno seguem inacessíveis.
- **R5** Os testes cobrem as settings e o isolamento dos artefatos por turno. O teste com
  `sandbox-exec` no macOS confirmou que `denyRead` no caminho de um binário Mach-O não impede
  `execve`; a leitura negada do binário é best-effort, para evitar fallback acidental, e não é uma
  fronteira de segurança. As fronteiras são negar leitura de credenciais (por exemplo
  `~/.config/gh`) e manter fora de `allowedDomains` os hosts das CLIs vinculadas (GitHub, GitLab,
  Vercel, Supabase, Stripe e Fly). O token de host é fornecido apenas ao proxy fora do sandbox.

## Limites e comportamento

- O denyRead dos binários tenta cobrir o caminho resolvido e todas as ocorrências do comando no
  `PATH`. No macOS também nega `/opt/homebrew/opt/<cmd>` e `/opt/homebrew/Cellar/<cmd>`. Despachantes
  compartilhados de mise/asdf/volta/pyenv e caminhos em `shims` são ignorados e registrados no log.
- `npx` e `pipx` podem baixar CLIs sem credenciais dentro do sandbox; esses downloads não concedem
  acesso aos tokens mantidos pelo proxy.
- Caminhos de `RUNNER_HOME` e do diretório do turno com `*`, `?`, `[` ou `]` são rejeitados ao
  montar o wrapper, pois podem alterar a interpretação de padrões das regras do Seatbelt.

## Fora de escopo

Alterar autorização das chamadas CLI ou protocolo do proxy.
