# Fatia 07 — Delegação explícita, retorno ao delegante e silêncio invisível

**Origem:** teste real do passo 3 (2026-11-17). **Dono:** motor/gateway/servidor (GPT-6 Luna) +
web (Claude Sonnet 5.5). **Branches:** `passo-3-07-motor`, `passo-3-07-web`. Substitui partes de
contratos §2/§3/§4 — este arquivo vence onde divergir (atualizar 00-contratos no mesmo commit).

## Problemas observados

1. Execução que terminou em `stay_silent` aparece como "Yardie · como chefe · 1 passo" vazia.
2. Qualquer `@handle` no texto de um agente vira repasse: citações ("a do @revisor") acordam agentes.
3. Quem repassa nunca recebe o resultado ("vocês três montem um txt" → partes ficaram "pendentes").
4. Sessão retomada mistura turnos: "Fiquei em silêncio na última mensagem…"; responde a outra coisa.

## Contrato novo

### D1 Ferramenta `delegate` (ponte MCP, gateway)

- `listTools` → `ask_user`, `stay_silent`, `delegate`.
- Entrada `{ agent: string /* handle sem @ */, task: string /* 1–4000 */ }`.
- Valida: agente existe, não apagado, membro do canal, ≠ o próprio; anti-loop (hop da execução atual
  `+1 ≤ 4`; agente ainda sem execução na cadeia `root_message_id`); até 3 delegações por turno.
  Falha → `isError` com motivo legível (sem exceção).
- Sucesso: na transação (FOR UPDATE da execução, depois da raiz) cria execução filha
  `reason:'handoff'`, `parent_run_id` = execução atual, `task` = texto, `hop` = hop atual + 1, gatilho =
  mesma mensagem-gatilho da mãe, enfileira prioridade 1; grava passo `delegate {agent, task, childRunId}`;
  responde `"Delegado a @x. O canal já mostra a delegação: termine o turno sem escrever nada; você receberá o resultado."`
  (no teste real o chefe anunciava e depois repetia a resposta da filha). Na retomada com resultados, o prompt
  acrescenta: "As respostas dos agentes acima já aparecem no canal; não as repita. Escreva só se precisar
  juntar, concluir ou agir sobre elas; se não houver nada a acrescentar, chame `stay_silent`."
- Menções no texto de **agente** não acionam mais ninguém (remove o roteamento por menção de agente).
  Menções de **pessoa** continuam (§2.1–2.3 inalterados).

> **Atualização (2026-12-21, passo 12 · 20–25, conversas entre agentes):** O teto de cadeia agora é `CONVERSATION_MAX_HOPS = 10` (era 4). O bloqueio "agente que já participou da cadeia" foi removido: um agente pode ser delegado de novo na mesma cadeia; só se recusa duplicata para a mesma mensagem-gatilho. Fora de conversa, @menção no texto final de agente continua inerte. Ver `docs/specs/passo-12/20-conversas-entre-agentes.md`.

### D2 Estado `waiting_agents` e retorno

- Dados: `agent_runs.parent_run_id text null references agent_runs(id)`, `agent_runs.task text null`;
  status ganha `waiting_agents`.
- Fim de turno com delegação pendente (filhas não terminais) → mãe vai para `waiting_agents` (texto do
  turno vira mensagem intermediária, como em `waiting_*`). Precedência: aprovação/pergunta pendentes
  primeiro (`waiting_approval`/`waiting_input`); quando resolvidas e ainda há filhas → `waiting_agents`.
- Quando uma filha termina (done/failed/canceled), na mesma transação do término: trava a mãe; se a mãe
  está `waiting_agents` e não restam filhas ativas → CAS para `queued`, `turn_seq+1`, job
  `run:<id>:<turn_seq>` prioridade 0. Mãe ainda `running` → nada (o fim do turno dela verifica).
- Retomada: o prompt do turno traz um bloco por filha: `Resultado de @x (tarefa: …): <texto final ou
  "falhou: <código>" ou "ficou em silêncio">` (≤ 4000 cada).
