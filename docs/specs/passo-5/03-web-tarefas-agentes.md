# Fatia 03 — Tarefas, agentes e times (F3, F4) + pendências da fatia 02

**Dono:** Claude Sonnet 5.5. **Branch:** `passo-5-03-web`. **Referência obrigatória:** `docs/design/README.md`,
`docs/design/wireframes/02-tarefas.html`, `03-agentes.html`, `01-canal.html` (modal Nova tarefa e lateral),
checklist de `docs/design/instrucoes-agente-principal.md`. API real: contratos §3 (fatia 01 já integrada —
use os DTOs/rotas reais de apps/server e packages/engine).

## Requisitos

- **R1 (F3)** `/tasks` conforme 02: barra de filtros (Todas/Minhas pendências, Por status/Por responsável, seletor
  agente/time/pessoa, "↳ Subtarefas"), colunas com rolagem própria, cartão que não muda ao clicar (anel), painel da tarefa
  (faixa impedida/verificando/"com impedimento", atribuído a, verificador, subtarefas com trilha ← mãe e abrir como tarefa,
  critérios com evidência, origem "Ver conversa", ações: comentar, editar, mover para revisão, concluir (pessoa), cancelar).
- **R2** Modal Nova tarefa/Transformar em tarefa com **Atribuir a** (agente/time/pessoa), verificador, critérios e
  subtarefas — no canal e em /tasks.
- **R3 (F4)** `/agents` conforme 03: abas Agentes/Times, cartões com atividade ao vivo (`agent.activity`), modelo, time,
  tarefas abertas; painel de detalhes/edição (Perfil, Atividade, Configurar com zona de perigo); modal "Novo agente" em
  3 etapas com builder de avatar (`AgentAvatar`, `parseAvatarConfig`); Times: criar (modal), painel (visão geral,
  membros, configurar: líder, membros, excluir).
- **R4 (pendências da 02)** Lateral: seção **Times**; estado dos agentes a partir de `AgentDTO.activity` (snapshot
  inicial) + `agent.activity`; aba "Tarefa" do painel do canal com critérios/evidência reais.
- **R5** Tarefas sem canal: atividade de execuções de tarefa aparece no painel da tarefa (aba Atividade) via eventos
  com `taskId`.
## Critérios de aceite

- **A1** Quadro por status e por responsável; filtro e "↳ Subtarefas"; clicar não altera o cartão.
- **A2** Criar tarefa para agente, time e pessoa (com subtarefas) pelo modal; erros do servidor exibidos.
- **A3** Painel: subtarefa abre como tarefa com trilha; mover mãe para revisão; pessoa conclui a própria tarefa.
- **A4** Agentes: atividade muda ao vivo; criar com avatar; editar no painel; apagar com confirmação.
- **A5** Times: criar com líder e membros; trocar líder; remover membro; excluir.
- **A6** Checklist de design marcado item a item, com capturas comparadas aos wireframes 02 e 03.
## Verificação

`bun run typecheck && bun run lint && bun run test`; conferência visual pelo orquestrador.
