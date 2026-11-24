# Passo 9 — Agentes que trabalham sozinhos e aprendem

**Meta:** o agente começa trabalho sem alguém pedir (rotinas, webhooks, prazos) e melhora com a
correção humana ("não faça isso de novo"), com skills próprias e acompanhamento configurável.

**Origem:** `docs/produto.md` §5 (gatilhos de trabalho, autonomia, visibilidade); adiado nos passos 3 e 4.

## Decisões (dono do produto, 2026-11-24)

| Tema | Proposta |
|---|---|
| Rotina | Cadastro por agente ou time (dono): nome, agenda (cron simples com presets "todo dia às…", "dias úteis", "toda segunda", fuso da org), destino (canal ou DM onde posta) e **modelo de tarefa** (título, descrição, critérios de aceite, responsável). Cada disparo cria uma **tarefa** normal (mesma verificação/impedimento do passo 4), com origem "rotina X". Pausar/retomar/rodar agora. Execução via graphile-worker (cron já disponível). Disparo perdido com servidor fora do ar: roda uma vez ao voltar, não acumula (aprovado). |
| Webhook | Por rotina/agente, URL única `POST /hooks/<id>` com segredo (assinatura HMAC; GitHub `X-Hub-Signature-256` suportado). Corpo (≤ 256 KB, JSON) vira contexto da tarefa criada, marcado como **conteúdo externo não confiável** no prompt. Filtro opcional por evento (ex.: GitHub `pull_request.opened`). Limite de taxa por webhook; entregas registradas (últimas 50) com status. |
| Eventos do app | Rotina também pode disparar por evento interno: tarefa criada/concluída/impedida/atrasada (filtro por time, agente ou responsável), mensagem num canal (filtro opcional por palavra-chave; nunca dispara por mensagem do próprio agente da rotina) e membro/agente adicionado a um time. O evento vira contexto da tarefa criada. Proteção contra laço: tarefa criada por evento não dispara o mesmo evento em cadeia mais de 3 níveis, além do teto diário da rotina. |
| Prazos e lembretes | Tarefa ganha `dueAt` opcional. Lembrete ao responsável 1 h antes (configurável) e, vencida sem conclusão, escala ao criador (mensagem + tarefa marcada "atrasada"). |
| Orçamento de rotina | Rotina tem teto de execuções por dia (padrão 24) para evitar laço; orçamento em custo fica para o passo de orçamento. |
| Aprendizado ("não faça isso de novo") | Ao negar uma aprovação ou responder a um agente, a pessoa pode marcar **"Lembrar como regra"**; o agente também ganha a ferramenta `add_rule {text}` quando a pessoa pede explicitamente. Regras ficam em `agent_rules` (texto ≤ 500, autor, origem), entram no system prompt como "Regras que você deve seguir" e aparecem na aba Memória (editar/apagar). Diferente da memória livre: regra é ordem do humano, o agente não edita sozinho. Máx. 50 regras por agente. |
| Skills por agente | Skill = pasta com `SKILL.md` (formato Claude Code) cadastrada na org (subir zip/pasta ou criar no editor). Cada agente escolhe quais usa; o runner monta só as skills do agente (`.claude/skills`). Skills do workspace (passo 7) continuam. |
| Acompanhamento | Configuração por tarefa (padrão por agente): **ao vivo** (passos aparecem como hoje), **check-ups** (resumo periódico; intervalo escolhido pela pessoa entre 5, 15, 30 ou 60 min, padrão 15) ou **só resultado** (apenas a mensagem final, impedimento ou aprovação). Aprovações sempre aparecem. |
| Telas | Lateral ganha **Rotinas** (lista, criar/editar, histórico de disparos e entregas de webhook). Aba **Regras** e **Skills** no painel do agente. Campo prazo e acompanhamento no formulário de tarefa. Wireframe novo em `docs/design/wireframes/09-rotinas-regras.html` antes da UI. |
| Protocolo | v10: `turn.rules[]`, `turn.skills[]`, `turn.followUp` (modo de acompanhamento). Runner v9 recusado no `hello`. |

## Fatias (proposta)
0. **Contratos + wireframe** (orquestrador + Sonnet): `docs/specs/passo-9/00-contratos.md`, wireframe 09.
1. **01 rotinas + prazos back** (Luna): modelo, cron, criação de tarefa, `dueAt`, lembretes, escalonamento.
2. **02 webhooks + eventos back** (Luna): rota, HMAC, filtro, taxa, registro de entregas, contexto não confiável; gatilhos por evento interno com proteção contra laço.
3. **03 regras + skills + acompanhamento back/runner** (Luna): `agent_rules`, `add_rule`, skills por agente, protocolo v10, modo de acompanhamento.
4. **04 web rotinas** (Sonnet): tela Rotinas, prazo na tarefa.
5. **05 web agente** (Sonnet): abas Regras/Skills, "Lembrar como regra", acompanhamento.
6. Revisão (Gemini) + teste real.

## Pronto quando
- Crio a rotina "todo dia às 9h: Yardie resume o #geral" e uso "rodar agora": nasce uma tarefa, ele posta o resumo e a tarefa é verificada.
- Webhook do GitHub (PR aberto no repo do time dev) cria tarefa de revisão para o Revisor; assinatura errada é recusada.
- Rotina "quando uma tarefa do Time Dev concluir, o Revisor revisa" dispara sozinha ao concluir uma tarefa.
- Tarefa com prazo vencido gera lembrete e escalonamento.
- Nego uma aprovação com "Lembrar como regra: nunca rode `rm -rf`"; na próxima conversa o agente cita/respeita a regra.
- Skill cadastrada e ligada só no Renato: ele a usa; o Yardie não a vê.
- Tarefa em "só resultado" mostra apenas a mensagem final.
