# Fatia 03 — Regras, skills e acompanhamento

## Objetivo

Implementar R4–R5 e R10–R13 do contrato: regras de agente com autorização humana, skills
isoladas por agente e validadas, modos de acompanhamento e protocolo runner v10.

## Requisitos

- R1: regras são limitadas a 50 por agente e 500 caracteres; adição é permitida a membros,
  autoria sempre vem da sessão. Editar/apagar exige owner ou autor.
- R2: `rememberRule` só em negação e dentro da mesma transação da decisão.
- R3: `add_rule` persiste apenas com grant de uso único emitido por pedido humano inequívoco.
- R4: skills custom são `scope=agents`; editor e ZIP impõem arquivos de texto, `SKILL.md`,
  limites, front matter válido e caminhos sem colisões/traversal/link.
- R5: o turno recebe regras e somente skills explicitamente elegíveis do agente, além de
  `followUp`; runner materializa essas skills apenas em `.claude/skills`.
- R6: checkups/result_only ocultam eventos intermediários realtime, preservando transcript;
  aprovações, perguntas, erros e estados seguem visíveis. Checkups usa resumo determinístico.
- R7: protocolo/schema/TS/Go/hub/runner usam v10; versões anteriores são recusadas no hello.

## Aceite / testes

- A10: autorização/grant e persistência de regras, limites e autoria são testados.
- A11: validação de skill e isolamento da montagem são testados.
- A12: visibilidade por modo mantém histórico completo.
- A13: frame v10 serializa campos exigidos e handshake v9 é recusado.

## Seams

Testes PGlite de migração/API, testes unitários de autorização e filtragem de eventos,
testes de workspace/runner, e round-trip do schema TS/Go. Sem Postgres externo.
