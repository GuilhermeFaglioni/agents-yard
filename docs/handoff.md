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
- Passo 11 · fatia 1 (objetivos do agente; spec em `docs/specs/passo-11/01-objetivos-do-agente.md`): tabela `agent_goals` (migração 0041), módulo `packages/engine/src/agent-goals.ts`, bloco "Objetivos ativos" no prompt (`execute-run.ts`), rotas `/agents/:id/goals` (só owner escreve). Testes A1–A6 verdes. A aba web (A7–A10) está com subagente.
- Nota: snapshots do drizzle estavam defasados (0039/0040 à mão); `bun run generate` inclui tabelas já existentes, então a 0041 foi reescrita à mão só com `agent_goals`.

## Pendências herdadas
- Validar em execução real: guarda do sandbox (`execute-run.ts`) e regra anti-URL em `WORK_RULES`.
- Verificar navegador interno do agente (commit 8104c9e).
- Isolamento no Linux (usuário por agente, cgroups) não feito.

## Próximos passos
1. Ler o resultado da suíte TS.
2. Fechar a fatia 1 (aba web, suíte completa, commit).
3. Fatia 2: progresso do objetivo + ferramenta do agente para atualizá-lo.
4. Fatia 3: dono por pessoa (`ownerMemberId` em agents; trocar `requireOwner` por owner da org ou dono do agente — maior risco, muitos testes de permissão).
5. Depois: término confiável (anti-URL, guarda do sandbox) e polimento de design.

## Estado exato da fatia 1 (11/12/2026, ~21:15 UTC)
- Verde e no remoto: A1–A2 (db, 38 testes), A3–A4 (engine `agent-goals.test.ts`), A5 (prompt), A6 (rotas, server).
- Concluído depois deste registro: aba web `AgentGoalsTab` (A7–A10, `passo11.goals.test.tsx`, 7 testes verdes, typecheck ok). Falta só realtime dos objetivos e as suítes completas. Texto antigo: aba web `AgentGoalsTab` (A7–A10), feita por subagente; só `apps/web/src/chat/api.ts` e `types.ts` alterados até agora. Ele não commita: ao terminar, rodar `bun run typecheck`, os testes web novos (`passo11.goals.test.tsx`) e commitar. Se a sessão nova não encontrar o componente, refazer a fatia web seguindo `AgentRulesTab.tsx` e `components/passo9.rules.test.tsx`.
- Falta: suíte completa do engine e do server com a mudança (a do engine leva >7 min; rodar com `bun test --timeout 30000` em segundo plano). Nenhuma falha nova conhecida; falhas antigas são de tempo (engine A7 sessão nova, web Toast).
- Próximos passos: fatias 2 e 3 (ver lista acima), depois término confiável e design.

## Linear (fonte das tarefas desde 16/12/2026)
As tarefas agora vivem no projeto "Agents Yard" do Linear (time GUI). Concluído: GUI-2 (objetivos do agente, com sub-issues GUI-6 a GUI-10), GUI-3, GUI-4 e GUI-5. Backlog com rótulo `claude`: GUI-11 (progresso dos objetivos), GUI-12 (dono por pessoa), GUI-13 (término confiável), GUI-14 (navegador interno), GUI-15 (isolamento Linux), GUI-16 (testes lentos), GUI-17 (design e UX). Pegar a próxima pelo Linear e atualizar o status ao concluir; este arquivo guarda só o contexto técnico.
