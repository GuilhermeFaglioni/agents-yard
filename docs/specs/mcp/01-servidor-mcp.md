# MCP · 01 — Agents Yard como servidor MCP (GUI-46)

Fase Próximo do roadmap, item 7. Issue: GUI-46.

## Problema

Hoje só a web conversa com o yard. O Claude Code e outros CLIs que falam MCP não conseguem criar uma tarefa
para um agente, consultar o "Meu dia" ou responder uma aprovação sem abrir o navegador.

## Decisões

- Transporte: MCP "Streamable HTTP" (revisão 2025-06-18), em modo sem estado. `POST /mcp` recebe uma
  mensagem JSON-RPC e responde em `application/json`; `GET /mcp` responde 405 (o servidor não abre fluxo SSE
  próprio). Escrito à mão, como a ponte MCP do runner (`runner/mcp.go`): o projeto não usa o SDK em TS e o
  protocolo necessário cabe em poucas mensagens (`initialize`, `notifications/initialized`, `ping`,
  `tools/list`, `tools/call`).
- Autenticação: token pessoal (`Authorization: Bearer ay_pat_…`) de um membro numa organização. O banco guarda
  só o SHA-256 do token; o valor aparece uma vez, na criação.
- Mesmas permissões da REST: cada ferramenta chama a rota REST equivalente por dentro (`app.fetch` com um
  principal interno que só o servidor consegue criar). Assim visibilidade de tarefa, dono do agente e decisor
  da aprovação vêm do mesmo código, sem duplicar regra.
- Escopos: `read`, `tasks:create`, `workflows:run`, `approvals:decide`. Padrão na criação: `read` e
  `tasks:create`; `approvals:decide` só quando escolhido ("desligado por padrão").
- "Disparar workflow" depende do motor de workflows (GUI-49), que ainda não está na base. O escopo
  `workflows:run` já existe; a ferramenta entra quando o motor entrar.
- Tokens não gerenciam tokens: as rotas de tokens aceitam só sessão do navegador.

## Requisitos

- R1. Tabela `mcp_access_tokens` (migração 0052; nasceu como 0053 e foi renumerada na integração de 21/12/2026,
  depois de workflows 0048–0050 e orçamento 0051): id, org, membro, nome, prefixo visível, hash,
  escopos, criado em, último uso, revogado em.
- R2. `GET/POST /api/orgs/:orgId/mcp-tokens` e `DELETE /api/orgs/:orgId/mcp-tokens/:tokenId`: cada membro vê,
  cria e revoga só os próprios tokens. A criação devolve o token em claro uma única vez.
- R3. `POST /mcp` sem token, com token inválido ou revogado devolve 401 com `WWW-Authenticate: Bearer` e
  mensagem clara. Membro removido da org invalida o token.
- R4. `initialize` responde com `protocolVersion`, `capabilities.tools` e `serverInfo`; `tools/list` lista as
  ferramentas; `ping` responde `{}`; notificações recebem 202 sem corpo.
- R5. Ferramentas: `list_agents`, `list_tasks`, `get_task`, `create_task`, `my_day` (escopo `read`, exceto
  `create_task` que exige `tasks:create`), `list_pending_approvals` (`read`) e `decide_approval`
  (`approvals:decide`). Cada uma chama a rota REST equivalente com o membro do token.
- R6. Ferramenta sem o escopo certo devolve resultado com `isError: true` e o texto
  `Este token não tem o escopo "<escopo>"…`, sem executar nada.
- R7. Erro da rota REST (403, 404, 400) vira `isError: true` com o código e a mensagem da rota.
- R8. Cada uso válido atualiza `last_used_at`.
- R9. Origem: o `POST /mcp` não exige `Origin` (o token não é enviado pelo navegador automaticamente). Se vier
  `Origin` fora de `trustedOrigins`, responde 403 (proteção contra DNS rebinding pedida pela especificação).

## Critérios de aceite

- A1. Token criado pela rota volta uma vez em claro; a listagem mostra só prefixo, nome e escopos.
- A2. `POST /mcp` sem token e com token revogado devolve 401 com `WWW-Authenticate`.
- A3. `initialize` e `tools/list` respondem com as sete ferramentas.
- A4. `create_task` cria a tarefa para um agente, e `get_task` a mostra concluída depois que o agente termina.
- A5. Token só com `read` chamando `create_task` recebe `isError` com o nome do escopo e nada é criado.
- A6. `decide_approval` com token sem `approvals:decide` recebe o erro de escopo; com o escopo, segue a mesma
  regra da REST (membro que não pode decidir recebe 403 da rota).
- A7. `get_task` de tarefa que o membro não vê recebe o mesmo erro da REST (404 `not_found`).
- A8. Outro membro não lista nem revoga o token alheio.
- A9. `Origin` não confiável no `/mcp` devolve 403.
- A10. Membro removido da org: o token deixa de valer (401).

## Fora desta fatia

- Ferramenta `run_workflow` (espera a GUI-49).
- Tela de tokens na web (fatia 02): até lá, criar pela rota REST com a sessão do navegador.
- OAuth do MCP (descoberta de autorização); o token pessoal cobre o uso com CLIs.
