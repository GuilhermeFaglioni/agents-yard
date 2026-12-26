# Passo 2 — O agente trabalha (ferramentas, passos e aprovações)

**Meta:** o agente deixa de só conversar e passa a **fazer trabalho de verdade na pasta dele** (ler,
editar, criar arquivos, rodar comandos), com **tudo que faz visível como passos ao vivo** no chat, e
com o que é sensível **parando para uma aprovação** ou **uma pergunta** a uma pessoa, retomando depois.

## Decisões

| Tema             | Decisão                                                                                                                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ferramentas      | As do próprio Claude Code (Read, Edit, Write, Glob, Grep, Bash), liberadas **dentro da pasta do agente**, mais ferramentas nativas nossas via **ponte MCP** (no passo 2: `ask_user`)                                                                |
| Autonomia        | **Default-allow** (produto): ler/editar/criar na pasta do agente e comandos comuns passam direto; só o sensível pede aprovação; uma lista fixa é negada                                                                                             |
| Permissão do CLI | `--permission-prompt-tool` aponta para a ponte MCP; a decisão vem do **Tool Gateway** do servidor (política em código, nunca em prompt)                                                                                                             |
| Aprovação longa  | O turno não fica bloqueado esperando a pessoa: o pedido sensível é **negado com aviso** ("aprovação pedida"), a execução vai para `waiting_approval`, e depois da decisão **retoma a mesma sessão**, com a ação aprovada liberada por `action_hash` |
| Pergunta         | `ask_user` posta um cartão de pergunta; a execução vai para `waiting_input` e retoma com a resposta                                                                                                                                                 |
| Visibilidade     | Cada ferramenta usada pelo CLI vira passo `tool_call`/`tool_result` no banco e aparece ao vivo sob a linha do agente                                                                                                                                |

## Entra

1. **Protocolo v3:** eventos de ferramenta do cérebro (`tool_call`, `tool_result`) e a chamada da ponte
   MCP do runner ao servidor (`mcp.call` / `mcp.result`), com token por turno.
2. **Runner:** Claude Code com ferramentas próprias restritas à pasta do agente; ponte MCP (servidor MCP
   por stdio lançado pelo próprio binário do runner, falando com o runner por socket local com token do
   turno); `--permission-prompt-tool`; tradução de `tool_use`/`tool_result` do stream-json em eventos.
3. **Motor:** Tool Gateway (ferramentas conhecidas, validação de esquema, política de comandos,
   aprovação com `action_hash`, expiração em 24 h, `executed_at`), `ask_user`, estados
   `waiting_approval` e `waiting_input`, retomada, passos `tool_call`/`tool_result`/`approval`/`question`.
4. **Servidor:** relé `mcp.call` → Tool Gateway; rotas para decidir aprovação e responder pergunta;
   eventos em tempo real dos passos, aprovações e perguntas.
5. **Web:** passos ao vivo sob a linha do agente (recolhíveis), cartão de aprovação (Aprovar / Negar),
   cartão de pergunta (responder), avatar `waiting` enquanto espera.

## Fica para depois

Controle de término e detector de círculos (passo 3), conectores MCP externos, git com proxy, orçamento,
"aprovar sempre", chefes e roteamento, threads, DMs, tarefas, cérebros por API, isolamento Linux.

## Pronto quando

- `@yardie cria um arquivo notas.md com uma lista de 3 ideias` cria o arquivo **na pasta do agente**, e o
  chat mostra os passos (Write, …) ao vivo.
- Um comando sensível (ex.: `git push`, `rm -rf` fora da pasta, `sudo`) vira cartão de aprovação; ao
  aprovar, a execução retoma e o comando roda; ao negar, o agente segue sabendo que foi negado.
- `ask_user` vira cartão de pergunta; a resposta retoma a execução.
- Nada fora da pasta do agente é lido ou escrito sem aprovação.
- Testes sem rede; teste real de ponta a ponta com o Claude feito pelo orquestrador.