- Mãe cancelada/failed → filhas ativas canceladas (closeRun).
- Execução filha: prompt do turno começa com `@<mãe> pediu: <task>` e a mensagem original como contexto;
  a resposta final dela é postada no canal normalmente.

### D3 Prompt do turno (substitui §3)

Ordem fixa:

```
Contexto recente do canal (não responda a isto):
[autor] …
---
Responda agora a <autor>: <mensagem-gatilho>      ← ou "@mãe pediu: <task>" na filha
<elenco>                                           ← só se houver outros agentes
<regra do papel>
```
Regra do chefe: "…Se for conversa entre pessoas, chame `stay_silent` e não escreva nada. Se outro agente
do elenco é mais adequado, use `delegate`. Senão, faça você mesmo." Regra geral (todos): "Responda só à
mensagem atual; não comente suas respostas ou silêncios anteriores. Para pedir algo a outro agente use
`delegate`; @menção no seu texto não chama ninguém. Se a pessoa pedir para você acionar outro agente ("pede pro X", "pergunta ao X"), use `delegate` em vez de responder você mesmo."

### D4 Silêncio invisível e fora da sessão

- Execução `done` com `stay_silent` e sem mensagem não é exibida (ao vivo e na recarga); passos de
  `stay_silent` nunca são exibidos.
- Execução silenciosa **não** grava `brain_session_id` e não conta como `doneBefore` para retomar
  sessão/contexto: a próxima execução retoma a última sessão não silenciosa.

### D5 Web

- Bloco da execução em `waiting_agents`: avatar `waiting`, linha "aguardando @x, @y" (filhas ativas) que
  some quando retoma. Passo `delegate` mostra `agent` (handle) e `task` no `StepDTO`, com resumo
  "Delegou a @x: <task>" (recolhível com os passos).
- Selo da filha: "pedido por @mãe" (substitui "chamado por @x" quando há `parentRunId`).
- `RunDTO += { parentRunId: string|null, task: string|null }`; status `waiting_agents`.

## Critérios de aceite

- **A1** Chefe chama `delegate(revisor, …)` → filha `handoff` com `parent_run_id`; texto do chefe com
  "@revisor" sem `delegate` → nenhuma execução.
- **A2** Delegar a si mesmo, a não membro, a apagado, a agente já na cadeia, hop > 4, 4ª delegação no
  turno → `isError` sem criar execução.

> **Atualização (2026-12-21, passo 12 · 20–25, conversas entre agentes):** em A2, "agente já na cadeia" e "hop > 4" foram substituídos: O teto de cadeia agora é `CONVERSATION_MAX_HOPS = 10` (era 4). O bloqueio "agente que já participou da cadeia" foi removido: um agente pode ser delegado de novo na mesma cadeia; só se recusa duplicata para a mesma mensagem-gatilho. 

- **A3** Mãe delega a 2 → `waiting_agents`; 1ª filha termina → mãe segue esperando; 2ª termina → mãe
  retoma uma única vez (inclusive com as duas terminando ao mesmo tempo) com os dois resultados no prompt.
- **A4** Filha falha/fica em silêncio → mãe retoma com "falhou: …"/"ficou em silêncio".
- **A5** Mãe cancelada → filhas ativas canceladas.
- **A6** Aprovação pendente + filha ativa: resolve aprovação → `waiting_agents`; filha termina → retoma.
- **A7** Silêncio: não exibido na web (buildRows ao vivo e recarga); não grava sessão; a próxima execução
  retoma a sessão anterior ao silêncio.
- **A8** Prompt do turno no formato D3 (teste de string).
- **A9** Web: `waiting_agents` com "aguardando @x"; passo delegate; selo "pedido por @mãe".

## Verificação do orquestrador (manual, Claude real)

Repetir: "Oi pessoal" (nada no chat); "renato augusto, me manda um oi" (chefe delega, Renato responde,
chefe fecha curto ou silencia); "vocês três montem um txt com uma mensagem de cada um" (chefe delega,
recebe as partes e grava o arquivo completo numa resposta final); "@yardie qual comando eu rodo para
encontrar?" (responde a pergunta, sem acordar ninguém).
