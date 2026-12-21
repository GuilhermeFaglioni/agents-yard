# MCP · 02 — Configurações > Servidor MCP (GUI-46)

Continua a [fatia 01](01-servidor-mcp.md): a rota `/mcp` e os tokens já existem; falta a pessoa criar e revogar
tokens sem chamar a API à mão.

## Requisitos

- R1. Nova aba `mcp` ("Servidor MCP") no grupo Conexões das Configurações, depois de Conectores, acessível por
  `?tab=mcp`. Todo membro vê a aba e gerencia só os próprios tokens.
- R2. A aba mostra o endereço do servidor (`<origem>/mcp`) e a lista de tokens ativos: nome, prefixo, escopos e
  último uso. Cada linha tem "Revogar".
- R3. Formulário "Novo token": nome e escopos. Padrão: "Ler" e "Criar tarefas" marcados; "Decidir aprovações"
  desmarcado, com aviso de que fica desligado por padrão. "Ler" é obrigatório. "Disparar workflows" não aparece
  até o motor de workflows entrar.
- R4. Ao criar, o token aparece uma única vez, com o comando pronto do Claude Code
  (`claude mcp add --transport http agents-yard <endereço> --header "Authorization: Bearer <token>"`) e um aviso
  de que não será mostrado de novo.
- R5. Textos em PT-BR e EN-US com as mesmas chaves.

## Critérios de aceite

- A1. `?tab=mcp` abre a aba "Servidor MCP" com o endereço e os tokens (nome, prefixo, escopos).
- A2. Criar com os padrões envia `read` e `tasks:create`, mostra o token e o comando com o token.
- A3. Marcar "Decidir aprovações" envia também `approvals:decide`.
- A4. "Revogar" chama a API e a linha some.
- A5. Chaves de texto iguais em PT-BR e EN-US.
