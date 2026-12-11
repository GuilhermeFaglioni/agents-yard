# Estado da sessão autônoma (handoff vivo)

Branch de trabalho: `claude/eager-tesla-ab5qmm` (nunca a main). Atualizar a cada marco.

## Decisões do dono (11/12/2026)
- Meta: produto "100x melhor" em feature e design; trabalho autônomo, sem pedir autorização a cada passo.
- Prioridades: confiabilidade do término, design/UX do chat e novas funcionalidades (dívida/verificação fica por último).
- Caso de uso: cada pessoa configura os próprios agentes e objetivos.
- Liberdade total para mudar arquitetura e visual (divergências de design registradas em `docs/design/`).
- Processo: SDD (spec em `docs/specs/passo-N/` com R/A) + TDD (`test:` antes de `feat:`, teste cita o critério).
- Fora de escopo: app nativo, Drive, e-mail, importação de outros apps. PT-BR e EN-US. Só self-host.
- `agentes-chat/` é só leitura (AGPL), nunca copiar.

## Contexto
- Manter o contexto da sessão abaixo de 35%; salvar estado aqui e na memória a cada marco.

## Baseline verificado
- `bun install` e `bun run typecheck`: ok. `go test ./...` no runner: ok.
- Suíte TS (container lento): db 36, server 237, engine 351 + 1 falha, web 1100 + 1 falha. As duas falhas são de tempo: engine `A7: inicia sessão nova…` estoura 5s (passa com `--timeout 30000`); web `Toast > aparece em região de status…` falha por tempo. Runner (Go): ok.

## Feito
- `docs/fluxo-implementacao.md` cita `main`.

## Pendências herdadas
- Validar em execução real: guarda do sandbox (`execute-run.ts`) e regra anti-URL em `WORK_RULES`.
- Verificar navegador interno do agente (commit 8104c9e).
- Isolamento no Linux (usuário por agente, cgroups) não feito.

## Próximos passos
1. Ler o resultado da suíte TS.
2. Escolher a primeira fatia (agentes/objetivos por pessoa ou término confiável), escrever a spec e implementar com TDD.
